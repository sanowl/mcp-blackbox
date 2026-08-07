package jsondiff

import (
	"bytes"
	"encoding/json"
	"testing"
)

func parse(t *testing.T, raw string) any {
	t.Helper()

	decoder := json.NewDecoder(bytes.NewReader([]byte(raw)))
	decoder.UseNumber()

	var value any
	if err := decoder.Decode(&value); err != nil {
		t.Fatalf("could not parse %s: %v", raw, err)
	}
	return value
}

func TestDiffReportsNothingForIdenticalDocuments(t *testing.T) {
	entries := Diff(parse(t, `{"a":1,"b":[1,2]}`), parse(t, `{"a":1,"b":[1,2]}`), DefaultMaxEntries)

	if len(entries) != 0 {
		t.Fatalf("entries = %+v", entries)
	}
}

func TestDiffReportsAddedRemovedAndChangedKeys(t *testing.T) {
	entries := Diff(parse(t, `{"kept":1,"gone":2,"moved":3}`), parse(t, `{"kept":1,"moved":4,"new":5}`), DefaultMaxEntries)

	byPath := map[string]Entry{}
	for _, entry := range entries {
		byPath[entry.Path] = entry
	}

	if byPath["gone"].Kind != KindRemoved {
		t.Fatalf("gone = %+v", byPath["gone"])
	}
	if byPath["new"].Kind != KindAdded {
		t.Fatalf("new = %+v", byPath["new"])
	}
	if byPath["moved"].Kind != KindChanged {
		t.Fatalf("moved = %+v", byPath["moved"])
	}
	if _, found := byPath["kept"]; found {
		t.Fatal("unchanged keys should not be reported")
	}
}

func TestDiffWalksNestedPaths(t *testing.T) {
	entries := Diff(parse(t, `{"result":{"content":[{"text":"a"}]}}`), parse(t, `{"result":{"content":[{"text":"b"}]}}`), DefaultMaxEntries)

	if len(entries) != 1 || entries[0].Path != "result.content[0].text" {
		t.Fatalf("entries = %+v", entries)
	}
}

func TestDiffReportsArrayLengthChanges(t *testing.T) {
	entries := Diff(parse(t, `[1]`), parse(t, `[1,2]`), DefaultMaxEntries)

	if len(entries) != 1 || entries[0].Kind != KindAdded || entries[0].Path != "[1]" {
		t.Fatalf("entries = %+v", entries)
	}
}

func TestDiffMarksRootChangesWithDollar(t *testing.T) {
	entries := Diff(parse(t, `"before"`), parse(t, `"after"`), DefaultMaxEntries)

	if len(entries) != 1 || entries[0].Path != "$" {
		t.Fatalf("entries = %+v", entries)
	}
}

func TestDiffIsDeterministic(t *testing.T) {
	before := parse(t, `{"z":1,"a":1,"m":1}`)
	after := parse(t, `{"z":2,"a":2,"m":2}`)

	first := Diff(before, after, DefaultMaxEntries)
	for i := 0; i < 20; i++ {
		next := Diff(before, after, DefaultMaxEntries)
		for index := range first {
			if first[index].Path != next[index].Path {
				t.Fatalf("ordering changed: %v vs %v", first, next)
			}
		}
	}
}

func TestDiffStopsAtTheEntryCap(t *testing.T) {
	before := parse(t, `{"a":1,"b":1,"c":1,"d":1}`)
	after := parse(t, `{"a":2,"b":2,"c":2,"d":2}`)

	entries := Diff(before, after, 2)
	if len(entries) != 2 {
		t.Fatalf("entries = %d", len(entries))
	}

	if summary := Summarize(entries, 2); !summary.Truncated {
		t.Fatalf("summary = %+v", summary)
	}
}

func TestCompareSummarisesCounts(t *testing.T) {
	result := Compare(parse(t, `{"gone":1,"moved":1}`), parse(t, `{"moved":2,"new":1}`), DefaultMaxEntries)

	if result.Summary.Added != 1 || result.Summary.Removed != 1 || result.Summary.Changed != 1 {
		t.Fatalf("summary = %+v", result.Summary)
	}
	if result.Summary.Identical {
		t.Fatal("expected a difference")
	}
}
