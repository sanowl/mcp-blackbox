package sse

import (
	"encoding/json"
	"testing"
)

func FuzzParseFrames(f *testing.F) {
	seeds := []string{
		"",
		"\n\n",
		"data: {\"a\":1}\n\n",
		"event: message\nid: 1\ndata: {\"jsonrpc\":\"2.0\"}\n\n",
		": comment\n\ndata: x\n\n",
		"data: line one\ndata: line two\n\n",
		"data:no-space\n\n",
		"data\n\n",
		"\r\n\r\n",
		"event: message\r\ndata: {\"a\":1}\r\n\r\n",
		"data: {\"a\":1}",
		"id: 1\n\n",
		"data: \x00\x01\x02\n\n",
	}

	for _, seed := range seeds {
		f.Add(seed)
	}

	f.Fuzz(func(t *testing.T, raw string) {
		frames := ParseFrames([]byte(raw))

		previousOffset := -1
		for _, frame := range frames {
			if frame.ByteOffset <= previousOffset {
				t.Fatalf("offsets are not increasing: %d after %d", frame.ByteOffset, previousOffset)
			}
			if frame.ByteOffset > len(raw) {
				t.Fatalf("offset %d is past the end of a %d byte body", frame.ByteOffset, len(raw))
			}
			previousOffset = frame.ByteOffset

			if len(frame.JSON) > 0 && !json.Valid(frame.JSON) {
				t.Fatalf("frame carried invalid JSON: %q", frame.JSON)
			}
		}

		limited, truncated := Limit(frames, 2)
		if len(limited) > 2 {
			t.Fatalf("limit was not honoured: %d", len(limited))
		}
		if truncated != (len(frames) > 2) {
			t.Fatalf("truncated = %v for %d frames", truncated, len(frames))
		}

		for _, value := range Values(frames) {
			if value == nil {
				t.Fatal("a nil value was reported as decoded")
			}
		}
	})
}

func FuzzAssignFrameTimes(f *testing.F) {
	f.Add("data: {\"a\":1}\n\ndata: {\"b\":2}\n\n", 5, 90)

	f.Fuzz(func(t *testing.T, raw string, firstMark, secondMark int) {
		frames := ParseFrames([]byte(raw))
		marks := []ChunkMark{
			{AtMs: firstMark, EndOffset: len(raw) / 2},
			{AtMs: secondMark, EndOffset: len(raw)},
		}

		timed := AssignFrameTimes(frames, marks)

		if len(timed) != len(frames) {
			t.Fatalf("timing changed the frame count: %d != %d", len(timed), len(frames))
		}
		for _, frame := range timed {
			if frame.AtMs == nil {
				t.Fatal("every frame should be timed when marks exist")
			}
		}
	})
}
