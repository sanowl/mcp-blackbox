package proxy

import (
	"net/http"
	"strings"
)

var forwardedRequestHeaders = []string{
	"authorization",
	"mcp-session-id",
	"mcp-protocol-version",
	"last-event-id",
}

var relayedResponseHeaders = []string{
	"content-type",
	"mcp-session-id",
	"www-authenticate",
	"cache-control",
	"retry-after",
}

func BuildForwardHeaders(inbound http.Header, hasBody bool) http.Header {
	headers := http.Header{}
	headers.Set("Accept", "application/json, text/event-stream")

	if hasBody {
		contentType := inbound.Get("Content-Type")
		if contentType == "" {
			contentType = "application/json"
		}
		headers.Set("Content-Type", contentType)
	}

	for _, name := range forwardedRequestHeaders {
		if value := inbound.Get(name); value != "" {
			headers.Set(name, value)
		}
	}

	return headers
}

func PickRelayedHeaders(source http.Header) http.Header {
	picked := http.Header{}
	for _, name := range relayedResponseHeaders {
		if value := source.Get(name); value != "" {
			picked.Set(name, value)
		}
	}
	return picked
}

func FlattenHeaders(source http.Header) map[string]string {
	flat := make(map[string]string, len(source))
	for name, values := range source {
		flat[strings.ToLower(name)] = strings.Join(values, ", ")
	}
	return flat
}
