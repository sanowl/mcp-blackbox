package jsondiff

import (
	"reflect"
	"sort"
	"strconv"
)

const DefaultMaxEntries = 200

type Kind string

const (
	KindAdded   Kind = "added"
	KindRemoved Kind = "removed"
	KindChanged Kind = "changed"
)

type Entry struct {
	Path   string `json:"path"`
	Kind   Kind   `json:"kind"`
	Before any    `json:"before"`
	After  any    `json:"after"`
}

type Summary struct {
	Added     int  `json:"added"`
	Removed   int  `json:"removed"`
	Changed   int  `json:"changed"`
	Identical bool `json:"identical"`
	Truncated bool `json:"truncated"`
}

type Result struct {
	Entries []Entry `json:"entries"`
	Summary Summary `json:"summary"`
}

func Compare(before, after any, maxEntries int) Result {
	if maxEntries <= 0 {
		maxEntries = DefaultMaxEntries
	}
	entries := Diff(before, after, maxEntries)
	return Result{Entries: entries, Summary: Summarize(entries, maxEntries)}
}

func Diff(before, after any, maxEntries int) []Entry {
	if maxEntries <= 0 {
		maxEntries = DefaultMaxEntries
	}

	walker := &walker{max: maxEntries, entries: make([]Entry, 0, 8)}
	walker.walk(before, after, "")
	return walker.entries
}

func Summarize(entries []Entry, maxEntries int) Summary {
	if maxEntries <= 0 {
		maxEntries = DefaultMaxEntries
	}

	summary := Summary{Identical: len(entries) == 0, Truncated: len(entries) >= maxEntries}
	for _, entry := range entries {
		switch entry.Kind {
		case KindAdded:
			summary.Added++
		case KindRemoved:
			summary.Removed++
		case KindChanged:
			summary.Changed++
		}
	}
	return summary
}

func Equal(a, b any) bool {
	return reflect.DeepEqual(a, b)
}

type walker struct {
	max     int
	entries []Entry
}

func (w *walker) full() bool {
	return len(w.entries) >= w.max
}

func (w *walker) push(entry Entry) {
	if !w.full() {
		w.entries = append(w.entries, entry)
	}
}

func (w *walker) walk(before, after any, path string) {
	if w.full() || Equal(before, after) {
		return
	}

	beforeObject, beforeIsObject := before.(map[string]any)
	afterObject, afterIsObject := after.(map[string]any)
	if beforeIsObject && afterIsObject {
		w.walkObjects(beforeObject, afterObject, path)
		return
	}

	beforeArray, beforeIsArray := before.([]any)
	afterArray, afterIsArray := after.([]any)
	if beforeIsArray && afterIsArray {
		w.walkArrays(beforeArray, afterArray, path)
		return
	}

	w.push(Entry{Path: rootPath(path), Kind: KindChanged, Before: before, After: after})
}

func (w *walker) walkObjects(before, after map[string]any, path string) {
	for _, key := range mergedKeys(before, after) {
		if w.full() {
			return
		}

		childPath := key
		if path != "" {
			childPath = path + "." + key
		}

		beforeValue, inBefore := before[key]
		afterValue, inAfter := after[key]

		switch {
		case !inBefore:
			w.push(Entry{Path: childPath, Kind: KindAdded, After: afterValue})
		case !inAfter:
			w.push(Entry{Path: childPath, Kind: KindRemoved, Before: beforeValue})
		default:
			w.walk(beforeValue, afterValue, childPath)
		}
	}
}

func (w *walker) walkArrays(before, after []any, path string) {
	longest := len(before)
	if len(after) > longest {
		longest = len(after)
	}

	for i := 0; i < longest; i++ {
		if w.full() {
			return
		}

		childPath := path + "[" + strconv.Itoa(i) + "]"
		switch {
		case i >= len(before):
			w.push(Entry{Path: childPath, Kind: KindAdded, After: after[i]})
		case i >= len(after):
			w.push(Entry{Path: childPath, Kind: KindRemoved, Before: before[i]})
		default:
			w.walk(before[i], after[i], childPath)
		}
	}
}

func mergedKeys(before, after map[string]any) []string {
	seen := make(map[string]struct{}, len(before)+len(after))
	keys := make([]string, 0, len(before)+len(after))

	for _, source := range []map[string]any{before, after} {
		for key := range source {
			if _, found := seen[key]; found {
				continue
			}
			seen[key] = struct{}{}
			keys = append(keys, key)
		}
	}

	sort.Strings(keys)
	return keys
}

func rootPath(path string) string {
	if path == "" {
		return "$"
	}
	return path
}
