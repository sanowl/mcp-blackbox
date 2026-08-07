package jsonrpc

import "testing"

func FuzzDecodeRequest(f *testing.F) {
	seeds := []string{
		`{"jsonrpc":"2.0","id":1,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":"a","method":"tools/call","params":{"name":"x"}}`,
		`[{"id":1,"method":"a"},{"id":2,"method":"b"}]`,
		`[]`,
		`{}`,
		`null`,
		`"string"`,
		`123`,
		`{"method":123}`,
		`{"id":{"nested":true},"method":"x"}`,
		`{"method":"tools/call","params":"not an object"}`,
		`{"method":"tools/call","params":{"name":42}}`,
		`[[[[[]]]]]`,
		`not json`,
	}

	for _, seed := range seeds {
		f.Add(seed)
	}

	f.Fuzz(func(t *testing.T, raw string) {
		value, ok := Decode([]byte(raw))
		if !ok {
			return
		}

		facts := DecodeRequest(value)

		if facts.BatchSize < 0 {
			t.Fatalf("negative batch size for %q", raw)
		}
		if facts.IsNotification && facts.ID != "" {
			t.Fatalf("a notification carried an id: %q", raw)
		}
		if facts.ToolName != "" && facts.Method != MethodToolsCall {
			t.Fatalf("a tool name came from method %q: %s", facts.Method, raw)
		}

		response := DecodeResponse(value)
		if response.ErrorCode != nil && response.ErrorMessage == "" && *response.ErrorCode == 0 {
			t.Fatalf("an empty error envelope was reported for %q", raw)
		}
		for _, id := range response.IDs {
			if id == "" {
				t.Fatalf("an empty id was collected from %q", raw)
			}
		}

		if ProtocolVersion(value) != ProtocolVersion(value) {
			t.Fatalf("ProtocolVersion is not deterministic for %q", raw)
		}
	})
}
