package httpapi

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sanowl/mcp-blackbox/goapi/internal/config"
	"github.com/sanowl/mcp-blackbox/goapi/internal/conformance"
	"github.com/sanowl/mcp-blackbox/goapi/internal/events"
	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
	"github.com/sanowl/mcp-blackbox/goapi/internal/store"
	"github.com/sanowl/mcp-blackbox/goapi/internal/toolset"
)

const proxyReachedStatus = 299

type testAPI struct {
	router http.Handler
	store  *store.Store
	hub    *events.Hub
}

func newTestAPI(t *testing.T, mutate func(*config.Config)) *testAPI {
	t.Helper()

	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("set TEST_DATABASE_URL to run the API tests against a real Postgres")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	database, err := store.Open(ctx, databaseURL)
	if err != nil {
		t.Fatalf("could not open the database: %v", err)
	}
	t.Cleanup(database.Close)

	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("could not migrate: %v", err)
	}

	settings := config.Config{
		DatabaseURL: databaseURL,
		CORSOrigins: []string{"*"},
	}
	if mutate != nil {
		mutate(&settings)
	}

	hub := events.NewHub()

	router := New(Options{
		Store: database,
		Hub:   hub,
		Proxy: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(proxyReachedStatus)
		}),
		Config:  settings,
		Logger:  discardLogger(),
		Version: "test",
		Started: time.Now(),
	})

	return &testAPI{router: router, store: database, hub: hub}
}

func (a *testAPI) do(t *testing.T, method, path, body string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()

	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}

	request := httptest.NewRequest(method, path, reader)
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	for name, value := range headers {
		request.Header.Set(name, value)
	}

	recorder := httptest.NewRecorder()
	a.router.ServeHTTP(recorder, request)
	return recorder
}

func (a *testAPI) newTarget(t *testing.T) model.Target {
	t.Helper()

	response := a.do(t, http.MethodPost, "/targets", `{"name":"upstream","targetUrl":"https://mcp.example.com/rpc"}`, nil)
	if response.Code != http.StatusCreated {
		t.Fatalf("could not create a target: %d %s", response.Code, response.Body.String())
	}

	var target model.Target
	decode(t, response, &target)

	t.Cleanup(func() { _ = a.store.DeleteTarget(context.Background(), target.ID) })
	return target
}

func (a *testAPI) newTrace(t *testing.T, target model.Target, mutate func(*model.Trace)) model.Trace {
	t.Helper()

	method := "tools/call"
	tool := "search"
	httpStatus := 200

	trace := &model.Trace{
		TargetID:     target.ID,
		HTTPMethod:   http.MethodPost,
		RequestBody:  json.RawMessage(`{"jsonrpc":"2.0","id":1,"method":"tools/call"}`),
		ResponseBody: json.RawMessage(`{"jsonrpc":"2.0","id":1,"result":{"ok":true}}`),
		Status:       model.StatusOK,
		HTTPStatus:   &httpStatus,
		LatencyMs:    25,
		RPCMethod:    &method,
		ToolName:     &tool,
		BatchSize:    1,
		Timestamp:    time.Now().UTC(),
	}

	if mutate != nil {
		mutate(trace)
	}

	if err := a.store.InsertTrace(context.Background(), trace); err != nil {
		t.Fatalf("could not insert a trace: %v", err)
	}

	return *trace
}

func decode(t *testing.T, response *httptest.ResponseRecorder, destination any) {
	t.Helper()

	if err := json.Unmarshal(response.Body.Bytes(), destination); err != nil {
		t.Fatalf("could not decode %s: %v", response.Body.String(), err)
	}
}

func TestHealthReportsTheDatabase(t *testing.T) {
	api := newTestAPI(t, nil)

	response := api.do(t, http.MethodGet, "/health", "", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d", response.Code)
	}

	var body healthBody
	decode(t, response, &body)

	if body.Status != "ok" || body.Database != "ok" || body.Version != "test" {
		t.Fatalf("body = %+v", body)
	}

	if code := api.do(t, http.MethodGet, "/livez", "", nil).Code; code != http.StatusOK {
		t.Fatalf("livez = %d", code)
	}
	if code := api.do(t, http.MethodGet, "/readyz", "", nil).Code; code != http.StatusOK {
		t.Fatalf("readyz = %d", code)
	}
}

func TestCreateTargetValidatesItsInput(t *testing.T) {
	api := newTestAPI(t, nil)

	cases := []struct {
		name string
		body string
	}{
		{"no name", `{"name":"","targetUrl":"https://mcp.example.com"}`},
		{"blank name", `{"name":"   ","targetUrl":"https://mcp.example.com"}`},
		{"overlong name", `{"name":"` + strings.Repeat("x", 201) + `","targetUrl":"https://mcp.example.com"}`},
		{"no url", `{"name":"x","targetUrl":""}`},
		{"not a url", `{"name":"x","targetUrl":"not a url"}`},
		{"wrong protocol", `{"name":"x","targetUrl":"ftp://example.com"}`},
		{"private address", `{"name":"x","targetUrl":"http://127.0.0.1:3000"}`},
		{"metadata address", `{"name":"x","targetUrl":"http://169.254.169.254/latest"}`},
		{"credentials in url", `{"name":"x","targetUrl":"https://user:pass@example.com"}`},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			response := api.do(t, http.MethodPost, "/targets", testCase.body, nil)
			if response.Code != http.StatusBadRequest {
				t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
			}
		})
	}
}

func TestCreateTargetAllowsPrivateAddressesWhenConfigured(t *testing.T) {
	api := newTestAPI(t, func(settings *config.Config) {
		settings.AllowPrivateTargets = true
	})

	response := api.do(t, http.MethodPost, "/targets", `{"name":"local","targetUrl":"http://localhost:9000/mcp"}`, nil)
	if response.Code != http.StatusCreated {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}

	var target model.Target
	decode(t, response, &target)
	t.Cleanup(func() { _ = api.store.DeleteTarget(context.Background(), target.ID) })
}

func TestTargetCRUD(t *testing.T) {
	api := newTestAPI(t, nil)

	target := api.newTarget(t)
	if target.ID == "" || target.Name != "upstream" {
		t.Fatalf("target = %+v", target)
	}

	listed := api.do(t, http.MethodGet, "/targets", "", nil)
	var targets []model.Target
	decode(t, listed, &targets)
	if len(targets) == 0 {
		t.Fatal("expected the target to be listed")
	}

	fetched := api.do(t, http.MethodGet, "/targets/"+target.ID, "", nil)
	if fetched.Code != http.StatusOK {
		t.Fatalf("status = %d", fetched.Code)
	}

	renamed := api.do(t, http.MethodPatch, "/targets/"+target.ID, `{"name":"renamed"}`, nil)
	if renamed.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", renamed.Code, renamed.Body.String())
	}
	var updated model.Target
	decode(t, renamed, &updated)
	if updated.Name != "renamed" || updated.TargetURL != target.TargetURL {
		t.Fatalf("updated = %+v", updated)
	}

	if code := api.do(t, http.MethodPatch, "/targets/"+target.ID, `{}`, nil).Code; code != http.StatusBadRequest {
		t.Fatalf("empty patch = %d", code)
	}
	if code := api.do(t, http.MethodPatch, "/targets/"+target.ID, `{"targetUrl":"http://10.0.0.1"}`, nil).Code; code != http.StatusBadRequest {
		t.Fatalf("private patch = %d", code)
	}

	deleted := api.do(t, http.MethodDelete, "/targets/"+target.ID, "", nil)
	if deleted.Code != http.StatusNoContent {
		t.Fatalf("status = %d", deleted.Code)
	}
	if code := api.do(t, http.MethodGet, "/targets/"+target.ID, "", nil).Code; code != http.StatusNotFound {
		t.Fatalf("after delete = %d", code)
	}
}

func TestUnknownTargetsAreNotFound(t *testing.T) {
	api := newTestAPI(t, nil)

	for _, id := range []string{uuid.NewString(), "not-a-uuid"} {
		if code := api.do(t, http.MethodGet, "/targets/"+id, "", nil).Code; code != http.StatusNotFound {
			t.Fatalf("%s = %d", id, code)
		}
		if code := api.do(t, http.MethodDelete, "/targets/"+id, "", nil).Code; code != http.StatusNotFound {
			t.Fatalf("delete %s = %d", id, code)
		}
	}
}

func TestListTracesFilters(t *testing.T) {
	api := newTestAPI(t, nil)
	target := api.newTarget(t)

	other := "resources/list"
	session := "session-7"
	fingerprint := "deadbeef"

	api.newTrace(t, target, nil)
	failed := api.newTrace(t, target, func(trace *model.Trace) {
		trace.Status = model.StatusError
		trace.Pinned = true
		trace.FingerprintHash = &fingerprint
		trace.SessionID = &session
	})
	listing := api.newTrace(t, target, func(trace *model.Trace) {
		trace.RPCMethod = &other
		trace.ToolName = nil
	})

	all := api.do(t, http.MethodGet, "/traces?targetId="+target.ID, "", nil)
	var traces []model.Trace
	decode(t, all, &traces)
	if len(traces) != 3 {
		t.Fatalf("traces = %d", len(traces))
	}

	checks := map[string]string{
		"?targetId=" + target.ID + "&status=error":               failed.ID,
		"?targetId=" + target.ID + "&method=resources/list":      listing.ID,
		"?targetId=" + target.ID + "&sessionId=" + session:       failed.ID,
		"?targetId=" + target.ID + "&fingerprint=" + fingerprint: failed.ID,
		"?targetId=" + target.ID + "&pinned=true":                failed.ID,
	}

	for query, wantID := range checks {
		response := api.do(t, http.MethodGet, "/traces"+query, "", nil)
		var filtered []model.Trace
		decode(t, response, &filtered)

		if len(filtered) != 1 || filtered[0].ID != wantID {
			t.Fatalf("%s returned %d traces", query, len(filtered))
		}
	}

	limited := api.do(t, http.MethodGet, "/traces?targetId="+target.ID+"&limit=2", "", nil)
	var page []model.Trace
	decode(t, limited, &page)
	if len(page) != 2 {
		t.Fatalf("limit returned %d", len(page))
	}
}

func TestListTracesRejectsAnUnknownStatus(t *testing.T) {
	api := newTestAPI(t, nil)

	response := api.do(t, http.MethodGet, "/traces?status=exploded", "", nil)
	if response.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", response.Code)
	}
}

func TestGetPinAndDeleteATrace(t *testing.T) {
	api := newTestAPI(t, nil)
	target := api.newTarget(t)
	trace := api.newTrace(t, target, nil)

	fetched := api.do(t, http.MethodGet, "/traces/"+trace.ID, "", nil)
	if fetched.Code != http.StatusOK {
		t.Fatalf("status = %d", fetched.Code)
	}

	var body model.Trace
	decode(t, fetched, &body)
	if body.ID != trace.ID || body.Pinned {
		t.Fatalf("trace = %+v", body)
	}

	messages, unsubscribe := api.hub.Subscribe(events.Filter{})
	defer unsubscribe()

	pinned := api.do(t, http.MethodPost, "/traces/"+trace.ID+"/pin", "", nil)
	decode(t, pinned, &body)
	if !body.Pinned {
		t.Fatal("expected the trace to be pinned")
	}

	select {
	case message := <-messages:
		if message.Event != EventTraceUpdated {
			t.Fatalf("event = %q", message.Event)
		}
	case <-time.After(time.Second):
		t.Fatal("pinning did not publish an update")
	}

	unpinned := api.do(t, http.MethodDelete, "/traces/"+trace.ID+"/pin", "", nil)
	decode(t, unpinned, &body)
	if body.Pinned {
		t.Fatal("expected the trace to be unpinned")
	}

	if code := api.do(t, http.MethodDelete, "/traces/"+trace.ID, "", nil).Code; code != http.StatusNoContent {
		t.Fatalf("delete = %d", code)
	}
	if code := api.do(t, http.MethodGet, "/traces/"+trace.ID, "", nil).Code; code != http.StatusNotFound {
		t.Fatalf("after delete = %d", code)
	}
}

func TestDiffTraces(t *testing.T) {
	api := newTestAPI(t, nil)
	target := api.newTarget(t)

	before := api.newTrace(t, target, func(trace *model.Trace) {
		trace.ResponseBody = json.RawMessage(`{"result":{"count":1,"gone":true}}`)
	})
	after := api.newTrace(t, target, func(trace *model.Trace) {
		trace.ResponseBody = json.RawMessage(`{"result":{"count":2,"added":"x"}}`)
	})

	if code := api.do(t, http.MethodGet, "/traces/"+after.ID+"/diff", "", nil).Code; code != http.StatusBadRequest {
		t.Fatalf("missing against = %d", code)
	}

	response := api.do(t, http.MethodGet, "/traces/"+after.ID+"/diff?against="+before.ID, "", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}

	var body diffBody
	decode(t, response, &body)

	if body.Before.ID != before.ID || body.After.ID != after.ID {
		t.Fatalf("refs = %+v %+v", body.Before, body.After)
	}
	if body.Response.Summary.Identical {
		t.Fatal("expected a response difference")
	}
	if body.Response.Summary.Changed != 1 || body.Response.Summary.Added != 1 || body.Response.Summary.Removed != 1 {
		t.Fatalf("summary = %+v", body.Response.Summary)
	}
	if !body.Request.Summary.Identical {
		t.Fatalf("requests should match: %+v", body.Request.Summary)
	}
}

func TestDiffAgainstAMissingTrace(t *testing.T) {
	api := newTestAPI(t, nil)
	target := api.newTarget(t)
	trace := api.newTrace(t, target, nil)

	response := api.do(t, http.MethodGet, "/traces/"+trace.ID+"/diff?against="+uuid.NewString(), "", nil)
	if response.Code != http.StatusNotFound {
		t.Fatalf("status = %d", response.Code)
	}
}

func TestTargetStats(t *testing.T) {
	api := newTestAPI(t, nil)
	target := api.newTarget(t)

	for i := 0; i < 3; i++ {
		api.newTrace(t, target, nil)
	}
	api.newTrace(t, target, func(trace *model.Trace) {
		trace.Status = model.StatusError
		trace.LatencyMs = 900
	})

	response := api.do(t, http.MethodGet, "/targets/"+target.ID+"/stats", "", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}

	var stats model.Stats
	decode(t, response, &stats)

	if stats.Total != 4 || stats.Errors != 1 {
		t.Fatalf("stats = %+v", stats)
	}
	if stats.Window != "1d" {
		t.Fatalf("window = %q", stats.Window)
	}
	if stats.LatencyMaxMs != 900 {
		t.Fatalf("latencyMax = %d", stats.LatencyMaxMs)
	}
	if len(stats.TopMethods) == 0 {
		t.Fatal("expected top methods")
	}

	if code := api.do(t, http.MethodGet, "/targets/"+target.ID+"/stats?window=nonsense", "", nil).Code; code != http.StatusBadRequest {
		t.Fatalf("bad window = %d", code)
	}
	if code := api.do(t, http.MethodGet, "/targets/"+uuid.NewString()+"/stats", "", nil).Code; code != http.StatusNotFound {
		t.Fatalf("unknown target = %d", code)
	}
}

func TestTargetIssues(t *testing.T) {
	api := newTestAPI(t, nil)
	target := api.newTarget(t)

	repeated := "aaaabbbbccccdddd"
	detail := "upstream timed out after 4500ms"

	for i := 0; i < 3; i++ {
		api.newTrace(t, target, func(trace *model.Trace) {
			trace.Status = model.StatusError
			trace.FingerprintHash = &repeated
			trace.ErrorDetail = &detail
		})
	}
	api.newTrace(t, target, nil)

	response := api.do(t, http.MethodGet, "/targets/"+target.ID+"/issues", "", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}

	var issues []model.Issue
	decode(t, response, &issues)

	if len(issues) != 1 {
		t.Fatalf("issues = %+v", issues)
	}
	if issues[0].Count != 3 || issues[0].FingerprintHash != repeated {
		t.Fatalf("issue = %+v", issues[0])
	}
	if !strings.Contains(issues[0].Title, "<n>") {
		t.Fatalf("title was not normalised: %q", issues[0].Title)
	}
}

func TestTargetToolsReportsDrift(t *testing.T) {
	api := newTestAPI(t, nil)
	target := api.newTarget(t)

	listing := "tools/list"

	api.newTrace(t, target, func(trace *model.Trace) {
		trace.RPCMethod = &listing
		trace.ResponseBody = json.RawMessage(`{"result":{"tools":[{"name":"search"},{"name":"write"}]}}`)
		trace.Timestamp = time.Now().UTC().Add(-time.Hour)
	})
	api.newTrace(t, target, func(trace *model.Trace) {
		trace.RPCMethod = &listing
		trace.ResponseBody = json.RawMessage(`{"result":{"tools":[{"name":"search"}]}}`)
	})

	response := api.do(t, http.MethodGet, "/targets/"+target.ID+"/tools", "", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}

	var body toolsBody
	decode(t, response, &body)

	if body.Current == nil || len(body.Current.Tools) != 1 {
		t.Fatalf("current = %+v", body.Current)
	}
	if body.Previous == nil || len(body.Previous.Tools) != 2 {
		t.Fatalf("previous = %+v", body.Previous)
	}
	if len(body.Drift) != 1 || body.Drift[0].Kind != toolset.DriftToolRemoved {
		t.Fatalf("drift = %+v", body.Drift)
	}
	if !body.Breaking {
		t.Fatal("a removed tool is breaking")
	}
	if len(body.History) != 2 {
		t.Fatalf("history = %+v", body.History)
	}
}

func TestTargetToolsIsEmptyWithoutListings(t *testing.T) {
	api := newTestAPI(t, nil)
	target := api.newTarget(t)
	api.newTrace(t, target, nil)

	response := api.do(t, http.MethodGet, "/targets/"+target.ID+"/tools", "", nil)

	var body toolsBody
	decode(t, response, &body)

	if body.Current != nil || body.Previous != nil || len(body.Drift) != 0 || body.Breaking {
		t.Fatalf("body = %+v", body)
	}
}

func TestRoutingReachesTheProxy(t *testing.T) {
	api := newTestAPI(t, nil)

	paths := []string{"/t/" + uuid.NewString(), "/t/" + uuid.NewString() + "/messages", "/t/" + uuid.NewString() + "/a/b/c"}
	methods := []string{http.MethodGet, http.MethodPost, http.MethodDelete}

	for _, path := range paths {
		for _, method := range methods {
			if code := api.do(t, method, path, "", nil).Code; code != proxyReachedStatus {
				t.Fatalf("%s %s = %d", method, path, code)
			}
		}
	}
}

func TestUnknownRoutesAreNotFound(t *testing.T) {
	api := newTestAPI(t, nil)

	if code := api.do(t, http.MethodGet, "/nope", "", nil).Code; code != http.StatusNotFound {
		t.Fatalf("status = %d", code)
	}
	if code := api.do(t, http.MethodPost, "/traces", "", nil).Code; code != http.StatusMethodNotAllowed {
		t.Fatalf("status = %d", code)
	}
}

func TestAPIKeyGuardsTheControlPlaneButNotTheProxy(t *testing.T) {
	api := newTestAPI(t, func(settings *config.Config) {
		settings.APIKey = "s3cret"
	})

	if code := api.do(t, http.MethodGet, "/targets", "", nil).Code; code != http.StatusUnauthorized {
		t.Fatalf("unauthenticated = %d", code)
	}

	authorized := api.do(t, http.MethodGet, "/targets", "", map[string]string{"X-API-Key": "s3cret"})
	if authorized.Code != http.StatusOK {
		t.Fatalf("authenticated = %d", authorized.Code)
	}

	if code := api.do(t, http.MethodPost, "/t/"+uuid.NewString(), "", nil).Code; code != proxyReachedStatus {
		t.Fatalf("proxy = %d", code)
	}
	if code := api.do(t, http.MethodGet, "/health", "", nil).Code; code != http.StatusOK {
		t.Fatalf("health = %d", code)
	}
}

func TestCORSPreflightPassesThroughTheRouter(t *testing.T) {
	api := newTestAPI(t, nil)

	response := api.do(t, http.MethodOptions, "/targets", "", map[string]string{
		"Origin":                         "http://localhost:3000",
		"Access-Control-Request-Method":  http.MethodPost,
		"Access-Control-Request-Headers": "content-type",
	})

	if response.Code != http.StatusNoContent {
		t.Fatalf("status = %d", response.Code)
	}
	if response.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("allow-origin = %q", response.Header().Get("Access-Control-Allow-Origin"))
	}
}

func TestEveryResponseCarriesARequestID(t *testing.T) {
	api := newTestAPI(t, nil)

	response := api.do(t, http.MethodGet, "/targets", "", nil)
	if response.Header().Get(requestIDHeader) == "" {
		t.Fatal("expected a request id")
	}
}

func TestTargetConformanceCatchesSchemaViolations(t *testing.T) {
	api := newTestAPI(t, nil)
	target := api.newTarget(t)

	listing := "tools/list"
	call := "tools/call"

	api.newTrace(t, target, func(trace *model.Trace) {
		trace.RPCMethod = &listing
		trace.ToolName = nil
		trace.ResponseBody = json.RawMessage(`{"result":{"tools":[
			{"name":"search_docs","inputSchema":{"type":"object","properties":{"q":{"type":"string"}},"required":["q"],"additionalProperties":false}},
			{"name":"never_used","inputSchema":{"type":"object"}}
		]}}`)
		trace.Timestamp = time.Now().UTC().Add(-time.Hour)
	})

	clean := "search_docs"
	api.newTrace(t, target, func(trace *model.Trace) {
		trace.RPCMethod = &call
		trace.ToolName = &clean
		trace.RequestBody = json.RawMessage(`{"method":"tools/call","params":{"name":"search_docs","arguments":{"q":"hello"}}}`)
	})
	api.newTrace(t, target, func(trace *model.Trace) {
		trace.RPCMethod = &call
		trace.ToolName = &clean
		trace.RequestBody = json.RawMessage(`{"method":"tools/call","params":{"name":"search_docs","arguments":{"limit":3}}}`)
	})

	ghost := "ghost_tool"
	api.newTrace(t, target, func(trace *model.Trace) {
		trace.RPCMethod = &call
		trace.ToolName = &ghost
		trace.RequestBody = json.RawMessage(`{"method":"tools/call","params":{"name":"ghost_tool","arguments":{}}}`)
	})

	response := api.do(t, http.MethodGet, "/targets/"+target.ID+"/conformance", "", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d body = %s", response.Code, response.Body.String())
	}

	var report conformance.Report
	decode(t, response, &report)

	if !report.ToolsAvailable {
		t.Fatal("a tools/list snapshot exists")
	}
	if report.CallsChecked != 3 {
		t.Fatalf("callsChecked = %d", report.CallsChecked)
	}
	if report.CallsWithProblem != 1 {
		t.Fatalf("callsWithProblem = %d", report.CallsWithProblem)
	}
	if len(report.Findings) != 1 {
		t.Fatalf("findings = %+v", report.Findings)
	}
	if report.Findings[0].ToolName != "search_docs" || report.Findings[0].Direction != conformance.DirectionArguments {
		t.Fatalf("finding = %+v", report.Findings[0])
	}
	if len(report.UndeclaredTools) != 1 || report.UndeclaredTools[0] != "ghost_tool" {
		t.Fatalf("undeclaredTools = %v", report.UndeclaredTools)
	}
	if len(report.UncalledTools) != 1 || report.UncalledTools[0] != "never_used" {
		t.Fatalf("uncalledTools = %v", report.UncalledTools)
	}
}

func TestTargetConformanceWithoutACatalogue(t *testing.T) {
	api := newTestAPI(t, nil)
	target := api.newTarget(t)

	response := api.do(t, http.MethodGet, "/targets/"+target.ID+"/conformance", "", nil)
	if response.Code != http.StatusOK {
		t.Fatalf("status = %d", response.Code)
	}

	var report conformance.Report
	decode(t, response, &report)

	if report.ToolsAvailable || len(report.Findings) != 0 {
		t.Fatalf("report = %+v", report)
	}
}

func TestTargetConformanceForAnUnknownTarget(t *testing.T) {
	api := newTestAPI(t, nil)

	if code := api.do(t, http.MethodGet, "/targets/"+uuid.NewString()+"/conformance", "", nil).Code; code != http.StatusNotFound {
		t.Fatalf("status = %d", code)
	}
}
