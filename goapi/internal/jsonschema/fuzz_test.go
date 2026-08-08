package jsonschema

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

func FuzzValidate(f *testing.F) {
	seeds := [][2]string{
		{`{"type":"object","required":["a"]}`, `{}`},
		{`{"type":"string"}`, `42`},
		{`{"type":"array","items":{"type":"integer"}}`, `[1,"x"]`},
		{`{"enum":[1,2,3]}`, `4`},
		{`{"anyOf":[{"type":"string"},{"type":"number"}]}`, `true`},
		{`{"oneOf":[{"type":"string"},{"type":"string"}]}`, `"a"`},
		{`{"allOf":[{"type":"object"}]}`, `{}`},
		{`{"$ref":"#/x"}`, `{}`},
		{`{}`, `null`},
		{`{"type":"object","additionalProperties":false,"properties":{}}`, `{"a":1}`},
		{`{"pattern":"("}`, `"unclosed group"`},
		{`{"minimum":"not a number"}`, `5`},
		{`{"type":["string",1,null]}`, `"a"`},
		{`{"items":[{"type":"integer"}]}`, `[1,2,3]`},
		{`{"properties":{"a":{"properties":{"b":{"type":"integer"}}}}}`, `{"a":{"b":"x"}}`},
	}

	for _, seed := range seeds {
		f.Add(seed[0], seed[1])
	}

	f.Fuzz(func(t *testing.T, schemaRaw, valueRaw string) {
		schema, okSchema := decodeFuzz(schemaRaw)
		value, okValue := decodeFuzz(valueRaw)
		if !okSchema || !okValue {
			return
		}

		violations := Validate(schema, value)

		for _, violation := range violations {
			if violation.Path == "" {
				t.Fatalf("a violation had no path: %+v", violation)
			}
			if violation.Rule == "" {
				t.Fatalf("a violation had no rule: %+v", violation)
			}
		}

		for i := 1; i < len(violations); i++ {
			if violations[i-1].Path > violations[i].Path {
				t.Fatalf("violations are not sorted: %+v", violations)
			}
		}

		repeat := Validate(schema, value)
		if len(repeat) != len(violations) {
			t.Fatalf("Validate is not deterministic: %d then %d", len(violations), len(repeat))
		}
	})
}

func FuzzValidateAcceptsWhatItGenerates(f *testing.F) {
	f.Add(`{"type":"object","properties":{"a":{"type":"string"}},"required":["a"]}`)

	f.Fuzz(func(t *testing.T, schemaRaw string) {
		schema, ok := decodeFuzz(schemaRaw)
		if !ok {
			return
		}

		if !Declares(schema) {
			if violations := Validate(schema, map[string]any{"anything": true}); len(violations) != 0 {
				t.Fatalf("an empty schema rejected a value: %+v", violations)
			}
		}
	})
}
