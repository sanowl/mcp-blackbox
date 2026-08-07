package jsonrpc

import "testing"

func decode(t *testing.T, raw string) any {
	t.Helper()

	value, ok := Decode([]byte(raw))
	if !ok {
		t.Fatalf("could not decode %s", raw)
	}
	return value
}

func TestDecodeRequestReadsMethodAndID(t *testing.T) {
	facts := DecodeRequest(decode(t, `{"jsonrpc":"2.0","id":7,"method":"tools/list"}`))

	if facts.Method != "tools/list" {
		t.Fatalf("method = %q", facts.Method)
	}
	if facts.ID != "7" {
		t.Fatalf("id = %q", facts.ID)
	}
	if facts.IsNotification {
		t.Fatal("a request with an id is not a notification")
	}
	if facts.BatchSize != 1 {
		t.Fatalf("batchSize = %d", facts.BatchSize)
	}
}

func TestDecodeRequestReadsToolName(t *testing.T) {
	facts := DecodeRequest(decode(t, `{"jsonrpc":"2.0","id":"a","method":"tools/call","params":{"name":"search_docs"}}`))

	if facts.ToolName != "search_docs" {
		t.Fatalf("toolName = %q", facts.ToolName)
	}
}

func TestDecodeRequestOnlyTreatsToolsCallAsCarryingAToolName(t *testing.T) {
	facts := DecodeRequest(decode(t, `{"jsonrpc":"2.0","id":1,"method":"resources/read","params":{"name":"not-a-tool"}}`))

	if facts.ToolName != "" {
		t.Fatalf("toolName = %q", facts.ToolName)
	}
}

func TestDecodeRequestRecognisesNotifications(t *testing.T) {
	facts := DecodeRequest(decode(t, `{"jsonrpc":"2.0","method":"notifications/initialized"}`))

	if !facts.IsNotification {
		t.Fatal("expected a notification")
	}
	if facts.ID != "" {
		t.Fatalf("id = %q", facts.ID)
	}
}

func TestDecodeRequestReportsBatchSize(t *testing.T) {
	facts := DecodeRequest(decode(t, `[{"jsonrpc":"2.0","id":1,"method":"tools/list"},{"jsonrpc":"2.0","id":2,"method":"resources/list"}]`))

	if facts.BatchSize != 2 {
		t.Fatalf("batchSize = %d", facts.BatchSize)
	}
	if facts.Method != "tools/list" {
		t.Fatalf("method = %q", facts.Method)
	}
}

func TestDecodeRequestSurvivesNonObjectBodies(t *testing.T) {
	if facts := DecodeRequest(decode(t, `"not an envelope"`)); facts.BatchSize != 0 {
		t.Fatalf("batchSize = %d", facts.BatchSize)
	}
	if facts := DecodeRequest(nil); facts.Method != "" {
		t.Fatalf("method = %q", facts.Method)
	}
	if _, ok := Decode([]byte("not json")); ok {
		t.Fatal("expected invalid JSON to be rejected")
	}
}

func TestDecodeResponseExtractsErrorEnvelope(t *testing.T) {
	facts := DecodeResponse(decode(t, `{"jsonrpc":"2.0","id":1,"error":{"code":-32601,"message":"Method not found"}}`))

	if facts.ErrorCode == nil || *facts.ErrorCode != -32601 {
		t.Fatalf("errorCode = %v", facts.ErrorCode)
	}
	if facts.ErrorMessage != "Method not found" {
		t.Fatalf("errorMessage = %q", facts.ErrorMessage)
	}
}

func TestDecodeResponseFindsErrorInsideBatch(t *testing.T) {
	facts := DecodeResponse(decode(t, `[{"jsonrpc":"2.0","id":1,"result":{}},{"jsonrpc":"2.0","id":2,"error":{"code":-32602,"message":"Invalid params"}}]`))

	if facts.ErrorCode == nil || *facts.ErrorCode != -32602 {
		t.Fatalf("errorCode = %v", facts.ErrorCode)
	}
	if len(facts.IDs) != 2 {
		t.Fatalf("ids = %v", facts.IDs)
	}
}

func TestDecodeResponseFlagsToolFailure(t *testing.T) {
	facts := DecodeResponse(decode(t, `{"jsonrpc":"2.0","id":1,"result":{"isError":true,"content":[{"type":"text","text":"upstream 500"}]}}`))

	if !facts.ToolFailed {
		t.Fatal("expected toolFailed")
	}
	if facts.ErrorCode != nil {
		t.Fatalf("errorCode = %v", facts.ErrorCode)
	}
}

func TestDecodeResponseLeavesCleanResultAlone(t *testing.T) {
	facts := DecodeResponse(decode(t, `{"jsonrpc":"2.0","id":1,"result":{"tools":[]}}`))

	if facts.ErrorCode != nil || facts.ErrorMessage != "" || facts.ToolFailed {
		t.Fatalf("unexpected facts %+v", facts)
	}
	if len(facts.IDs) != 1 || facts.IDs[0] != "1" {
		t.Fatalf("ids = %v", facts.IDs)
	}
}

func TestProtocolVersionReadsInitializeResult(t *testing.T) {
	value := decode(t, `{"jsonrpc":"2.0","id":1,"result":{"protocolVersion":"2025-06-18"}}`)

	if version := ProtocolVersion(value); version != "2025-06-18" {
		t.Fatalf("version = %q", version)
	}
}

func TestNormalizeIDKeepsIntegersExact(t *testing.T) {
	value := decode(t, `{"id":9007199254740993}`)

	id, ok := NormalizeID(Messages(value)[0]["id"])
	if !ok || id != "9007199254740993" {
		t.Fatalf("id = %q ok = %v", id, ok)
	}
}
