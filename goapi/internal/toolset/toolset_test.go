package toolset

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

func catalogue(t *testing.T, raw string) []Descriptor {
	t.Helper()

	tools, ok := Extract(parse(t, raw))
	if !ok {
		t.Fatalf("no tools in %s", raw)
	}
	return tools
}

func TestExtractReadsToolsFromAListingResult(t *testing.T) {
	tools := catalogue(t, `{"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"search","description":"finds things","inputSchema":{"type":"object"}}]}}`)

	if len(tools) != 1 || tools[0].Name != "search" {
		t.Fatalf("tools = %+v", tools)
	}
	if tools[0].Description == nil || *tools[0].Description != "finds things" {
		t.Fatalf("description = %v", tools[0].Description)
	}
}

func TestExtractIgnoresOtherResults(t *testing.T) {
	if _, ok := Extract(parse(t, `{"jsonrpc":"2.0","id":1,"result":{"content":[]}}`)); ok {
		t.Fatal("expected no tools")
	}
}

func TestHashIgnoresOrdering(t *testing.T) {
	first := catalogue(t, `{"result":{"tools":[{"name":"a"},{"name":"b"}]}}`)
	second := catalogue(t, `{"result":{"tools":[{"name":"b"},{"name":"a"}]}}`)

	if Hash(first) != Hash(second) {
		t.Fatal("hash should not depend on ordering")
	}
}

func TestHashChangesWithSchema(t *testing.T) {
	first := catalogue(t, `{"result":{"tools":[{"name":"a","inputSchema":{"type":"object"}}]}}`)
	second := catalogue(t, `{"result":{"tools":[{"name":"a","inputSchema":{"type":"string"}}]}}`)

	if Hash(first) == Hash(second) {
		t.Fatal("expected different hashes")
	}
}

func TestDiffSetsFlagsRemovedToolsAsBreaking(t *testing.T) {
	before := catalogue(t, `{"result":{"tools":[{"name":"search"},{"name":"write"}]}}`)
	after := catalogue(t, `{"result":{"tools":[{"name":"search"}]}}`)

	drifts := DiffSets(before, after)

	if len(drifts) != 1 || drifts[0].Kind != DriftToolRemoved || !drifts[0].Breaking {
		t.Fatalf("drifts = %+v", drifts)
	}
	if !Breaking(drifts) {
		t.Fatal("expected a breaking change")
	}
}

func TestDiffSetsTreatsAdditionsAsSafe(t *testing.T) {
	before := catalogue(t, `{"result":{"tools":[{"name":"search"}]}}`)
	after := catalogue(t, `{"result":{"tools":[{"name":"search"},{"name":"write"}]}}`)

	drifts := DiffSets(before, after)

	if len(drifts) != 1 || drifts[0].Kind != DriftToolAdded || drifts[0].Breaking {
		t.Fatalf("drifts = %+v", drifts)
	}
}

func TestDiffSetsDetectsNewlyRequiredParameters(t *testing.T) {
	before := catalogue(t, `{"result":{"tools":[{"name":"search","inputSchema":{"type":"object","properties":{"q":{"type":"string"}}}}]}}`)
	after := catalogue(t, `{"result":{"tools":[{"name":"search","inputSchema":{"type":"object","properties":{"q":{"type":"string"}},"required":["q"]}}]}}`)

	drifts := DiffSets(before, after)

	if len(drifts) != 1 || drifts[0].Kind != DriftSchemaChanged || !drifts[0].Breaking {
		t.Fatalf("drifts = %+v", drifts)
	}
	if drifts[0].Detail != `"q" is now required` {
		t.Fatalf("detail = %q", drifts[0].Detail)
	}
}

func TestDiffSetsDetectsRemovedAndRetypedParameters(t *testing.T) {
	before := catalogue(t, `{"result":{"tools":[{"name":"search","inputSchema":{"properties":{"q":{"type":"string"},"limit":{"type":"number"}}}}]}}`)
	after := catalogue(t, `{"result":{"tools":[{"name":"search","inputSchema":{"properties":{"q":{"type":"number"}}}}]}}`)

	drifts := DiffSets(before, after)

	if len(drifts) != 1 || !drifts[0].Breaking {
		t.Fatalf("drifts = %+v", drifts)
	}
	if drifts[0].Detail != `parameter "limit" was removed; "q" changed type from string to number` {
		t.Fatalf("detail = %q", drifts[0].Detail)
	}
}

func TestDiffSetsTreatsAdditiveSchemaChangesAsCompatible(t *testing.T) {
	before := catalogue(t, `{"result":{"tools":[{"name":"search","inputSchema":{"properties":{"q":{"type":"string"}}}}]}}`)
	after := catalogue(t, `{"result":{"tools":[{"name":"search","inputSchema":{"properties":{"q":{"type":"string"},"limit":{"type":"number"}}}}]}}`)

	drifts := DiffSets(before, after)

	if len(drifts) != 1 || drifts[0].Breaking {
		t.Fatalf("drifts = %+v", drifts)
	}
}

func TestDiffSetsReportsDescriptionChanges(t *testing.T) {
	before := catalogue(t, `{"result":{"tools":[{"name":"search","description":"old"}]}}`)
	after := catalogue(t, `{"result":{"tools":[{"name":"search","description":"new"}]}}`)

	drifts := DiffSets(before, after)

	if len(drifts) != 1 || drifts[0].Kind != DriftDescriptionChanged || drifts[0].Breaking {
		t.Fatalf("drifts = %+v", drifts)
	}
}

func TestDiffSetsIsQuietWhenNothingChanged(t *testing.T) {
	tools := catalogue(t, `{"result":{"tools":[{"name":"search","description":"d","inputSchema":{"type":"object"}}]}}`)

	if drifts := DiffSets(tools, tools); len(drifts) != 0 {
		t.Fatalf("drifts = %+v", drifts)
	}
}
