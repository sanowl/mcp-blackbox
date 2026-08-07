package fingerprint

import (
	"strings"
	"testing"
)

func intPtr(value int) *int {
	return &value
}

func TestNormalizeReplacesVolatileDetail(t *testing.T) {
	cases := map[string]string{
		"request 0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0 failed": "request <uuid> failed",
		"could not reach https://api.example.com/v1/x":        "could not reach <url>",
		"user ada@example.com is unknown":                     "user <email> is unknown",
		"timed out after 4500ms":                              "timed out after <n>ms",
		"failed at 2026-02-01T09:15:00Z":                      "failed at <timestamp>",
	}

	for input, want := range cases {
		if got := Normalize(input); got != want {
			t.Fatalf("Normalize(%q) = %q, want %q", input, got, want)
		}
	}
}

func TestNormalizeCollapsesWhitespace(t *testing.T) {
	if got := Normalize("  too    many\n spaces  "); got != "too many spaces" {
		t.Fatalf("got %q", got)
	}
}

func TestNormalizeCapsLength(t *testing.T) {
	if got := Normalize(strings.Repeat("x", 500)); len([]rune(got)) != maxNormalizedRunes {
		t.Fatalf("length = %d", len([]rune(got)))
	}
}

func TestOfGroupsMessagesThatDifferOnlyInDetail(t *testing.T) {
	first := Of(Input{RPCMethod: "tools/call", ToolName: "search", ErrorDetail: "timed out after 4500ms"})
	second := Of(Input{RPCMethod: "tools/call", ToolName: "search", ErrorDetail: "timed out after 9100ms"})

	if first.Hash != second.Hash {
		t.Fatalf("hashes differ: %s vs %s", first.Hash, second.Hash)
	}
}

func TestOfSeparatesDifferentTools(t *testing.T) {
	first := Of(Input{RPCMethod: "tools/call", ToolName: "search", ErrorDetail: "boom"})
	second := Of(Input{RPCMethod: "tools/call", ToolName: "write", ErrorDetail: "boom"})

	if first.Hash == second.Hash {
		t.Fatal("expected different hashes")
	}
}

func TestOfProducesAShortStableHash(t *testing.T) {
	signature := Of(Input{RPCMethod: "tools/list", ErrorDetail: "HTTP 500"})

	if len(signature.Hash) != hashRunes {
		t.Fatalf("hash = %q", signature.Hash)
	}
	if signature.Hash != Of(Input{RPCMethod: "tools/list", ErrorDetail: "HTTP 500"}).Hash {
		t.Fatal("hash is not stable")
	}
}

func TestTitlePrefersToolThenMethodThenStatus(t *testing.T) {
	withTool := Of(Input{RPCMethod: "tools/call", ToolName: "search", ErrorCode: intPtr(-32602), ErrorDetail: "bad params"})
	if withTool.Title != "search (-32602): bad params" {
		t.Fatalf("title = %q", withTool.Title)
	}

	withMethod := Of(Input{RPCMethod: "tools/list", ErrorDetail: "boom"})
	if withMethod.Title != "tools/list: boom" {
		t.Fatalf("title = %q", withMethod.Title)
	}

	withStatus := Of(Input{HTTPStatus: intPtr(503)})
	if withStatus.Title != "HTTP 503: failed" {
		t.Fatalf("title = %q", withStatus.Title)
	}

	bare := Of(Input{})
	if bare.Title != "request: failed" {
		t.Fatalf("title = %q", bare.Title)
	}
}
