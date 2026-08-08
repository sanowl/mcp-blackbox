package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
	"github.com/sanowl/mcp-blackbox/goapi/internal/store"
)

type harness struct {
	server *Server
	store  *store.Store
}

func newHarness(t *testing.T) *harness {
	t.Helper()

	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("set TEST_DATABASE_URL to run the MCP server tests against a real Postgres")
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

	logger := slog.New(slog.NewTextHandler(io.Discard, nil))
	return &harness{server: New(database, logger, "test"), store: database}
}

func (h *harness) rpc(t *testing.T, body string) map[string]any {
	t.Helper()

	request := httptest.NewRequest(http.MethodPost, "/mcp", bytes.NewReader([]byte(body)))
	request.Header.Set("Content-Type", "application/json")

	recorder := httptest.NewRecorder()
	h.server.ServeHTTP(recorder, request)

	if recorder.Code != http.StatusOK && recorder.Code != http.StatusAccepted {
		t.Fatalf("status = %d body = %s", recorder.Code, recorder.Body.String())
	}

	if recorder.Body.Len() == 0 {
		return nil
	}

	var envelope map[string]any
	if err := json.Unmarshal(recorder.Body.Bytes(), &envelope); err != nil {
		t.Fatalf("could not decode %s: %v", recorder.Body.String(), err)
	}
	return envelope
}

func (h *harness) callTool(t *testing.T, name, arguments string) string {
	t.Helper()

	envelope := h.rpc(t, `{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"`+name+`","arguments":`+arguments+`}}`)

	result, ok := envelope["result"].(map[string]any)
	if !ok {
		t.Fatalf("no result in %+v", envelope)
	}

	content, ok := result["content"].([]any)
	if !ok || len(content) == 0 {
		t.Fatalf("no content in %+v", result)
	}

	first, _ := content[0].(map[string]any)
	text, _ := first["text"].(string)

	if failed, _ := result["isError"].(bool); failed {
		t.Fatalf("tool %s reported a failure: %s", name, text)
	}

	return text
}

func (h *harness) seed(t *testing.T) model.Target {
	t.Helper()

	target, err := h.store.CreateTarget(context.Background(), "mcp-probe-"+uuid.NewString()[:8], "https://mcp.example.com/rpc")
	if err != nil {
		t.Fatalf("could not create a target: %v", err)
	}
	t.Cleanup(func() { _ = h.store.DeleteTarget(context.Background(), target.ID) })

	listing := "tools/list"
	call := "tools/call"
	tool := "search_docs"
	detail := "upstream exploded"

	traces := []*model.Trace{
		{
			TargetID:     target.ID,
			RPCMethod:    &listing,
			Status:       model.StatusOK,
			ResponseBody: json.RawMessage(`{"result":{"tools":[{"name":"search_docs","inputSchema":{"type":"object","properties":{"q":{"type":"string"}},"required":["q"]}}]}}`),
			Timestamp:    time.Now().UTC().Add(-time.Hour),
		},
		{
			TargetID:    target.ID,
			RPCMethod:   &call,
			ToolName:    &tool,
			Status:      model.StatusOK,
			RequestBody: json.RawMessage(`{"method":"tools/call","params":{"name":"search_docs","arguments":{"q":"hello"}}}`),
			Timestamp:   time.Now().UTC(),
		},
		{
			TargetID:        target.ID,
			RPCMethod:       &call,
			ToolName:        &tool,
			Status:          model.StatusError,
			Pinned:          true,
			ErrorDetail:     &detail,
			FingerprintHash: strptr("abc123def456"),
			RequestBody:     json.RawMessage(`{"method":"tools/call","params":{"name":"search_docs","arguments":{"limit":2}}}`),
			Timestamp:       time.Now().UTC(),
		},
	}

	for _, trace := range traces {
		if err := h.store.InsertTrace(context.Background(), trace); err != nil {
			t.Fatalf("could not insert a trace: %v", err)
		}
	}

	return target
}

func strptr(value string) *string {
	return &value
}

func TestInitializeAdvertisesToolCapability(t *testing.T) {
	h := newHarness(t)

	envelope := h.rpc(t, `{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}`)
	result := envelope["result"].(map[string]any)

	if result["protocolVersion"] != ProtocolVersion {
		t.Fatalf("protocolVersion = %v", result["protocolVersion"])
	}

	capabilities := result["capabilities"].(map[string]any)
	if _, ok := capabilities["tools"]; !ok {
		t.Fatalf("capabilities = %+v", capabilities)
	}

	info := result["serverInfo"].(map[string]any)
	if info["name"] != ServerName {
		t.Fatalf("serverInfo = %+v", info)
	}
}

func TestNotificationsGetNoResponse(t *testing.T) {
	h := newHarness(t)

	if envelope := h.rpc(t, `{"jsonrpc":"2.0","method":"notifications/initialized"}`); envelope != nil {
		t.Fatalf("a notification must not be answered: %+v", envelope)
	}
}

func TestToolsListAdvertisesEveryTool(t *testing.T) {
	h := newHarness(t)

	envelope := h.rpc(t, `{"jsonrpc":"2.0","id":2,"method":"tools/list"}`)
	tools := envelope["result"].(map[string]any)["tools"].([]any)

	names := map[string]bool{}
	for _, entry := range tools {
		record := entry.(map[string]any)
		names[record["name"].(string)] = true

		if record["description"] == "" {
			t.Fatalf("tool %v has no description", record["name"])
		}
		if _, ok := record["inputSchema"].(map[string]any); !ok {
			t.Fatalf("tool %v has no input schema", record["name"])
		}
	}

	for _, expected := range []string{
		"list_targets", "search_traces", "get_trace", "list_failures",
		"tool_drift", "schema_violations", "target_stats",
	} {
		if !names[expected] {
			t.Fatalf("%s is not advertised, got %v", expected, names)
		}
	}
}

func TestSearchTracesFindsRecordedCalls(t *testing.T) {
	h := newHarness(t)
	target := h.seed(t)

	text := h.callTool(t, "search_traces", `{"target":"`+target.Name+`","tool":"search_docs"}`)

	var rows []map[string]any
	if err := json.Unmarshal([]byte(text), &rows); err != nil {
		t.Fatalf("not JSON: %s", text)
	}
	if len(rows) != 2 {
		t.Fatalf("rows = %d", len(rows))
	}
	if rows[0]["tool"] != "search_docs" {
		t.Fatalf("row = %+v", rows[0])
	}
}

func TestSearchTracesFiltersByStatus(t *testing.T) {
	h := newHarness(t)
	target := h.seed(t)

	text := h.callTool(t, "search_traces", `{"target":"`+target.Name+`","status":"error"}`)

	var rows []map[string]any
	_ = json.Unmarshal([]byte(text), &rows)

	if len(rows) != 1 || rows[0]["error"] != "upstream exploded" {
		t.Fatalf("rows = %+v", rows)
	}
}

func TestGetTraceReturnsTheFullCall(t *testing.T) {
	h := newHarness(t)
	target := h.seed(t)

	list := h.callTool(t, "search_traces", `{"target":"`+target.Name+`","tool":"search_docs"}`)
	var rows []map[string]any
	_ = json.Unmarshal([]byte(list), &rows)

	text := h.callTool(t, "get_trace", `{"traceId":"`+rows[0]["traceId"].(string)+`"}`)

	if !strings.Contains(text, "requestBody") {
		t.Fatalf("expected a full trace, got %s", text)
	}
}

func TestListFailuresGroupsErrors(t *testing.T) {
	h := newHarness(t)
	target := h.seed(t)

	text := h.callTool(t, "list_failures", `{"target":"`+target.Name+`"}`)

	var issues []map[string]any
	_ = json.Unmarshal([]byte(text), &issues)

	if len(issues) != 1 || issues[0]["fingerprintHash"] != "abc123def456" {
		t.Fatalf("issues = %+v", issues)
	}
}

func TestSchemaViolationsReportsBadArguments(t *testing.T) {
	h := newHarness(t)
	target := h.seed(t)

	text := h.callTool(t, "schema_violations", `{"target":"`+target.Name+`"}`)

	var report map[string]any
	_ = json.Unmarshal([]byte(text), &report)

	if report["callsWithProblem"].(float64) != 1 {
		t.Fatalf("report = %s", text)
	}
}

func TestTargetStatsSummarisesTraffic(t *testing.T) {
	h := newHarness(t)
	target := h.seed(t)

	text := h.callTool(t, "target_stats", `{"target":"`+target.Name+`"}`)

	var stats map[string]any
	_ = json.Unmarshal([]byte(text), &stats)

	if stats["total"].(float64) != 3 || stats["errors"].(float64) != 1 {
		t.Fatalf("stats = %s", text)
	}
}

func TestToolDriftReportsNoChangeForASingleSnapshot(t *testing.T) {
	h := newHarness(t)
	target := h.seed(t)

	text := h.callTool(t, "tool_drift", `{"target":"`+target.Name+`"}`)

	if !strings.Contains(text, "has not changed") {
		t.Fatalf("text = %s", text)
	}
}

func TestAnUnknownTargetIsAToolErrorNotAProtocolError(t *testing.T) {
	h := newHarness(t)

	envelope := h.rpc(t, `{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"list_failures","arguments":{"target":"nothing-here"}}}`)
	result := envelope["result"].(map[string]any)

	if failed, _ := result["isError"].(bool); !failed {
		t.Fatalf("expected isError, got %+v", result)
	}
	if _, present := envelope["error"]; present {
		t.Fatal("a missing target is a tool-level failure, not a JSON-RPC error")
	}
}

func TestUnknownToolIsARPCError(t *testing.T) {
	h := newHarness(t)

	envelope := h.rpc(t, `{"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"nope"}}`)

	failure, ok := envelope["error"].(map[string]any)
	if !ok || failure["code"].(float64) != codeInvalidParams {
		t.Fatalf("envelope = %+v", envelope)
	}
}

func TestUnknownMethodIsARPCError(t *testing.T) {
	h := newHarness(t)

	envelope := h.rpc(t, `{"jsonrpc":"2.0","id":7,"method":"resources/list"}`)

	failure, ok := envelope["error"].(map[string]any)
	if !ok || failure["code"].(float64) != codeMethodNotFound {
		t.Fatalf("envelope = %+v", envelope)
	}
}

func TestMalformedBodyIsAParseError(t *testing.T) {
	h := newHarness(t)

	request := httptest.NewRequest(http.MethodPost, "/mcp", bytes.NewReader([]byte("not json")))
	recorder := httptest.NewRecorder()
	h.server.ServeHTTP(recorder, request)

	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", recorder.Code)
	}
	if !strings.Contains(recorder.Body.String(), "-32700") {
		t.Fatalf("body = %s", recorder.Body.String())
	}
}
