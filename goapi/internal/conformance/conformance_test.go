package conformance

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonrpc"
	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
	"github.com/sanowl/mcp-blackbox/goapi/internal/toolset"
)

func catalogue(t *testing.T, raw string) []toolset.Descriptor {
	t.Helper()

	value, ok := jsonrpc.Decode([]byte(raw))
	if !ok {
		t.Fatalf("could not decode %s", raw)
	}

	tools, ok := toolset.Extract(value)
	if !ok {
		t.Fatalf("no tools in %s", raw)
	}
	return tools
}

func call(request, response string) model.Trace {
	method := jsonrpc.MethodToolsCall

	return model.Trace{
		ID:           uuid.NewString(),
		RPCMethod:    &method,
		RequestBody:  json.RawMessage(request),
		ResponseBody: json.RawMessage(response),
		Timestamp:    time.Now().UTC(),
	}
}

const searchTools = `{"result":{"tools":[
	{"name":"search_docs","inputSchema":{"type":"object","properties":{"q":{"type":"string"},"limit":{"type":"integer"}},"required":["q"],"additionalProperties":false}},
	{"name":"ping","inputSchema":{"type":"object"}}
]}}`

func TestCleanTrafficProducesNoFindings(t *testing.T) {
	tools := catalogue(t, searchTools)
	traces := []model.Trace{
		call(`{"method":"tools/call","params":{"name":"search_docs","arguments":{"q":"hello","limit":5}}}`, `{"result":{}}`),
	}

	report := Analyze("target-1", tools, traces, 100)

	if report.CallsChecked != 1 {
		t.Fatalf("callsChecked = %d", report.CallsChecked)
	}
	if len(report.Findings) != 0 {
		t.Fatalf("findings = %+v", report.Findings)
	}
	if report.CallsWithProblem != 0 {
		t.Fatalf("callsWithProblem = %d", report.CallsWithProblem)
	}
}

func TestMissingRequiredArgumentIsCaught(t *testing.T) {
	tools := catalogue(t, searchTools)
	traces := []model.Trace{
		call(`{"method":"tools/call","params":{"name":"search_docs","arguments":{"limit":5}}}`, `{"result":{}}`),
	}

	report := Analyze("target-1", tools, traces, 100)

	if len(report.Findings) != 1 {
		t.Fatalf("findings = %+v", report.Findings)
	}
	finding := report.Findings[0]
	if finding.Direction != DirectionArguments || finding.ToolName != "search_docs" {
		t.Fatalf("finding = %+v", finding)
	}
	if finding.Violations[0].Path != "$.q" {
		t.Fatalf("violation = %+v", finding.Violations[0])
	}
	if report.CallsWithProblem != 1 {
		t.Fatalf("callsWithProblem = %d", report.CallsWithProblem)
	}
}

func TestWrongArgumentTypeIsCaught(t *testing.T) {
	tools := catalogue(t, searchTools)
	traces := []model.Trace{
		call(`{"method":"tools/call","params":{"name":"search_docs","arguments":{"q":"a","limit":"five"}}}`, `{"result":{}}`),
	}

	report := Analyze("target-1", tools, traces, 100)

	if len(report.Findings) != 1 || report.Findings[0].Violations[0].Path != "$.limit" {
		t.Fatalf("findings = %+v", report.Findings)
	}
}

func TestUndeclaredArgumentIsCaught(t *testing.T) {
	tools := catalogue(t, searchTools)
	traces := []model.Trace{
		call(`{"method":"tools/call","params":{"name":"search_docs","arguments":{"q":"a","sneaky":true}}}`, `{"result":{}}`),
	}

	report := Analyze("target-1", tools, traces, 100)

	if len(report.Findings) != 1 || report.Findings[0].Violations[0].Path != "$.sneaky" {
		t.Fatalf("findings = %+v", report.Findings)
	}
}

func TestCallToAnUndeclaredToolIsReported(t *testing.T) {
	tools := catalogue(t, searchTools)
	traces := []model.Trace{
		call(`{"method":"tools/call","params":{"name":"ghost_tool","arguments":{}}}`, `{"result":{}}`),
	}

	report := Analyze("target-1", tools, traces, 100)

	if len(report.UndeclaredTools) != 1 || report.UndeclaredTools[0] != "ghost_tool" {
		t.Fatalf("undeclaredTools = %v", report.UndeclaredTools)
	}
	if len(report.Findings) != 0 {
		t.Fatalf("an undeclared tool has no schema to violate: %+v", report.Findings)
	}
}

func TestNeverCalledToolsAreReported(t *testing.T) {
	tools := catalogue(t, searchTools)
	traces := []model.Trace{
		call(`{"method":"tools/call","params":{"name":"search_docs","arguments":{"q":"a"}}}`, `{"result":{}}`),
	}

	report := Analyze("target-1", tools, traces, 100)

	if len(report.UncalledTools) != 1 || report.UncalledTools[0] != "ping" {
		t.Fatalf("uncalledTools = %v", report.UncalledTools)
	}
}

func TestStructuredResultIsValidatedAgainstOutputSchema(t *testing.T) {
	tools := catalogue(t, `{"result":{"tools":[
		{"name":"lookup","inputSchema":{"type":"object"},"outputSchema":{"type":"object","properties":{"count":{"type":"integer"}},"required":["count"]}}
	]}}`)

	good := call(`{"method":"tools/call","params":{"name":"lookup","arguments":{}}}`,
		`{"result":{"structuredContent":{"count":3}}}`)
	bad := call(`{"method":"tools/call","params":{"name":"lookup","arguments":{}}}`,
		`{"result":{"structuredContent":{"count":"three"}}}`)

	if report := Analyze("t", tools, []model.Trace{good}, 100); len(report.Findings) != 0 {
		t.Fatalf("a conforming result should be clean: %+v", report.Findings)
	}

	report := Analyze("t", tools, []model.Trace{bad}, 100)
	if len(report.Findings) != 1 || report.Findings[0].Direction != DirectionResult {
		t.Fatalf("findings = %+v", report.Findings)
	}
}

func TestResultsAreOnlyCheckedWhenAnOutputSchemaIsDeclared(t *testing.T) {
	tools := catalogue(t, searchTools)
	traces := []model.Trace{
		call(`{"method":"tools/call","params":{"name":"search_docs","arguments":{"q":"a"}}}`,
			`{"result":{"structuredContent":{"anything":true}}}`),
	}

	if report := Analyze("t", tools, traces, 100); len(report.Findings) != 0 {
		t.Fatalf("findings = %+v", report.Findings)
	}
}

func TestNonToolCallTracesAreIgnored(t *testing.T) {
	tools := catalogue(t, searchTools)
	listing := "tools/list"

	traces := []model.Trace{
		{ID: uuid.NewString(), RPCMethod: &listing, RequestBody: json.RawMessage(`{"method":"tools/list"}`)},
		{ID: uuid.NewString(), RequestBody: json.RawMessage(`{}`)},
	}

	report := Analyze("t", tools, traces, 100)
	if report.CallsChecked != 0 {
		t.Fatalf("callsChecked = %d", report.CallsChecked)
	}
}

func TestMissingArgumentsAreTreatedAsAnEmptyObject(t *testing.T) {
	tools := catalogue(t, searchTools)
	traces := []model.Trace{
		call(`{"method":"tools/call","params":{"name":"search_docs"}}`, `{"result":{}}`),
	}

	report := Analyze("t", tools, traces, 100)
	if len(report.Findings) != 1 || report.Findings[0].Violations[0].Rule != "required" {
		t.Fatalf("findings = %+v", report.Findings)
	}
}

func TestToolSummariesCountCallsAndProblems(t *testing.T) {
	tools := catalogue(t, searchTools)
	traces := []model.Trace{
		call(`{"method":"tools/call","params":{"name":"search_docs","arguments":{"q":"a"}}}`, `{"result":{}}`),
		call(`{"method":"tools/call","params":{"name":"search_docs","arguments":{}}}`, `{"result":{}}`),
		call(`{"method":"tools/call","params":{"name":"ping","arguments":{}}}`, `{"result":{}}`),
	}

	report := Analyze("t", tools, traces, 100)

	byName := map[string]ToolSummary{}
	for _, summary := range report.Tools {
		byName[summary.Name] = summary
	}

	if byName["search_docs"].Calls != 2 || byName["search_docs"].CallsWithProblem != 1 {
		t.Fatalf("search_docs = %+v", byName["search_docs"])
	}
	if byName["ping"].Calls != 1 || byName["ping"].CallsWithProblem != 0 {
		t.Fatalf("ping = %+v", byName["ping"])
	}
	if !byName["search_docs"].HasInputSchema {
		t.Fatal("search_docs declares an input schema")
	}
	if byName["search_docs"].HasOutputSchema {
		t.Fatal("search_docs declares no output schema")
	}
}

func TestFindingsAreCapped(t *testing.T) {
	tools := catalogue(t, searchTools)

	traces := make([]model.Trace, 0, 10)
	for i := 0; i < 10; i++ {
		traces = append(traces, call(`{"method":"tools/call","params":{"name":"search_docs","arguments":{}}}`, `{"result":{}}`))
	}

	report := Analyze("t", tools, traces, 3)

	if len(report.Findings) != 3 {
		t.Fatalf("findings = %d", len(report.Findings))
	}
	if report.CallsWithProblem != 10 {
		t.Fatalf("the cap must not change the counts: %d", report.CallsWithProblem)
	}
}

func TestNoCatalogueMeansNothingToCheckAgainst(t *testing.T) {
	traces := []model.Trace{
		call(`{"method":"tools/call","params":{"name":"search_docs","arguments":{}}}`, `{"result":{}}`),
	}

	report := Analyze("t", nil, traces, 100)

	if report.ToolsAvailable {
		t.Fatal("no catalogue was supplied")
	}
	if len(report.Findings) != 0 {
		t.Fatalf("findings = %+v", report.Findings)
	}
	if len(report.UndeclaredTools) != 1 {
		t.Fatalf("undeclaredTools = %v", report.UndeclaredTools)
	}
}

func TestMalformedTraceBodiesAreSkipped(t *testing.T) {
	tools := catalogue(t, searchTools)
	method := jsonrpc.MethodToolsCall

	traces := []model.Trace{
		{ID: uuid.NewString(), RPCMethod: &method, RequestBody: json.RawMessage(`not json`)},
		{ID: uuid.NewString(), RPCMethod: &method, RequestBody: json.RawMessage(`{"method":"tools/call"}`)},
		{ID: uuid.NewString(), RPCMethod: &method, RequestBody: json.RawMessage(`{"method":"tools/call","params":{"name":""}}`)},
	}

	report := Analyze("t", tools, traces, 100)
	if report.CallsChecked != 0 {
		t.Fatalf("callsChecked = %d", report.CallsChecked)
	}
}
