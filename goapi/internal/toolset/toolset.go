package toolset

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"sort"

	"github.com/sanowl/mcp-blackbox/goapi/internal/jsondiff"
	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonrpc"
)

const hashRunes = 16

type Descriptor struct {
	Name        string  `json:"name"`
	Description *string `json:"description"`
	InputSchema any     `json:"inputSchema"`
	Raw         any     `json:"-"`
}

type DriftKind string

const (
	DriftToolAdded          DriftKind = "tool_added"
	DriftToolRemoved        DriftKind = "tool_removed"
	DriftDescriptionChanged DriftKind = "description_changed"
	DriftSchemaChanged      DriftKind = "schema_changed"
)

type Drift struct {
	Kind     DriftKind `json:"kind"`
	ToolName string    `json:"toolName"`
	Breaking bool      `json:"breaking"`
	Detail   string    `json:"detail"`
	Before   any       `json:"before"`
	After    any       `json:"after"`
}

func Extract(value any) ([]Descriptor, bool) {
	for _, message := range jsonrpc.Messages(value) {
		result, ok := message.Record("result")
		if !ok {
			continue
		}

		raw, ok := result["tools"].([]any)
		if !ok {
			continue
		}

		descriptors := make([]Descriptor, 0, len(raw))
		for _, item := range raw {
			record, ok := item.(map[string]any)
			if !ok {
				continue
			}
			descriptors = append(descriptors, describe(jsonrpc.Message(record)))
		}
		return descriptors, true
	}

	return nil, false
}

func Hash(tools []Descriptor) string {
	canonical := make([]Descriptor, len(tools))
	copy(canonical, tools)
	sort.Slice(canonical, func(i, j int) bool { return canonical[i].Name < canonical[j].Name })

	encoded, err := json.Marshal(canonical)
	if err != nil {
		return ""
	}

	sum := sha256.Sum256(encoded)
	return hex.EncodeToString(sum[:])[:hashRunes]
}

func DiffSets(before, after []Descriptor) []Drift {
	beforeByName := index(before)
	afterByName := index(after)
	drifts := make([]Drift, 0, 4)

	for _, tool := range before {
		if _, found := afterByName[tool.Name]; found {
			continue
		}
		drifts = append(drifts, Drift{
			Kind:     DriftToolRemoved,
			ToolName: tool.Name,
			Breaking: true,
			Detail:   fmt.Sprintf("Tool %q is gone", tool.Name),
			Before:   tool,
		})
	}

	for _, tool := range after {
		previous, found := beforeByName[tool.Name]
		if !found {
			drifts = append(drifts, Drift{
				Kind:     DriftToolAdded,
				ToolName: tool.Name,
				Detail:   fmt.Sprintf("Tool %q was added", tool.Name),
				After:    tool,
			})
			continue
		}

		if !jsondiff.Equal(previous.InputSchema, tool.InputSchema) {
			notes := breakingNotes(previous.InputSchema, tool.InputSchema)
			detail := fmt.Sprintf("Input schema for %q changed compatibly", tool.Name)
			if len(notes) > 0 {
				detail = joinNotes(notes)
			}
			drifts = append(drifts, Drift{
				Kind:     DriftSchemaChanged,
				ToolName: tool.Name,
				Breaking: len(notes) > 0,
				Detail:   detail,
				Before:   previous.InputSchema,
				After:    tool.InputSchema,
			})
		}

		if !sameDescription(previous.Description, tool.Description) {
			drifts = append(drifts, Drift{
				Kind:     DriftDescriptionChanged,
				ToolName: tool.Name,
				Detail:   fmt.Sprintf("Description for %q changed", tool.Name),
				Before:   previous.Description,
				After:    tool.Description,
			})
		}
	}

	return drifts
}

func Breaking(drifts []Drift) bool {
	for _, drift := range drifts {
		if drift.Breaking {
			return true
		}
	}
	return false
}

func describe(tool jsonrpc.Message) Descriptor {
	descriptor := Descriptor{InputSchema: tool["inputSchema"], Raw: map[string]any(tool)}
	descriptor.Name, _ = tool.String("name")
	if description, ok := tool.String("description"); ok {
		descriptor.Description = &description
	}
	return descriptor
}

func breakingNotes(before, after any) []string {
	beforeSchema, beforeOK := before.(map[string]any)
	afterSchema, afterOK := after.(map[string]any)
	if !beforeOK || !afterOK {
		return nil
	}

	beforeProps := properties(beforeSchema)
	afterProps := properties(afterSchema)
	beforeRequired := requiredSet(beforeSchema)

	var notes []string

	for _, name := range sortedKeys(requiredSet(afterSchema)) {
		if _, found := beforeRequired[name]; !found {
			notes = append(notes, fmt.Sprintf("%q is now required", name))
		}
	}

	for _, name := range sortedMapKeys(beforeProps) {
		if _, found := afterProps[name]; !found {
			notes = append(notes, fmt.Sprintf("parameter %q was removed", name))
		}
	}

	for _, name := range sortedMapKeys(afterProps) {
		previous, found := beforeProps[name]
		if !found {
			continue
		}

		beforeType, beforeHas := schemaType(previous)
		afterType, afterHas := schemaType(afterProps[name])
		if beforeHas && afterHas && !jsondiff.Equal(beforeType, afterType) {
			notes = append(notes, fmt.Sprintf("%q changed type from %v to %v", name, beforeType, afterType))
		}
	}

	return notes
}

func properties(schema map[string]any) map[string]any {
	props, ok := schema["properties"].(map[string]any)
	if !ok {
		return map[string]any{}
	}
	return props
}

func requiredSet(schema map[string]any) map[string]struct{} {
	names := map[string]struct{}{}
	values, ok := schema["required"].([]any)
	if !ok {
		return names
	}

	for _, value := range values {
		if name, ok := value.(string); ok {
			names[name] = struct{}{}
		}
	}
	return names
}

func schemaType(value any) (any, bool) {
	record, ok := value.(map[string]any)
	if !ok {
		return nil, false
	}
	typed, found := record["type"]
	return typed, found
}

func index(tools []Descriptor) map[string]Descriptor {
	byName := make(map[string]Descriptor, len(tools))
	for _, tool := range tools {
		byName[tool.Name] = tool
	}
	return byName
}

func sameDescription(a, b *string) bool {
	if a == nil || b == nil {
		return a == b
	}
	return *a == *b
}

func sortedKeys(set map[string]struct{}) []string {
	keys := make([]string, 0, len(set))
	for key := range set {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func sortedMapKeys(values map[string]any) []string {
	keys := make([]string, 0, len(values))
	for key := range values {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func joinNotes(notes []string) string {
	joined := notes[0]
	for _, note := range notes[1:] {
		joined += "; " + note
	}
	return joined
}
