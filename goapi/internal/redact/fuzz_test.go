package redact

import (
	"encoding/json"
	"strings"
	"testing"
)

func FuzzBody(f *testing.F) {
	seeds := []string{
		`{}`,
		`[]`,
		`null`,
		`"plain"`,
		`123`,
		`{"token":"secret"}`,
		`{"a":{"b":{"password":"secret"}}}`,
		`[{"apiKey":"secret"},{"safe":1}]`,
		`{"a":1,"a":2}`,
		`{"deep":[[[[{"secret":"x"}]]]]}`,
		`{"unicode":"héllo","emoji":"🔒"}`,
		`{"big":9007199254740993,"float":1.5e10}`,
		`not json`,
		`{"truncated":`,
	}

	for _, seed := range seeds {
		f.Add(seed)
	}

	redactor := New(nil, []string{"**.hidden"})

	f.Fuzz(func(t *testing.T, raw string) {
		input := json.RawMessage(raw)
		output := redactor.Body(input)

		if !json.Valid([]byte(raw)) {
			if string(output) != raw {
				t.Fatalf("invalid input should be returned unchanged: %q became %q", raw, output)
			}
			return
		}

		if !json.Valid(output) {
			t.Fatalf("valid input %q produced invalid JSON %q", raw, output)
		}

		var reparsed any
		if err := json.Unmarshal(output, &reparsed); err != nil {
			t.Fatalf("output did not reparse: %v", err)
		}
	})
}

func FuzzBodyNeverLeaksASensitiveValue(f *testing.F) {
	f.Add(`{"token":"SENTINEL"}`)
	f.Add(`{"a":{"api_key":"SENTINEL"}}`)
	f.Add(`[{"Authorization":"SENTINEL"}]`)
	f.Add(`{"nested":[{"refreshToken":"SENTINEL"}]}`)

	redactor := New(nil, nil)

	f.Fuzz(func(t *testing.T, raw string) {
		if !json.Valid([]byte(raw)) {
			return
		}

		var decoded any
		if err := json.Unmarshal([]byte(raw), &decoded); err != nil {
			return
		}
		if !carriesSensitiveKey(decoded) {
			return
		}

		output := string(redactor.Body(json.RawMessage(raw)))

		if strings.Contains(raw, `"SENTINEL"`) && strings.Contains(output, `"SENTINEL"`) && onlyUnderSensitiveKeys(decoded) {
			t.Fatalf("a sensitive value survived redaction: %s", output)
		}
	})
}

func carriesSensitiveKey(value any) bool {
	switch typed := value.(type) {
	case map[string]any:
		for key, child := range typed {
			if isDefaultSensitive(key) || carriesSensitiveKey(child) {
				return true
			}
		}
	case []any:
		for _, child := range typed {
			if carriesSensitiveKey(child) {
				return true
			}
		}
	}
	return false
}

func onlyUnderSensitiveKeys(value any) bool {
	switch typed := value.(type) {
	case map[string]any:
		for key, child := range typed {
			if child == "SENTINEL" && !isDefaultSensitive(key) {
				return false
			}
			if !onlyUnderSensitiveKeys(child) {
				return false
			}
		}
	case []any:
		for _, child := range typed {
			if child == "SENTINEL" {
				return false
			}
			if !onlyUnderSensitiveKeys(child) {
				return false
			}
		}
	case string:
		if typed == "SENTINEL" {
			return false
		}
	}
	return true
}

func isDefaultSensitive(key string) bool {
	normalized := NormalizeKey(key)
	for _, candidate := range DefaultKeys {
		if normalized == candidate {
			return true
		}
	}
	return false
}
