package proxy

import (
	"net/http"
	"testing"
)

func TestBuildForwardHeadersAlwaysOffersBothContentTypes(t *testing.T) {
	inbound := http.Header{}
	inbound.Set("Accept", "application/json")

	headers := BuildForwardHeaders(inbound, true)

	if headers.Get("Accept") != "application/json, text/event-stream" {
		t.Fatalf("accept = %q", headers.Get("Accept"))
	}
}

func TestBuildForwardHeadersCarriesTheHeadersMCPDependsOn(t *testing.T) {
	inbound := http.Header{}
	inbound.Set("Authorization", "Bearer token")
	inbound.Set("Mcp-Session-Id", "session-1")
	inbound.Set("Mcp-Protocol-Version", "2025-06-18")
	inbound.Set("Last-Event-Id", "42")

	headers := BuildForwardHeaders(inbound, true)

	for name, want := range map[string]string{
		"Authorization":        "Bearer token",
		"Mcp-Session-Id":       "session-1",
		"Mcp-Protocol-Version": "2025-06-18",
		"Last-Event-Id":        "42",
	} {
		if got := headers.Get(name); got != want {
			t.Fatalf("%s = %q, want %q", name, got, want)
		}
	}
}

func TestBuildForwardHeadersDropsEverythingElse(t *testing.T) {
	inbound := http.Header{}
	inbound.Set("Cookie", "session=abc")
	inbound.Set("X-Forwarded-For", "10.0.0.1")
	inbound.Set("Host", "evil.example.com")

	headers := BuildForwardHeaders(inbound, true)

	for _, name := range []string{"Cookie", "X-Forwarded-For", "Host"} {
		if headers.Get(name) != "" {
			t.Fatalf("%s was forwarded: %q", name, headers.Get(name))
		}
	}
}

func TestBuildForwardHeadersOnlySetsContentTypeWhenThereIsABody(t *testing.T) {
	withBody := BuildForwardHeaders(http.Header{}, true)
	if withBody.Get("Content-Type") != "application/json" {
		t.Fatalf("content-type = %q", withBody.Get("Content-Type"))
	}

	withoutBody := BuildForwardHeaders(http.Header{}, false)
	if withoutBody.Get("Content-Type") != "" {
		t.Fatalf("content-type = %q", withoutBody.Get("Content-Type"))
	}
}

func TestBuildForwardHeadersKeepsTheCallersContentType(t *testing.T) {
	inbound := http.Header{}
	inbound.Set("Content-Type", "application/json; charset=utf-8")

	if got := BuildForwardHeaders(inbound, true).Get("Content-Type"); got != "application/json; charset=utf-8" {
		t.Fatalf("content-type = %q", got)
	}
}

func TestPickRelayedHeadersKeepsWhatTheClientNeeds(t *testing.T) {
	source := http.Header{}
	source.Set("Content-Type", "text/event-stream")
	source.Set("Mcp-Session-Id", "session-1")
	source.Set("WWW-Authenticate", "Bearer realm=x")
	source.Set("Cache-Control", "no-store")
	source.Set("Retry-After", "30")
	source.Set("Set-Cookie", "a=b")
	source.Set("Server", "nginx")

	picked := PickRelayedHeaders(source)

	for _, name := range []string{"Content-Type", "Mcp-Session-Id", "WWW-Authenticate", "Cache-Control", "Retry-After"} {
		if picked.Get(name) == "" {
			t.Fatalf("%s was not relayed", name)
		}
	}
	for _, name := range []string{"Set-Cookie", "Server"} {
		if picked.Get(name) != "" {
			t.Fatalf("%s should not be relayed", name)
		}
	}
}

func TestPickRelayedHeadersIsEmptyWhenTheSourceIs(t *testing.T) {
	if picked := PickRelayedHeaders(http.Header{}); len(picked) != 0 {
		t.Fatalf("picked = %v", picked)
	}
}

func TestFlattenHeadersLowercasesAndJoins(t *testing.T) {
	source := http.Header{}
	source.Set("Content-Type", "application/json")
	source.Add("X-Multi", "one")
	source.Add("X-Multi", "two")

	flat := FlattenHeaders(source)

	if flat["content-type"] != "application/json" {
		t.Fatalf("content-type = %q", flat["content-type"])
	}
	if flat["x-multi"] != "one, two" {
		t.Fatalf("x-multi = %q", flat["x-multi"])
	}
}
