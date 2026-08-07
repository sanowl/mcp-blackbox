package redact

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestBodyReplacesSensitiveKeys(t *testing.T) {
	redactor := New(nil, nil)

	out := redactor.Body(json.RawMessage(`{"apiKey":"sk-live-1","nested":{"access_token":"abc","keep":1}}`))

	if strings.Contains(string(out), "sk-live-1") || strings.Contains(string(out), "abc") {
		t.Fatalf("secret survived redaction: %s", out)
	}
	if !strings.Contains(string(out), `"keep":1`) {
		t.Fatalf("unrelated value was lost: %s", out)
	}
}

func TestBodyPreservesKeyOrder(t *testing.T) {
	redactor := New(nil, nil)

	out := redactor.Body(json.RawMessage(`{"zebra":1,"apple":2,"token":"x","middle":3}`))

	expected := `{"zebra":1,"apple":2,"token":"[redacted]","middle":3}`
	if string(out) != expected {
		t.Fatalf("out = %s", out)
	}
}

func TestBodyKeepsNumbersExact(t *testing.T) {
	redactor := New(nil, nil)

	out := redactor.Body(json.RawMessage(`{"id":9007199254740993,"ratio":1.50}`))

	if string(out) != `{"id":9007199254740993,"ratio":1.50}` {
		t.Fatalf("out = %s", out)
	}
}

func TestBodyWalksArrays(t *testing.T) {
	redactor := New(nil, nil)

	out := redactor.Body(json.RawMessage(`{"items":[{"password":"a"},{"safe":"b"}]}`))

	if strings.Contains(string(out), `"a"`) {
		t.Fatalf("secret survived: %s", out)
	}
	if !strings.Contains(string(out), `"safe":"b"`) {
		t.Fatalf("unrelated value lost: %s", out)
	}
}

func TestBodyHonoursExtraKeysAndPaths(t *testing.T) {
	redactor := New([]string{"customerRef"}, []string{"params.arguments.query"})

	out := redactor.Body(json.RawMessage(`{"customerRef":"c-1","params":{"arguments":{"query":"secret","limit":5}}}`))

	if strings.Contains(string(out), "c-1") || strings.Contains(string(out), "secret") {
		t.Fatalf("configured redaction did not apply: %s", out)
	}
	if !strings.Contains(string(out), `"limit":5`) {
		t.Fatalf("sibling value lost: %s", out)
	}
}

func TestBodySupportsWildcardPaths(t *testing.T) {
	redactor := New(nil, []string{"**.ssn"})

	out := redactor.Body(json.RawMessage(`{"a":{"b":{"ssn":"111"}},"ssn":"222"}`))

	if strings.Contains(string(out), "111") || strings.Contains(string(out), "222") {
		t.Fatalf("wildcard path did not apply: %s", out)
	}
}

func TestBodyLeavesNonObjectPayloadsIntact(t *testing.T) {
	redactor := New(nil, nil)

	if out := redactor.Body(json.RawMessage(`"plain"`)); string(out) != `"plain"` {
		t.Fatalf("out = %s", out)
	}
	if out := redactor.Body(nil); out != nil {
		t.Fatalf("out = %s", out)
	}
}

func TestBodyReturnsInputWhenNotValidJSON(t *testing.T) {
	redactor := New(nil, nil)

	if out := redactor.Body(json.RawMessage(`{oops`)); string(out) != `{oops` {
		t.Fatalf("out = %s", out)
	}
}

func TestHeadersRedactByNormalisedName(t *testing.T) {
	redactor := New(nil, nil)

	out := redactor.Headers(map[string]string{"Authorization": "Bearer x", "content-type": "application/json"})

	if out["Authorization"] != Placeholder {
		t.Fatalf("authorization = %q", out["Authorization"])
	}
	if out["content-type"] != "application/json" {
		t.Fatalf("content-type = %q", out["content-type"])
	}
}

func TestNormalizeKeyStripsSeparators(t *testing.T) {
	for _, variant := range []string{"api_key", "API-KEY", "Api Key", "apiKey"} {
		if NormalizeKey(variant) != "apikey" {
			t.Fatalf("%q normalised to %q", variant, NormalizeKey(variant))
		}
	}
}

func TestMatchPath(t *testing.T) {
	cases := []struct {
		path    []string
		pattern []string
		want    bool
	}{
		{[]string{"a", "b"}, []string{"a", "b"}, true},
		{[]string{"a", "b"}, []string{"a", "*"}, true},
		{[]string{"a", "b", "c"}, []string{"**", "c"}, true},
		{[]string{"a", "b"}, []string{"a"}, false},
		{[]string{}, []string{}, true},
	}

	for _, testCase := range cases {
		if got := MatchPath(testCase.path, testCase.pattern); got != testCase.want {
			t.Fatalf("MatchPath(%v, %v) = %v", testCase.path, testCase.pattern, got)
		}
	}
}
