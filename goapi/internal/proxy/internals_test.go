package proxy

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/url"
	"testing"
)

func TestUpstreamURLJoinsSubPathsAndQueries(t *testing.T) {
	cases := []struct {
		base     string
		subPath  string
		rawQuery string
		want     string
	}{
		{"https://example.com/mcp", "", "", "https://example.com/mcp"},
		{"https://example.com/mcp", "messages", "", "https://example.com/mcp/messages"},
		{"https://example.com/mcp/", "messages", "", "https://example.com/mcp/messages"},
		{"https://example.com/mcp", "a/b", "", "https://example.com/mcp/a/b"},
		{"https://example.com/mcp", "", "x=1", "https://example.com/mcp?x=1"},
		{"https://example.com/mcp?fixed=1", "", "x=1", "https://example.com/mcp?fixed=1&x=1"},
		{"https://example.com/mcp?fixed=1", "messages", "x=1", "https://example.com/mcp/messages?fixed=1&x=1"},
	}

	for _, testCase := range cases {
		got, err := upstreamURL(testCase.base, testCase.subPath, testCase.rawQuery)
		if err != nil {
			t.Fatalf("unexpected error for %q: %v", testCase.base, err)
		}
		if got != testCase.want {
			t.Fatalf("upstreamURL(%q, %q, %q) = %q, want %q", testCase.base, testCase.subPath, testCase.rawQuery, got, testCase.want)
		}
	}
}

func TestUpstreamURLRejectsGarbage(t *testing.T) {
	if _, err := upstreamURL("://nope", "", ""); err == nil {
		t.Fatal("expected an error")
	}
}

func TestDescribeRequestErrorNamesTheCauses(t *testing.T) {
	blocked := describeRequestError(context.Background(), &url.Error{Op: "Get", Err: ErrBlockedAddress})
	if blocked != "Target resolves to a blocked private address" {
		t.Fatalf("blocked = %q", blocked)
	}

	timedOut := describeRequestError(context.Background(), &url.Error{Op: "Get", Err: timeoutError{}})
	if timedOut != "Timed out" {
		t.Fatalf("timedOut = %q", timedOut)
	}

	refused := describeRequestError(context.Background(), &url.Error{Op: "Get", Err: errors.New("connection refused")})
	if refused != "Proxy request failed: connection refused" {
		t.Fatalf("refused = %q", refused)
	}

	bare := describeRequestError(context.Background(), errors.New("something odd"))
	if bare != "Proxy request failed: something odd" {
		t.Fatalf("bare = %q", bare)
	}
}

func TestDescribeRequestErrorExplainsCancellation(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()

	got := describeRequestError(ctx, &url.Error{Op: "Get", Err: context.Canceled})
	if got != "Request cancelled before the target responded" {
		t.Fatalf("got %q", got)
	}
}

func TestSanitizeJSONStripsInvalidUTF8(t *testing.T) {
	raw := json.RawMessage([]byte{'{', '"', 'a', '"', ':', '"', 0xff, 0xfe, '"', '}'})

	cleaned := sanitizeJSON(raw)

	for _, b := range cleaned {
		if b >= 0x80 {
			t.Fatalf("invalid byte survived: %q", cleaned)
		}
	}
}

func TestSanitizeJSONLeavesValidPayloadsAlone(t *testing.T) {
	raw := json.RawMessage(`{"a":"héllo"}`)

	if string(sanitizeJSON(raw)) != string(raw) {
		t.Fatalf("payload was altered: %s", sanitizeJSON(raw))
	}
}

func TestSanitizeJSONHandlesEmptyInput(t *testing.T) {
	if sanitizeJSON(nil) != nil {
		t.Fatal("nil should stay nil")
	}
}

func TestEncodeHeadersOmitsEmptyMaps(t *testing.T) {
	if encodeHeaders(nil) != nil {
		t.Fatal("nil map should encode to nil")
	}
	if encodeHeaders(map[string]string{}) != nil {
		t.Fatal("empty map should encode to nil")
	}

	encoded := encodeHeaders(map[string]string{"content-type": "application/json"})
	if string(encoded) != `{"content-type":"application/json"}` {
		t.Fatalf("encoded = %s", encoded)
	}
}

func TestOptionalTreatsBlanksAsAbsent(t *testing.T) {
	for _, blank := range []string{"", " ", "\t\n"} {
		if optional(blank) != nil {
			t.Fatalf("%q should be absent", blank)
		}
	}

	if value := optional("present"); value == nil || *value != "present" {
		t.Fatalf("value = %v", value)
	}
}

func TestFirstNonEmptyAndFirstOf(t *testing.T) {
	if got := firstNonEmpty("", "", "third"); got != "third" {
		t.Fatalf("got %q", got)
	}
	if got := firstNonEmpty("", ""); got != "" {
		t.Fatalf("got %q", got)
	}
	if got := firstOf([]string{"a", "b"}); got != "a" {
		t.Fatalf("got %q", got)
	}
	if got := firstOf(nil); got != "" {
		t.Fatalf("got %q", got)
	}
}

func TestRequestReaderIsNilForEmptyBodies(t *testing.T) {
	if requestReader(nil) != nil {
		t.Fatal("nil body should give a nil reader")
	}
	if requestReader([]byte{}) != nil {
		t.Fatal("empty body should give a nil reader")
	}
	if requestReader([]byte("{}")) == nil {
		t.Fatal("a real body should give a reader")
	}
}

type timeoutError struct{}

func (timeoutError) Error() string { return "i/o timeout" }

func (timeoutError) Timeout() bool { return true }

func (timeoutError) Temporary() bool { return true }

var _ net.Error = timeoutError{}
