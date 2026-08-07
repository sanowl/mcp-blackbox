package proxy

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sanowl/mcp-blackbox/goapi/internal/events"
	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
	"github.com/sanowl/mcp-blackbox/goapi/internal/redact"
	"github.com/sanowl/mcp-blackbox/goapi/internal/store"
)

type fakeTargets struct {
	target model.Target
	err    error
}

func (f fakeTargets) GetTarget(context.Context, string) (model.Target, error) {
	return f.target, f.err
}

type fakeTraces struct {
	mu       sync.Mutex
	recorded []*model.Trace
	err      error
}

func (f *fakeTraces) InsertTrace(_ context.Context, trace *model.Trace) error {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.recorded = append(f.recorded, trace)
	return f.err
}

func (f *fakeTraces) only(t *testing.T) *model.Trace {
	t.Helper()

	f.mu.Lock()
	defer f.mu.Unlock()

	if len(f.recorded) != 1 {
		t.Fatalf("expected exactly one trace, got %d", len(f.recorded))
	}
	return f.recorded[0]
}

type harness struct {
	router   http.Handler
	traces   *fakeTraces
	hub      *events.Hub
	targetID string
}

func newHarness(t *testing.T, targetURL string, mutate func(*Config)) *harness {
	t.Helper()

	target := model.Target{ID: uuid.NewString(), Name: "upstream", TargetURL: targetURL}
	traces := &fakeTraces{}
	hub := events.NewHub()

	config := Config{
		Timeout:             2 * time.Second,
		StreamIdleTimeout:   2 * time.Second,
		MaxCapturedBytes:    1 << 20,
		MaxRequestBytes:     1 << 20,
		MaxFrames:           100,
		AllowPrivateTargets: true,
	}
	if mutate != nil {
		mutate(&config)
	}

	handler := New(
		fakeTargets{target: target},
		traces,
		hub,
		redact.New(nil, nil),
		config,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)

	mux := http.NewServeMux()
	for _, method := range []string{http.MethodGet, http.MethodPost, http.MethodDelete} {
		mux.Handle(method+" /t/{targetId}", handler)
		mux.Handle(method+" /t/{targetId}/{path...}", handler)
	}

	return &harness{router: mux, traces: traces, hub: hub, targetID: target.ID}
}

func (h *harness) post(t *testing.T, path, body string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()

	request := httptest.NewRequest(http.MethodPost, "/t/"+h.targetID+path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	for name, value := range headers {
		request.Header.Set(name, value)
	}

	recorder := httptest.NewRecorder()
	h.router.ServeHTTP(recorder, request)
	return recorder
}

func TestRelayForwardsAndRecordsASuccessfulCall(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if !strings.Contains(string(body), "search_docs") {
			t.Errorf("upstream received %s", body)
		}
		if accept := r.Header.Get("Accept"); !strings.Contains(accept, "text/event-stream") {
			t.Errorf("accept = %q", accept)
		}
		if r.Header.Get("Authorization") != "Bearer token" {
			t.Errorf("authorization = %q", r.Header.Get("Authorization"))
		}

		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Mcp-Session-Id", "session-9")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"hi"}]}}`)
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL, nil)

	response := harness.post(t, "", `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_docs"}}`, map[string]string{
		"Authorization": "Bearer token",
	})

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d", response.Code)
	}
	if !strings.Contains(response.Body.String(), `"text":"hi"`) {
		t.Fatalf("body = %s", response.Body.String())
	}
	if response.Header().Get("Mcp-Session-Id") != "session-9" {
		t.Fatalf("session header was not relayed: %v", response.Header())
	}

	trace := harness.traces.only(t)

	if trace.Status != model.StatusOK || trace.Pinned {
		t.Fatalf("trace = %+v", trace)
	}
	if trace.RPCMethod == nil || *trace.RPCMethod != "tools/call" {
		t.Fatalf("rpcMethod = %v", trace.RPCMethod)
	}
	if trace.ToolName == nil || *trace.ToolName != "search_docs" {
		t.Fatalf("toolName = %v", trace.ToolName)
	}
	if trace.RPCID == nil || *trace.RPCID != "1" {
		t.Fatalf("rpcId = %v", trace.RPCID)
	}
	if trace.SessionID == nil || *trace.SessionID != "session-9" {
		t.Fatalf("sessionId = %v", trace.SessionID)
	}
	if trace.HTTPStatus == nil || *trace.HTTPStatus != http.StatusOK {
		t.Fatalf("httpStatus = %v", trace.HTTPStatus)
	}
	if trace.BatchSize != 1 || trace.IsNotification || trace.IsStream || trace.Truncated {
		t.Fatalf("trace = %+v", trace)
	}
	if trace.FingerprintHash != nil {
		t.Fatalf("a successful call should not be fingerprinted: %v", trace.FingerprintHash)
	}
}

func TestRelayRedactsSecretsBeforeStoring(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{"accessToken":"upstream-secret"}}`)
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL, nil)

	harness.post(t, "", `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"login","arguments":{"password":"hunter2"}}}`, map[string]string{
		"Authorization": "Bearer super-secret",
	})

	trace := harness.traces.only(t)

	if strings.Contains(string(trace.RequestBody), "hunter2") {
		t.Fatalf("request body kept a secret: %s", trace.RequestBody)
	}
	if strings.Contains(string(trace.ResponseBody), "upstream-secret") {
		t.Fatalf("response body kept a secret: %s", trace.ResponseBody)
	}
	if strings.Contains(string(trace.RequestHeaders), "super-secret") {
		t.Fatalf("request headers kept a secret: %s", trace.RequestHeaders)
	}
	if !strings.Contains(string(trace.RequestBody), `"name":"login"`) {
		t.Fatalf("request body lost useful detail: %s", trace.RequestBody)
	}
}

func TestRelayRecordsJSONRPCErrorsAndPinsThem(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"Method not found"}}`)
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL, nil)
	harness.post(t, "", `{"jsonrpc":"2.0","id":1,"method":"tools/nope"}`, nil)

	trace := harness.traces.only(t)

	if trace.Status != model.StatusError || !trace.Pinned {
		t.Fatalf("trace = %+v", trace)
	}
	if trace.ErrorCode == nil || *trace.ErrorCode != -32601 {
		t.Fatalf("errorCode = %v", trace.ErrorCode)
	}
	if trace.ErrorDetail == nil || *trace.ErrorDetail != "Method not found" {
		t.Fatalf("errorDetail = %v", trace.ErrorDetail)
	}
	if trace.FingerprintHash == nil {
		t.Fatal("an error should be fingerprinted")
	}
}

func TestRelayTreatsNon2xxAsAnErrorAndRelaysAuthChallenges(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("WWW-Authenticate", `Bearer resource_metadata="https://example.com/.well-known"`)
		w.WriteHeader(http.StatusUnauthorized)
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL, nil)
	response := harness.post(t, "", `{"jsonrpc":"2.0","id":1,"method":"initialize"}`, nil)

	if response.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d", response.Code)
	}
	if !strings.Contains(response.Header().Get("WWW-Authenticate"), "resource_metadata") {
		t.Fatalf("challenge was not relayed: %v", response.Header())
	}

	trace := harness.traces.only(t)

	if trace.Status != model.StatusError || trace.ErrorDetail == nil || *trace.ErrorDetail != "HTTP 401" {
		t.Fatalf("trace = %+v", trace)
	}
}

func TestRelayFlagsToolFailuresWithoutTreatingThemAsTransportErrors(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{"isError":true,"content":[{"type":"text","text":"upstream 500"}]}}`)
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL, nil)
	harness.post(t, "", `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"fetch"}}`, nil)

	trace := harness.traces.only(t)

	if !trace.ToolFailed {
		t.Fatal("expected toolFailed")
	}
	if trace.Status != model.StatusOK {
		t.Fatalf("status = %s", trace.Status)
	}
}

func TestRelayCapturesStreamedFrames(t *testing.T) {
	release := make(chan struct{})

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		w.WriteHeader(http.StatusOK)

		controller := http.NewResponseController(w)
		_, _ = io.WriteString(w, "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"step\":1}}\n\n")
		_ = controller.Flush()

		<-release

		_, _ = io.WriteString(w, "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"step\":2}}\n\n")
		_ = controller.Flush()
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL, nil)

	go func() {
		time.Sleep(20 * time.Millisecond)
		close(release)
	}()

	response := harness.post(t, "", `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"stream"}}`, nil)

	if response.Code != http.StatusOK {
		t.Fatalf("status = %d", response.Code)
	}

	trace := harness.traces.only(t)

	if !trace.IsStream {
		t.Fatal("expected isStream")
	}

	var frames []map[string]any
	if err := json.Unmarshal(trace.Frames, &frames); err != nil {
		t.Fatalf("frames were not stored: %v", err)
	}
	if len(frames) != 2 {
		t.Fatalf("frames = %+v", frames)
	}
	if frames[0]["atMs"] == nil || frames[1]["atMs"] == nil {
		t.Fatalf("frames were not timed: %+v", frames)
	}
	if !strings.Contains(string(trace.ResponseBody), `"step":2`) {
		t.Fatalf("responseBody = %s", trace.ResponseBody)
	}
	if trace.TTFBMs == nil {
		t.Fatal("expected a time to first byte")
	}
}

func TestRelayRecordsAnUnreachableTarget(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	address := upstream.URL
	upstream.Close()

	harness := newHarness(t, address, nil)
	response := harness.post(t, "", `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`, nil)

	if response.Code != http.StatusBadGateway {
		t.Fatalf("status = %d", response.Code)
	}

	var envelope struct {
		JSONRPC string `json:"jsonrpc"`
		Error   struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(response.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("body = %s", response.Body.String())
	}
	if envelope.JSONRPC != "2.0" || envelope.Error.Code != -32000 {
		t.Fatalf("envelope = %+v", envelope)
	}

	trace := harness.traces.only(t)

	if trace.Status != model.StatusError || !trace.Pinned || trace.HTTPStatus != nil {
		t.Fatalf("trace = %+v", trace)
	}
	if trace.RPCMethod == nil || *trace.RPCMethod != "tools/list" {
		t.Fatalf("rpcMethod = %v", trace.RPCMethod)
	}
}

func TestRelayRecordsATimeout(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		time.Sleep(300 * time.Millisecond)
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL, func(config *Config) {
		config.Timeout = 40 * time.Millisecond
	})

	response := harness.post(t, "", `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`, nil)

	if response.Code != http.StatusBadGateway {
		t.Fatalf("status = %d", response.Code)
	}

	trace := harness.traces.only(t)
	if trace.ErrorDetail == nil || *trace.ErrorDetail != "Timed out" {
		t.Fatalf("errorDetail = %v", trace.ErrorDetail)
	}
}

func TestRelayBlocksPrivateTargetsWhenNotAllowed(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL, func(config *Config) {
		config.AllowPrivateTargets = false
	})

	response := harness.post(t, "", `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`, nil)

	if response.Code != http.StatusBadGateway {
		t.Fatalf("status = %d", response.Code)
	}

	trace := harness.traces.only(t)
	if trace.ErrorDetail == nil || !strings.Contains(*trace.ErrorDetail, "blocked private address") {
		t.Fatalf("errorDetail = %v", trace.ErrorDetail)
	}
}

func TestRelayForwardsSubPathsAndQueryStrings(t *testing.T) {
	var seen string

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = r.URL.RequestURI()
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{}}`)
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL+"/mcp", nil)

	request := httptest.NewRequest(http.MethodPost, "/t/"+harness.targetID+"/messages?sessionId=abc", strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"ping"}`))
	request.Header.Set("Content-Type", "application/json")
	harness.router.ServeHTTP(httptest.NewRecorder(), request)

	if seen != "/mcp/messages?sessionId=abc" {
		t.Fatalf("upstream saw %q", seen)
	}
}

func TestRelayRecordsNotifications(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusAccepted)
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL, nil)
	response := harness.post(t, "", `{"jsonrpc":"2.0","method":"notifications/initialized"}`, nil)

	if response.Code != http.StatusAccepted {
		t.Fatalf("status = %d", response.Code)
	}

	trace := harness.traces.only(t)

	if !trace.IsNotification || trace.Status != model.StatusOK {
		t.Fatalf("trace = %+v", trace)
	}
	if trace.ResponseBody != nil {
		t.Fatalf("responseBody = %s", trace.ResponseBody)
	}
}

func TestRelayMarksOversizedCapturesAsTruncated(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{"text":"`+strings.Repeat("x", 4096)+`"}}`)
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL, func(config *Config) {
		config.MaxCapturedBytes = 1024
	})

	response := harness.post(t, "", `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`, nil)

	if response.Body.Len() < 4096 {
		t.Fatalf("the caller should still receive the whole body, got %d bytes", response.Body.Len())
	}

	trace := harness.traces.only(t)
	if !trace.Truncated {
		t.Fatal("expected the trace to be marked truncated")
	}
}

func TestRelayRejectsAnUnknownTarget(t *testing.T) {
	handler := New(
		fakeTargets{err: store.ErrNotFound},
		&fakeTraces{},
		events.NewHub(),
		redact.New(nil, nil),
		Config{Timeout: time.Second, StreamIdleTimeout: time.Second, MaxCapturedBytes: 1024, MaxRequestBytes: 1024, MaxFrames: 10},
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)

	mux := http.NewServeMux()
	mux.Handle("POST /t/{targetId}", handler)

	recorder := httptest.NewRecorder()
	mux.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, "/t/"+uuid.NewString(), strings.NewReader("{}")))

	if recorder.Code != http.StatusNotFound {
		t.Fatalf("status = %d", recorder.Code)
	}
}

func TestRelayPublishesRecordedTraces(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{}}`)
	}))
	defer upstream.Close()

	harness := newHarness(t, upstream.URL, nil)

	messages, unsubscribe := harness.hub.Subscribe(events.Filter{})
	defer unsubscribe()

	harness.post(t, "", `{"jsonrpc":"2.0","id":1,"method":"tools/list"}`, nil)

	select {
	case message := <-messages:
		if message.Event != EventTraceRecorded {
			t.Fatalf("event = %q", message.Event)
		}
		if !strings.Contains(string(message.Data), `"status":"ok"`) {
			t.Fatalf("payload = %s", message.Data)
		}
	case <-time.After(time.Second):
		t.Fatal("no trace was published")
	}
}
