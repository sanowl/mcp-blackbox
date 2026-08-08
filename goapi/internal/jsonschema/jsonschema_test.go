package jsonschema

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

func validate(t *testing.T, schema, value string) []Violation {
	t.Helper()
	return Validate(parse(t, schema), parse(t, value))
}

func expectClean(t *testing.T, schema, value string) {
	t.Helper()

	if violations := validate(t, schema, value); len(violations) != 0 {
		t.Fatalf("expected no violations, got %+v", violations)
	}
}

func expectRule(t *testing.T, schema, value, rule, path string) {
	t.Helper()

	violations := validate(t, schema, value)
	for _, violation := range violations {
		if violation.Rule == rule && violation.Path == path {
			return
		}
	}
	t.Fatalf("expected %s at %s, got %+v", rule, path, violations)
}

func TestTypeChecking(t *testing.T) {
	expectClean(t, `{"type":"string"}`, `"hello"`)
	expectClean(t, `{"type":"number"}`, `1.5`)
	expectClean(t, `{"type":"integer"}`, `42`)
	expectClean(t, `{"type":"boolean"}`, `true`)
	expectClean(t, `{"type":"null"}`, `null`)
	expectClean(t, `{"type":"array"}`, `[]`)
	expectClean(t, `{"type":"object"}`, `{}`)
	expectClean(t, `{"type":["string","null"]}`, `null`)

	expectRule(t, `{"type":"string"}`, `42`, RuleType, "$")
	expectRule(t, `{"type":"integer"}`, `1.5`, RuleType, "$")
	expectRule(t, `{"type":"object"}`, `[]`, RuleType, "$")
	expectRule(t, `{"type":["string","number"]}`, `true`, RuleType, "$")
}

func TestRequiredProperties(t *testing.T) {
	schema := `{"type":"object","properties":{"q":{"type":"string"}},"required":["q"]}`

	expectClean(t, schema, `{"q":"hello"}`)
	expectRule(t, schema, `{}`, RuleRequired, "$.q")
}

func TestUndeclaredPropertiesAreOnlyFlaggedWhenForbidden(t *testing.T) {
	open := `{"type":"object","properties":{"q":{"type":"string"}}}`
	closed := `{"type":"object","properties":{"q":{"type":"string"}},"additionalProperties":false}`

	expectClean(t, open, `{"q":"a","extra":1}`)
	expectRule(t, closed, `{"q":"a","extra":1}`, RuleAdditionalProperties, "$.extra")
}

func TestNestedPaths(t *testing.T) {
	schema := `{"type":"object","properties":{"filter":{"type":"object","properties":{"limit":{"type":"integer"}}}}}`

	expectRule(t, schema, `{"filter":{"limit":"ten"}}`, RuleType, "$.filter.limit")
}

func TestArrayItems(t *testing.T) {
	schema := `{"type":"array","items":{"type":"integer"}}`

	expectClean(t, schema, `[1,2,3]`)
	expectRule(t, schema, `[1,"two",3]`, RuleType, "$[1]")
}

func TestArrayBounds(t *testing.T) {
	schema := `{"type":"array","minItems":2,"maxItems":3}`

	expectClean(t, schema, `[1,2]`)
	expectRule(t, schema, `[1]`, RuleItems, "$")
	expectRule(t, schema, `[1,2,3,4]`, RuleItems, "$")
}

func TestEnumAndConst(t *testing.T) {
	expectClean(t, `{"enum":["a","b"]}`, `"a"`)
	expectRule(t, `{"enum":["a","b"]}`, `"c"`, RuleEnum, "$")
	expectClean(t, `{"const":7}`, `7`)
	expectRule(t, `{"const":7}`, `8`, RuleConst, "$")
}

func TestNumericBounds(t *testing.T) {
	schema := `{"type":"number","minimum":1,"maximum":10}`

	expectClean(t, schema, `5`)
	expectRule(t, schema, `0`, RuleMinimum, "$")
	expectRule(t, schema, `11`, RuleMaximum, "$")

	exclusive := `{"type":"number","exclusiveMinimum":0,"exclusiveMaximum":1}`
	expectClean(t, exclusive, `0.5`)
	expectRule(t, exclusive, `0`, RuleMinimum, "$")
	expectRule(t, exclusive, `1`, RuleMaximum, "$")
}

func TestStringLengthAndPattern(t *testing.T) {
	schema := `{"type":"string","minLength":2,"maxLength":4,"pattern":"^[a-z]+$"}`

	expectClean(t, schema, `"abc"`)
	expectRule(t, schema, `"a"`, RuleLength, "$")
	expectRule(t, schema, `"abcde"`, RuleLength, "$")
	expectRule(t, schema, `"AB"`, RulePattern, "$")
}

func TestStringLengthCountsRunesNotBytes(t *testing.T) {
	expectClean(t, `{"type":"string","maxLength":3}`, `"héé"`)
}

func TestCombinators(t *testing.T) {
	anyOf := `{"anyOf":[{"type":"string"},{"type":"integer"}]}`
	expectClean(t, anyOf, `"a"`)
	expectClean(t, anyOf, `4`)
	expectRule(t, anyOf, `true`, RuleCombinator, "$")

	oneOf := `{"oneOf":[{"type":"string"},{"type":"integer"}]}`
	expectClean(t, oneOf, `"a"`)
	expectRule(t, oneOf, `true`, RuleCombinator, "$")

	allOf := `{"allOf":[{"type":"object"},{"required":["q"]}]}`
	expectClean(t, allOf, `{"q":1}`)
	expectRule(t, allOf, `{}`, RuleRequired, "$.q")
}

func TestUnknownKeywordsAreIgnored(t *testing.T) {
	expectClean(t, `{"type":"string","title":"Query","description":"x","examples":["a"]}`, `"a"`)
}

func TestRefsAreSkippedRatherThanMisreported(t *testing.T) {
	expectClean(t, `{"$ref":"#/definitions/Thing"}`, `{"anything":true}`)
}

func TestEmptySchemaAcceptsEverything(t *testing.T) {
	expectClean(t, `{}`, `{"whatever":[1,2,3]}`)
	expectClean(t, `true`, `42`)
}

func TestViolationsAreSortedByPath(t *testing.T) {
	schema := `{"type":"object","properties":{"a":{"type":"string"},"z":{"type":"string"}},"required":["m"]}`
	violations := validate(t, schema, `{"a":1,"z":2}`)

	if len(violations) < 3 {
		t.Fatalf("violations = %+v", violations)
	}
	for i := 1; i < len(violations); i++ {
		if violations[i-1].Path > violations[i].Path {
			t.Fatalf("not sorted: %+v", violations)
		}
	}
}

func TestDeclares(t *testing.T) {
	if Declares(nil) || Declares(map[string]any{}) || Declares("nope") {
		t.Fatal("an absent or empty schema declares nothing")
	}
	if !Declares(map[string]any{"type": "object"}) {
		t.Fatal("a populated schema declares something")
	}
}

func TestDeeplyNestedSchemasTerminate(t *testing.T) {
	schema := `{"type":"object","properties":{"a":{"type":"object","properties":{"b":{"type":"object","properties":{"c":{"type":"integer"}}}}}}}`
	expectRule(t, schema, `{"a":{"b":{"c":"no"}}}`, RuleType, "$.a.b.c")
}
