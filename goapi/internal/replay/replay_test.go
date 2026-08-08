package replay

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
	"github.com/sanowl/mcp-blackbox/goapi/internal/redact"
)

func newRunner(allowPrivate bool) *Runner {
	return NewRunner(redact.New(nil, nil), Config{
		Timeout:             2 * time.Second,
		AllowPrivateTargets: allowPrivate,
	})
}

func recorded(request, response string) model.Trace {
	return model.Trace{
		ID:           uuid.NewString(),
		TargetID:     uuid.NewString(),
		HTTPMethod:   http.MethodPost,
		RequestBody:  json.RawMessage(request),
		ResponseBody: json.RawMessage(response),
		LatencyMs:    100,
		Timestamp:    time.Now().UTC(),
	}
}

func target(url string) model.Target {
	return model.Target{ID: uuid.NewString(), Name: "upstream", TargetURL: url}
}

func TestReplayReportsAnIdenticalResponse(t *testing.T) {
	body := `{"jsonrpc":"2.0","id":1,"result":{"content":[{"type":"text","text":"hi"}]}}`

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		received, _ := io.ReadAll(r.Body)
		if !json.Valid(received) {
			t.Errorf("upstream got invalid JSON: %s", received)
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, body)
	}))
	defer upstream.Close()

	trace := recorded(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search"}}`, body)

	result, err := newRunner(true).Run(context.Background(), trace, target(upstream.URL), Options{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if result.Status != model.StatusOK {
		t.Fatalf("status = %s", result.Status)
	}
	if !result.DiffSummary.Identical {
		t.Fatalf("expected an identical response, got %+v", result.Diff)
	}
	if result.HTTPStatus == nil || *result.HTTPStatus != http.StatusOK {
		t.Fatalf("httpStatus = %v", result.HTTPStatus)
	}
	if result.SourceTraceID != trace.ID {
		t.Fatalf("sourceTraceId = %s", result.SourceTraceID)
	}
	if result.LatencyDeltaMs == nil {
		t.Fatal("expected a latency delta against the recorded call")
	}
}

func TestReplayDiffsAChangedResponse(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{"count":2,"added":true}}`)
	}))
	defer upstream.Close()

	trace := recorded(
		`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search"}}`,
		`{"jsonrpc":"2.0","id":1,"result":{"count":1,"gone":true}}`,
	)

	result, err := newRunner(true).Run(context.Background(), trace, target(upstream.URL), Options{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if result.DiffSummary.Identical {
		t.Fatal("expected differences")
	}
	if result.DiffSummary.Changed != 1 || result.DiffSummary.Added != 1 || result.DiffSummary.Removed != 1 {
		t.Fatalf("summary = %+v", result.DiffSummary)
	}
}

func TestReplayHonoursASuppliedAuthorizationHeader(t *testing.T) {
	var seen string

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seen = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{}}`)
	}))
	defer upstream.Close()

	trace := recorded(`{"jsonrpc":"2.0","id":1,"method":"ping"}`, `{"jsonrpc":"2.0","id":1,"result":{}}`)

	_, err := newRunner(true).Run(context.Background(), trace, target(upstream.URL), Options{
		Headers: map[string]string{"Authorization": "Bearer fresh-token"},
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if seen != "Bearer fresh-token" {
		t.Fatalf("authorization = %q", seen)
	}
}

func TestReplayCanTargetADifferentURL(t *testing.T) {
	staging := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{"env":"staging"}}`)
	}))
	defer staging.Close()

	production := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		t.Error("the original target should not have been called")
	}))
	defer production.Close()

	trace := recorded(`{"jsonrpc":"2.0","id":1,"method":"ping"}`, `{"jsonrpc":"2.0","id":1,"result":{"env":"prod"}}`)

	result, err := newRunner(true).Run(context.Background(), trace, target(production.URL), Options{TargetURL: staging.URL})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if result.TargetURL != staging.URL {
		t.Fatalf("targetUrl = %q", result.TargetURL)
	}
	if result.DiffSummary.Identical {
		t.Fatal("staging returned a different environment")
	}
}

func TestReplayRedactsSecretsInTheNewResponse(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{"accessToken":"leaked-on-replay"}}`)
	}))
	defer upstream.Close()

	trace := recorded(`{"jsonrpc":"2.0","id":1,"method":"ping"}`, `{"jsonrpc":"2.0","id":1,"result":{}}`)

	result, err := newRunner(true).Run(context.Background(), trace, target(upstream.URL), Options{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if string(result.ResponseBody) == "" {
		t.Fatal("expected a response body")
	}
	if strings.Contains(string(result.ResponseBody), "leaked-on-replay") {
		t.Fatalf("a secret survived replay: %s", result.ResponseBody)
	}
}

func TestReplayRecordsAFailedUpstream(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
	}))
	defer upstream.Close()

	trace := recorded(`{"jsonrpc":"2.0","id":1,"method":"ping"}`, `{"jsonrpc":"2.0","id":1,"result":{}}`)

	result, err := newRunner(true).Run(context.Background(), trace, target(upstream.URL), Options{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if result.Status != model.StatusError {
		t.Fatalf("status = %s", result.Status)
	}
	if result.ErrorDetail == nil || *result.ErrorDetail != "HTTP 500" {
		t.Fatalf("errorDetail = %v", result.ErrorDetail)
	}
}

func TestReplayRecordsAnUnreachableTarget(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	address := upstream.URL
	upstream.Close()

	trace := recorded(`{"jsonrpc":"2.0","id":1,"method":"ping"}`, `{"jsonrpc":"2.0","id":1,"result":{}}`)

	result, err := newRunner(true).Run(context.Background(), trace, target(address), Options{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if result.Status != model.StatusError || result.ErrorDetail == nil {
		t.Fatalf("result = %+v", result)
	}
	if result.HTTPStatus != nil {
		t.Fatalf("httpStatus = %v", result.HTTPStatus)
	}
}

func TestReplayRefusesNonReplayableTraces(t *testing.T) {
	cases := map[string]model.Trace{
		"a GET":           {HTTPMethod: http.MethodGet, RequestBody: json.RawMessage(`{"a":1}`)},
		"an empty body":   {HTTPMethod: http.MethodPost},
		"a non-JSON body": {HTTPMethod: http.MethodPost, RequestBody: json.RawMessage(`"just a string"`)},
		"a blank body":    {HTTPMethod: http.MethodPost, RequestBody: json.RawMessage(`   `)},
	}

	runner := newRunner(true)

	for name, trace := range cases {
		if _, err := runner.Run(context.Background(), trace, target("http://example.com"), Options{}); !errors.Is(err, ErrNotReplayable) {
			t.Fatalf("%s: err = %v", name, err)
		}
	}
}

func TestReplayRejectsAPrivateOverrideWhenNotAllowed(t *testing.T) {
	trace := recorded(`{"jsonrpc":"2.0","id":1,"method":"ping"}`, `{"result":{}}`)

	_, err := newRunner(false).Run(context.Background(), trace, target("https://example.com"), Options{
		TargetURL: "http://127.0.0.1:9999",
	})
	if err == nil {
		t.Fatal("expected a private override to be refused")
	}
}

func TestReplayReadsSSEResponses(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = io.WriteString(w, "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"step\":1}}\n\n")
	}))
	defer upstream.Close()

	trace := recorded(
		`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"stream"}}`,
		`{"jsonrpc":"2.0","id":1,"result":{"step":1}}`,
	)

	result, err := newRunner(true).Run(context.Background(), trace, target(upstream.URL), Options{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if !result.DiffSummary.Identical {
		t.Fatalf("an SSE replay of the same payload should match: %+v", result.Diff)
	}
}

func TestReplayComparesRedactedAgainstRedacted(t *testing.T) {
	body := `{"jsonrpc":"2.0","id":1,"result":{"text":"same","apiKey":"rotates-every-call"}}`

	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, body)
	}))
	defer upstream.Close()

	redactor := redact.New(nil, nil)
	stored := redactor.Body(json.RawMessage(body))

	trace := recorded(`{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search"}}`, string(stored))

	result, err := newRunner(true).Run(context.Background(), trace, target(upstream.URL), Options{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if !result.DiffSummary.Identical {
		t.Fatalf("a redacted field must not read as a difference: %+v", result.Diff)
	}
}

func TestReplayAlwaysReportsALatencyDelta(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"jsonrpc":"2.0","id":1,"result":{}}`)
	}))
	defer upstream.Close()

	trace := recorded(`{"jsonrpc":"2.0","id":1,"method":"ping"}`, `{"jsonrpc":"2.0","id":1,"result":{}}`)
	trace.LatencyMs = 0

	result, err := newRunner(true).Run(context.Background(), trace, target(upstream.URL), Options{})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if result.LatencyDeltaMs == nil {
		t.Fatal("a delta should be reported even against a sub-millisecond recording")
	}
}
