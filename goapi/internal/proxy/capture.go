package proxy

import (
	"bytes"
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonrpc"
	"github.com/sanowl/mcp-blackbox/goapi/internal/sse"
)

const searchTextLimit = 8192

type capture struct {
	buffer    bytes.Buffer
	limit     int
	total     int
	truncated bool
}

func newCapture(limit int) *capture {
	return &capture{limit: limit}
}

func (c *capture) Write(chunk []byte) {
	c.total += len(chunk)

	remaining := c.limit - c.buffer.Len()
	if remaining <= 0 {
		c.truncated = c.total > c.limit
		return
	}

	if len(chunk) > remaining {
		c.buffer.Write(chunk[:remaining])
		c.truncated = true
		return
	}

	c.buffer.Write(chunk)
}

func (c *capture) Bytes() []byte {
	return c.buffer.Bytes()
}

type payload struct {
	Value     any
	Raw       json.RawMessage
	Frames    []sse.Frame
	IsStream  bool
	Truncated bool
}

func decodePayload(raw []byte) (any, json.RawMessage) {
	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return nil, nil
	}

	if value, ok := jsonrpc.Decode(trimmed); ok {
		var compacted bytes.Buffer
		if err := json.Compact(&compacted, trimmed); err == nil {
			return value, json.RawMessage(compacted.Bytes())
		}
		return value, json.RawMessage(trimmed)
	}

	encoded, err := json.Marshal(string(raw))
	if err != nil {
		return nil, nil
	}
	return nil, json.RawMessage(encoded)
}

func decodeResponsePayload(raw []byte, contentType string, marks []sse.ChunkMark, maxFrames int) payload {
	if !sse.IsEventStream(contentType) {
		value, encoded := decodePayload(raw)
		return payload{Value: value, Raw: encoded}
	}

	frames := sse.AssignFrameTimes(sse.ParseFrames(raw), marks)
	frames, truncated := sse.Limit(frames, maxFrames)
	values := sse.Values(frames)

	result := payload{Frames: frames, IsStream: true, Truncated: truncated}

	encoded := make([]json.RawMessage, 0, len(frames))
	for _, frame := range frames {
		if len(frame.JSON) > 0 {
			encoded = append(encoded, frame.JSON)
		}
	}

	switch len(encoded) {
	case 0:
		_, result.Raw = decodePayload(raw)
	case 1:
		result.Value = values[0]
		result.Raw = encoded[0]
	default:
		result.Value = values
		result.Raw, _ = json.Marshal(encoded)
	}

	return result
}

func buildSearchText(parts ...string) string {
	var builder strings.Builder

	for _, part := range parts {
		trimmed := strings.TrimSpace(part)
		if trimmed == "" {
			continue
		}
		if builder.Len() > 0 {
			builder.WriteByte('\n')
		}

		remaining := searchTextLimit - builder.Len()
		if remaining <= 0 {
			break
		}

		builder.WriteString(truncateBytes(trimmed, remaining))
	}

	return builder.String()
}

func truncateBytes(value string, limit int) string {
	if len(value) <= limit {
		return value
	}

	cut := limit
	for cut > 0 && !utf8.RuneStart(value[cut]) {
		cut--
	}

	truncated := value[:cut]
	if !utf8.ValidString(truncated) {
		return strings.ToValidUTF8(truncated, "")
	}
	return truncated
}
