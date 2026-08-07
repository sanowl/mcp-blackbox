package sse

import "testing"

func TestIsEventStreamMatchesParameterisedContentType(t *testing.T) {
	if !IsEventStream("text/event-stream; charset=utf-8") {
		t.Fatal("expected a match")
	}
	if IsEventStream("application/json") {
		t.Fatal("expected no match")
	}
}

func TestParseFramesReadsEventIDAndData(t *testing.T) {
	frames := ParseFrames([]byte("event: message\nid: 1\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{}}\n\n"))

	if len(frames) != 1 {
		t.Fatalf("frames = %d", len(frames))
	}
	if frames[0].Event != "message" || frames[0].ID != "1" {
		t.Fatalf("frame = %+v", frames[0])
	}
	if string(frames[0].JSON) != `{"jsonrpc":"2.0","id":1,"result":{}}` {
		t.Fatalf("json = %s", frames[0].JSON)
	}
}

func TestParseFramesJoinsMultiLineData(t *testing.T) {
	frames := ParseFrames([]byte("data: line one\ndata: line two\n\n"))

	if frames[0].Data != "line one\nline two" {
		t.Fatalf("data = %q", frames[0].Data)
	}
}

func TestParseFramesIgnoresCommentsAndPadding(t *testing.T) {
	frames := ParseFrames([]byte(": keep-alive\n\ndata: {\"a\":1}\n\n\n\n"))

	if len(frames) != 1 {
		t.Fatalf("frames = %d", len(frames))
	}
	if string(frames[0].JSON) != `{"a":1}` {
		t.Fatalf("json = %s", frames[0].JSON)
	}
}

func TestParseFramesHandlesCarriageReturns(t *testing.T) {
	frames := ParseFrames([]byte("event: message\r\ndata: {\"a\":1}\r\n\r\ndata: {\"b\":2}\r\n\r\n"))

	if len(frames) != 2 {
		t.Fatalf("frames = %d", len(frames))
	}
	if frames[0].Event != "message" || string(frames[1].JSON) != `{"b":2}` {
		t.Fatalf("frames = %+v", frames)
	}
}

func TestParseFramesKeepsNonJSONDataAsText(t *testing.T) {
	frames := ParseFrames([]byte("data: not json\n\n"))

	if frames[0].Data != "not json" {
		t.Fatalf("data = %q", frames[0].Data)
	}
	if frames[0].JSON != nil {
		t.Fatalf("json = %s", frames[0].JSON)
	}
}

func TestParseFramesReportsIncreasingOffsets(t *testing.T) {
	frames := ParseFrames([]byte("data: {\"a\":1}\n\ndata: {\"b\":2}\n\n"))

	if len(frames) != 2 {
		t.Fatalf("frames = %d", len(frames))
	}
	if frames[1].ByteOffset <= frames[0].ByteOffset {
		t.Fatalf("offsets = %d, %d", frames[0].ByteOffset, frames[1].ByteOffset)
	}
}

func TestParseFramesReadsATrailingFrameWithoutSeparator(t *testing.T) {
	frames := ParseFrames([]byte("data: {\"a\":1}"))

	if len(frames) != 1 || string(frames[0].JSON) != `{"a":1}` {
		t.Fatalf("frames = %+v", frames)
	}
}

func TestAssignFrameTimesDatesEachFrameFromItsChunk(t *testing.T) {
	frames := ParseFrames([]byte("data: {\"a\":1}\n\ndata: {\"b\":2}\n\n"))
	marks := []ChunkMark{
		{AtMs: 100, EndOffset: frames[1].ByteOffset},
		{AtMs: 250, EndOffset: 1 << 30},
	}

	timed := AssignFrameTimes(frames, marks)

	if timed[0].AtMs == nil || *timed[0].AtMs != 100 {
		t.Fatalf("first frame = %v", timed[0].AtMs)
	}
	if timed[1].AtMs == nil || *timed[1].AtMs != 250 {
		t.Fatalf("second frame = %v", timed[1].AtMs)
	}
}

func TestAssignFrameTimesLeavesFramesUntimedWithoutMarks(t *testing.T) {
	frames := AssignFrameTimes(ParseFrames([]byte("data: {\"a\":1}\n\n")), nil)

	if frames[0].AtMs != nil {
		t.Fatalf("atMs = %v", frames[0].AtMs)
	}
}

func TestValuesKeepsOnlyFramesThatCarriedJSON(t *testing.T) {
	values := Values(ParseFrames([]byte("data: {\"a\":1}\n\ndata: ping\n\n")))

	if len(values) != 1 {
		t.Fatalf("values = %v", values)
	}
}

func TestLimitReportsTruncation(t *testing.T) {
	frames := ParseFrames([]byte("data: {\"a\":1}\n\ndata: {\"b\":2}\n\ndata: {\"c\":3}\n\n"))

	limited, truncated := Limit(frames, 2)
	if len(limited) != 2 || !truncated {
		t.Fatalf("limited = %d truncated = %v", len(limited), truncated)
	}

	if _, truncated := Limit(frames, 10); truncated {
		t.Fatal("expected no truncation")
	}
}
