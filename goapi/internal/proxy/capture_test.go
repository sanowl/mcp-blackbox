package proxy

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/sanowl/mcp-blackbox/goapi/internal/sse"
)

func TestCaptureStopsAtItsLimitButKeepsCounting(t *testing.T) {
	captured := newCapture(10)

	captured.Write([]byte("0123456789"))
	if captured.truncated {
		t.Fatal("an exact fit should not be truncated")
	}

	captured.Write([]byte("overflow"))
	if !captured.truncated {
		t.Fatal("expected truncation")
	}
	if len(captured.Bytes()) != 10 {
		t.Fatalf("captured %d bytes", len(captured.Bytes()))
	}
	if captured.total != 18 {
		t.Fatalf("total = %d", captured.total)
	}
}

func TestCaptureTruncatesMidChunk(t *testing.T) {
	captured := newCapture(4)
	captured.Write([]byte("abcdefgh"))

	if string(captured.Bytes()) != "abcd" || !captured.truncated {
		t.Fatalf("captured = %q truncated = %v", captured.Bytes(), captured.truncated)
	}
}

func TestCaptureHandlesNoWrites(t *testing.T) {
	captured := newCapture(10)

	if len(captured.Bytes()) != 0 || captured.truncated {
		t.Fatalf("captured = %q truncated = %v", captured.Bytes(), captured.truncated)
	}
}

func TestDecodePayloadCompactsValidJSON(t *testing.T) {
	value, raw := decodePayload([]byte("{\n  \"a\" : 1\n}"))

	if value == nil {
		t.Fatal("expected a decoded value")
	}
	if string(raw) != `{"a":1}` {
		t.Fatalf("raw = %s", raw)
	}
}

func TestDecodePayloadStoresNonJSONAsAString(t *testing.T) {
	value, raw := decodePayload([]byte("not json at all"))

	if value != nil {
		t.Fatalf("value = %v", value)
	}
	if string(raw) != `"not json at all"` {
		t.Fatalf("raw = %s", raw)
	}
}

func TestDecodePayloadTreatsBlankBodiesAsAbsent(t *testing.T) {
	for _, body := range []string{"", "   ", "\n\t"} {
		value, raw := decodePayload([]byte(body))
		if value != nil || raw != nil {
			t.Fatalf("body %q gave value = %v raw = %s", body, value, raw)
		}
	}
}

func TestDecodePayloadKeepsLargeIntegersExact(t *testing.T) {
	_, raw := decodePayload([]byte(`{"id":9007199254740993}`))

	if !strings.Contains(string(raw), "9007199254740993") {
		t.Fatalf("raw = %s", raw)
	}
}

func TestDecodeResponsePayloadUnwrapsASingleSSEMessage(t *testing.T) {
	body := []byte("event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n")

	payload := decodeResponsePayload(body, "text/event-stream", nil, 100)

	if !payload.IsStream {
		t.Fatal("expected isStream")
	}
	if len(payload.Frames) != 1 {
		t.Fatalf("frames = %d", len(payload.Frames))
	}
	if string(payload.Raw) != `{"jsonrpc":"2.0","id":1,"result":{}}` {
		t.Fatalf("raw = %s", payload.Raw)
	}
	if payload.Value == nil {
		t.Fatal("expected a decoded value for the rpc facts")
	}
}

func TestDecodeResponsePayloadKeepsSeveralSSEMessagesAsAnArray(t *testing.T) {
	body := []byte("data: {\"a\":1}\n\ndata: {\"b\":2}\n\n")

	payload := decodeResponsePayload(body, "text/event-stream", nil, 100)

	var messages []json.RawMessage
	if err := json.Unmarshal(payload.Raw, &messages); err != nil {
		t.Fatalf("raw = %s", payload.Raw)
	}
	if len(messages) != 2 {
		t.Fatalf("messages = %d", len(messages))
	}
}

func TestDecodeResponsePayloadFallsBackWhenNoFrameCarriedJSON(t *testing.T) {
	body := []byte("data: ping\n\n")

	payload := decodeResponsePayload(body, "text/event-stream", nil, 100)

	if payload.Raw == nil {
		t.Fatal("expected the raw text to be kept")
	}
	if !strings.Contains(string(payload.Raw), "ping") {
		t.Fatalf("raw = %s", payload.Raw)
	}
}

func TestDecodeResponsePayloadHonoursTheFrameCap(t *testing.T) {
	body := []byte("data: {\"a\":1}\n\ndata: {\"b\":2}\n\ndata: {\"c\":3}\n\n")

	payload := decodeResponsePayload(body, "text/event-stream", nil, 2)

	if len(payload.Frames) != 2 || !payload.Truncated {
		t.Fatalf("frames = %d truncated = %v", len(payload.Frames), payload.Truncated)
	}
}

func TestDecodeResponsePayloadTimesFramesFromChunkMarks(t *testing.T) {
	body := []byte("data: {\"a\":1}\n\ndata: {\"b\":2}\n\n")

	frames := sse.ParseFrames(body)
	marks := []sse.ChunkMark{
		{AtMs: 5, EndOffset: frames[1].ByteOffset},
		{AtMs: 90, EndOffset: len(body)},
	}

	payload := decodeResponsePayload(body, "text/event-stream", marks, 100)

	if payload.Frames[0].AtMs == nil || *payload.Frames[0].AtMs != 5 {
		t.Fatalf("first frame = %v", payload.Frames[0].AtMs)
	}
	if payload.Frames[1].AtMs == nil || *payload.Frames[1].AtMs != 90 {
		t.Fatalf("second frame = %d", *payload.Frames[1].AtMs)
	}
}

func TestDecodeResponsePayloadPreservesKeyOrderInStreamedMessages(t *testing.T) {
	body := []byte("data: {\"zebra\":1,\"apple\":2}\n\n")

	payload := decodeResponsePayload(body, "text/event-stream", nil, 100)

	if string(payload.Raw) != `{"zebra":1,"apple":2}` {
		t.Fatalf("raw = %s", payload.Raw)
	}
}

func TestDecodeResponsePayloadTreatsNonStreamsAsPlainJSON(t *testing.T) {
	payload := decodeResponsePayload([]byte(`{"a":1}`), "application/json", nil, 100)

	if payload.IsStream || len(payload.Frames) != 0 {
		t.Fatalf("payload = %+v", payload)
	}
	if string(payload.Raw) != `{"a":1}` {
		t.Fatalf("raw = %s", payload.Raw)
	}
}

func TestBuildSearchTextSkipsBlanksAndJoinsWithNewlines(t *testing.T) {
	got := buildSearchText("tools/call", "", "   ", "search_docs")

	if got != "tools/call\nsearch_docs" {
		t.Fatalf("got %q", got)
	}
}

func TestBuildSearchTextStaysWithinItsLimit(t *testing.T) {
	got := buildSearchText(strings.Repeat("a", 5000), strings.Repeat("b", 5000), strings.Repeat("c", 5000))

	if len(got) > searchTextLimit+1 {
		t.Fatalf("length = %d", len(got))
	}
}

func TestBuildSearchTextIsEmptyWhenNothingIsUseful(t *testing.T) {
	if got := buildSearchText("", "  ", "\n"); got != "" {
		t.Fatalf("got %q", got)
	}
}

func TestTruncateBytesNeverSplitsARune(t *testing.T) {
	value := strings.Repeat("é", 10)

	for limit := 0; limit <= len(value); limit++ {
		got := truncateBytes(value, limit)
		if len(got) > limit {
			t.Fatalf("limit %d produced %d bytes", limit, len(got))
		}
		if !isValidUTF8(got) {
			t.Fatalf("limit %d produced invalid utf-8: %q", limit, got)
		}
	}
}

func isValidUTF8(value string) bool {
	for _, r := range value {
		if r == '�' {
			return false
		}
	}
	return true
}
