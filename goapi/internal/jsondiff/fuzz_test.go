package jsondiff

import (
	"bytes"
	"encoding/json"
	"testing"
)

func decodeFuzz(raw string) (any, bool) {
	decoder := json.NewDecoder(bytes.NewReader([]byte(raw)))
	decoder.UseNumber()

	var value any
	if err := decoder.Decode(&value); err != nil {
		return nil, false
	}
	return value, true
}

func FuzzDiff(f *testing.F) {
	pairs := [][2]string{
		{`{"a":1}`, `{"a":2}`},
		{`{"a":1}`, `{}`},
		{`[]`, `[1,2,3]`},
		{`null`, `{"a":1}`},
		{`{"a":{"b":{"c":1}}}`, `{"a":{"b":{"c":2}}}`},
		{`[{"a":1}]`, `[{"a":1},{"b":2}]`},
		{`"same"`, `"same"`},
		{`1.0`, `1`},
		{`{"a":[1,[2,[3]]]}`, `{"a":[1,[2,[4]]]}`},
	}

	for _, pair := range pairs {
		f.Add(pair[0], pair[1])
	}

	f.Fuzz(func(t *testing.T, beforeRaw, afterRaw string) {
		before, okBefore := decodeFuzz(beforeRaw)
		after, okAfter := decodeFuzz(afterRaw)
		if !okBefore || !okAfter {
			return
		}

		entries := Diff(before, after, 50)

		if len(entries) > 50 {
			t.Fatalf("the entry cap was exceeded: %d", len(entries))
		}

		for _, entry := range entries {
			if entry.Path == "" {
				t.Fatalf("an entry had an empty path: %+v", entry)
			}
			switch entry.Kind {
			case KindAdded, KindRemoved, KindChanged:
			default:
				t.Fatalf("unknown kind %q", entry.Kind)
			}
		}

		if Equal(before, after) && len(entries) != 0 {
			t.Fatalf("equal documents produced %d entries", len(entries))
		}
		if !Equal(before, after) && len(entries) == 0 {
			t.Fatalf("different documents produced no entries: %s vs %s", beforeRaw, afterRaw)
		}

		summary := Summarize(entries, 50)
		if summary.Added+summary.Removed+summary.Changed != len(entries) {
			t.Fatalf("summary does not add up: %+v for %d entries", summary, len(entries))
		}
		if summary.Identical != (len(entries) == 0) {
			t.Fatalf("identical = %v for %d entries", summary.Identical, len(entries))
		}
	})
}

func FuzzDiffIsSymmetricInCount(f *testing.F) {
	f.Add(`{"a":1,"b":2}`, `{"b":3,"c":4}`)

	f.Fuzz(func(t *testing.T, beforeRaw, afterRaw string) {
		before, okBefore := decodeFuzz(beforeRaw)
		after, okAfter := decodeFuzz(afterRaw)
		if !okBefore || !okAfter {
			return
		}

		forward := Summarize(Diff(before, after, 200), 200)
		backward := Summarize(Diff(after, before, 200), 200)

		if forward.Added != backward.Removed || forward.Removed != backward.Added {
			t.Fatalf("additions and removals did not mirror: %+v vs %+v", forward, backward)
		}
		if forward.Changed != backward.Changed {
			t.Fatalf("changes did not mirror: %d vs %d", forward.Changed, backward.Changed)
		}
	})
}
