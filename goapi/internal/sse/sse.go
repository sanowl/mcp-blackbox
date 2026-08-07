package sse

import (
	"bytes"
	"encoding/json"
	"strings"

	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonrpc"
)

type Frame struct {
	Event      string          `json:"event,omitempty"`
	ID         string          `json:"id,omitempty"`
	Data       string          `json:"data"`
	JSON       json.RawMessage `json:"json,omitempty"`
	ByteOffset int             `json:"byteOffset"`
	AtMs       *int            `json:"atMs"`
}

type ChunkMark struct {
	AtMs      int
	EndOffset int
}

func IsEventStream(contentType string) bool {
	return strings.Contains(strings.ToLower(contentType), "text/event-stream")
}

func ParseFrames(raw []byte) []Frame {
	frames := make([]Frame, 0, 4)

	for offset := 0; offset <= len(raw); {
		end, next := blockBounds(raw, offset)
		if frame, ok := parseBlock(raw[offset:end], offset); ok {
			frames = append(frames, frame)
		}
		if next <= offset {
			break
		}
		offset = next
	}

	return frames
}

func AssignFrameTimes(frames []Frame, marks []ChunkMark) []Frame {
	if len(marks) == 0 {
		return frames
	}

	timed := make([]Frame, len(frames))
	copy(timed, frames)

	for i := range timed {
		at := marks[len(marks)-1].AtMs
		for _, mark := range marks {
			if timed[i].ByteOffset < mark.EndOffset {
				at = mark.AtMs
				break
			}
		}
		value := at
		timed[i].AtMs = &value
	}

	return timed
}

func Values(frames []Frame) []any {
	values := make([]any, 0, len(frames))
	for _, frame := range frames {
		if len(frame.JSON) == 0 {
			continue
		}
		if value, ok := jsonrpc.Decode(frame.JSON); ok {
			values = append(values, value)
		}
	}
	return values
}

func Limit(frames []Frame, max int) ([]Frame, bool) {
	if max <= 0 || len(frames) <= max {
		return frames, false
	}
	return frames[:max], true
}

func blockBounds(raw []byte, from int) (end int, next int) {
	for i := from; i < len(raw); i++ {
		if raw[i] != '\n' {
			continue
		}
		if i+1 < len(raw) && raw[i+1] == '\n' {
			return i, i + 2
		}
		if i+2 < len(raw) && raw[i+1] == '\r' && raw[i+2] == '\n' {
			return i, i + 3
		}
	}
	return len(raw), len(raw) + 1
}

func parseBlock(block []byte, byteOffset int) (Frame, bool) {
	if len(bytes.TrimSpace(block)) == 0 {
		return Frame{}, false
	}

	frame := Frame{ByteOffset: byteOffset}
	data := make([]string, 0, 2)
	sawField := false

	for _, line := range bytes.Split(block, []byte("\n")) {
		line = bytes.TrimSuffix(line, []byte("\r"))
		if len(line) == 0 || line[0] == ':' {
			continue
		}

		field, value := splitField(string(line))
		switch field {
		case "event":
			frame.Event = value
			sawField = true
		case "id":
			frame.ID = value
			sawField = true
		case "data":
			data = append(data, value)
			sawField = true
		}
	}

	if !sawField {
		return Frame{}, false
	}

	frame.Data = strings.Join(data, "\n")
	if raw, ok := compactJSON(frame.Data); ok {
		frame.JSON = raw
	}

	return frame, true
}

func splitField(line string) (string, string) {
	colon := strings.IndexByte(line, ':')
	if colon == -1 {
		return line, ""
	}
	return line[:colon], strings.TrimPrefix(line[colon+1:], " ")
}

func compactJSON(text string) (json.RawMessage, bool) {
	trimmed := strings.TrimSpace(text)
	if trimmed == "" || !json.Valid([]byte(trimmed)) {
		return nil, false
	}

	var buf bytes.Buffer
	if err := json.Compact(&buf, []byte(trimmed)); err != nil {
		return nil, false
	}
	return json.RawMessage(buf.Bytes()), true
}
