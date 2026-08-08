package jsonschema

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"sort"
	"strconv"
	"strings"
)

const (
	RuleType                 = "type"
	RuleRequired             = "required"
	RuleAdditionalProperties = "additionalProperties"
	RuleEnum                 = "enum"
	RuleConst                = "const"
	RuleMinimum              = "minimum"
	RuleMaximum              = "maximum"
	RuleLength               = "length"
	RuleItems                = "items"
	RulePattern              = "pattern"
	RuleCombinator           = "combinator"
)

const maxDepth = 24

type Violation struct {
	Path   string `json:"path"`
	Rule   string `json:"rule"`
	Detail string `json:"detail"`
}

func Validate(schema, value any) []Violation {
	validator := &validator{}
	validator.walk(schema, value, "$", 0)

	sort.SliceStable(validator.violations, func(i, j int) bool {
		return validator.violations[i].Path < validator.violations[j].Path
	})

	return validator.violations
}

func Declares(schema any) bool {
	record, ok := schema.(map[string]any)
	if !ok {
		return false
	}
	return len(record) > 0
}

type validator struct {
	violations []Violation
}

func (v *validator) report(path, rule, detail string) {
	v.violations = append(v.violations, Violation{Path: path, Rule: rule, Detail: detail})
}

func (v *validator) walk(schema, value any, path string, depth int) {
	if depth > maxDepth {
		return
	}

	record, ok := schema.(map[string]any)
	if !ok || len(record) == 0 {
		return
	}

	if _, unsupported := record["$ref"]; unsupported {
		return
	}

	v.checkType(record, value, path)
	v.checkEnum(record, value, path)
	v.checkConst(record, value, path)
	v.checkNumeric(record, value, path)
	v.checkString(record, value, path)
	v.checkObject(record, value, path, depth)
	v.checkArray(record, value, path, depth)
	v.checkCombinators(record, value, path, depth)
}

func (v *validator) checkType(schema map[string]any, value any, path string) {
	declared, ok := schema["type"]
	if !ok {
		return
	}

	for _, name := range typeNames(declared) {
		if matchesType(name, value) {
			return
		}
	}

	names := typeNames(declared)
	if len(names) == 0 {
		return
	}

	v.report(path, RuleType, fmt.Sprintf("expected %s, got %s", strings.Join(names, " or "), describe(value)))
}

func (v *validator) checkEnum(schema map[string]any, value any, path string) {
	options, ok := schema["enum"].([]any)
	if !ok || len(options) == 0 {
		return
	}

	for _, option := range options {
		if equal(option, value) {
			return
		}
	}

	v.report(path, RuleEnum, fmt.Sprintf("%s is not one of %s", render(value), render(options)))
}

func (v *validator) checkConst(schema map[string]any, value any, path string) {
	expected, ok := schema["const"]
	if !ok || equal(expected, value) {
		return
	}

	v.report(path, RuleConst, fmt.Sprintf("expected %s, got %s", render(expected), render(value)))
}

func (v *validator) checkNumeric(schema map[string]any, value any, path string) {
	number, ok := toFloat(value)
	if !ok {
		return
	}

	if limit, ok := toFloat(schema["minimum"]); ok && number < limit {
		v.report(path, RuleMinimum, fmt.Sprintf("%s is below the minimum %s", trim(number), trim(limit)))
	}
	if limit, ok := toFloat(schema["maximum"]); ok && number > limit {
		v.report(path, RuleMaximum, fmt.Sprintf("%s is above the maximum %s", trim(number), trim(limit)))
	}
	if limit, ok := toFloat(schema["exclusiveMinimum"]); ok && number <= limit {
		v.report(path, RuleMinimum, fmt.Sprintf("%s must be greater than %s", trim(number), trim(limit)))
	}
	if limit, ok := toFloat(schema["exclusiveMaximum"]); ok && number >= limit {
		v.report(path, RuleMaximum, fmt.Sprintf("%s must be less than %s", trim(number), trim(limit)))
	}
}

func (v *validator) checkString(schema map[string]any, value any, path string) {
	text, ok := value.(string)
	if !ok {
		return
	}

	length := float64(len([]rune(text)))

	if limit, ok := toFloat(schema["minLength"]); ok && length < limit {
		v.report(path, RuleLength, fmt.Sprintf("shorter than the minimum length %s", trim(limit)))
	}
	if limit, ok := toFloat(schema["maxLength"]); ok && length > limit {
		v.report(path, RuleLength, fmt.Sprintf("longer than the maximum length %s", trim(limit)))
	}

	if pattern, ok := schema["pattern"].(string); ok && pattern != "" {
		expression, err := regexp.Compile(pattern)
		if err == nil && !expression.MatchString(text) {
			v.report(path, RulePattern, fmt.Sprintf("does not match %s", pattern))
		}
	}
}

func (v *validator) checkObject(schema map[string]any, value any, path string, depth int) {
	object, ok := value.(map[string]any)
	if !ok {
		return
	}

	properties, _ := schema["properties"].(map[string]any)

	for _, name := range requiredNames(schema) {
		if _, present := object[name]; !present {
			v.report(join(path, name), RuleRequired, "required property is missing")
		}
	}

	if allowed, ok := schema["additionalProperties"].(bool); ok && !allowed {
		for _, name := range sortedKeys(object) {
			if _, declared := properties[name]; !declared {
				v.report(join(path, name), RuleAdditionalProperties, "property is not declared by the schema")
			}
		}
	}

	for _, name := range sortedKeys(object) {
		child, declared := properties[name]
		if !declared {
			continue
		}
		v.walk(child, object[name], join(path, name), depth+1)
	}
}

func (v *validator) checkArray(schema map[string]any, value any, path string, depth int) {
	items, ok := value.([]any)
	if !ok {
		return
	}

	length := float64(len(items))
	if limit, ok := toFloat(schema["minItems"]); ok && length < limit {
		v.report(path, RuleItems, fmt.Sprintf("has fewer than %s items", trim(limit)))
	}
	if limit, ok := toFloat(schema["maxItems"]); ok && length > limit {
		v.report(path, RuleItems, fmt.Sprintf("has more than %s items", trim(limit)))
	}

	switch declared := schema["items"].(type) {
	case map[string]any:
		for index, item := range items {
			v.walk(declared, item, fmt.Sprintf("%s[%d]", path, index), depth+1)
		}
	case []any:
		for index, item := range items {
			if index < len(declared) {
				v.walk(declared[index], item, fmt.Sprintf("%s[%d]", path, index), depth+1)
			}
		}
	}
}

func (v *validator) checkCombinators(schema map[string]any, value any, path string, depth int) {
	if branches, ok := schema["allOf"].([]any); ok {
		for _, branch := range branches {
			v.walk(branch, value, path, depth+1)
		}
	}

	if branches, ok := schema["anyOf"].([]any); ok && len(branches) > 0 {
		if !matchesAny(branches, value, depth) {
			v.report(path, RuleCombinator, "does not satisfy any branch of anyOf")
		}
	}

	if branches, ok := schema["oneOf"].([]any); ok && len(branches) > 0 {
		matched := 0
		for _, branch := range branches {
			if len(Validate(branch, value)) == 0 {
				matched++
			}
		}
		if matched != 1 {
			v.report(path, RuleCombinator, fmt.Sprintf("matched %d branches of oneOf, expected exactly 1", matched))
		}
	}
}

func matchesAny(branches []any, value any, depth int) bool {
	if depth > maxDepth {
		return true
	}

	for _, branch := range branches {
		if len(Validate(branch, value)) == 0 {
			return true
		}
	}
	return false
}

func typeNames(declared any) []string {
	switch typed := declared.(type) {
	case string:
		return []string{typed}
	case []any:
		names := make([]string, 0, len(typed))
		for _, item := range typed {
			if name, ok := item.(string); ok {
				names = append(names, name)
			}
		}
		return names
	default:
		return nil
	}
}

func matchesType(name string, value any) bool {
	switch name {
	case "object":
		_, ok := value.(map[string]any)
		return ok
	case "array":
		_, ok := value.([]any)
		return ok
	case "string":
		_, ok := value.(string)
		return ok
	case "boolean":
		_, ok := value.(bool)
		return ok
	case "null":
		return value == nil
	case "number":
		_, ok := toFloat(value)
		return ok
	case "integer":
		number, ok := toFloat(value)
		return ok && number == math.Trunc(number)
	default:
		return true
	}
}

func describe(value any) string {
	switch typed := value.(type) {
	case nil:
		return "null"
	case bool:
		return "boolean"
	case string:
		return "string"
	case map[string]any:
		return "object"
	case []any:
		return "array"
	case json.Number:
		if _, err := typed.Int64(); err == nil {
			return "integer"
		}
		return "number"
	case float64:
		if typed == math.Trunc(typed) {
			return "integer"
		}
		return "number"
	default:
		return "value"
	}
}

func toFloat(value any) (float64, bool) {
	switch typed := value.(type) {
	case json.Number:
		parsed, err := typed.Float64()
		return parsed, err == nil
	case float64:
		return typed, true
	case int:
		return float64(typed), true
	default:
		return 0, false
	}
}

func equal(a, b any) bool {
	left, leftOK := toFloat(a)
	right, rightOK := toFloat(b)
	if leftOK && rightOK {
		return left == right
	}

	encodedLeft, errLeft := json.Marshal(a)
	encodedRight, errRight := json.Marshal(b)
	if errLeft != nil || errRight != nil {
		return false
	}
	return string(encodedLeft) == string(encodedRight)
}

func render(value any) string {
	encoded, err := json.Marshal(value)
	if err != nil {
		return "value"
	}

	text := string(encoded)
	if len(text) > 80 {
		return text[:77] + "..."
	}
	return text
}

func trim(value float64) string {
	return strconv.FormatFloat(value, 'f', -1, 64)
}

func join(path, name string) string {
	return path + "." + name
}

func sortedKeys(object map[string]any) []string {
	keys := make([]string, 0, len(object))
	for key := range object {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func requiredNames(schema map[string]any) []string {
	values, ok := schema["required"].([]any)
	if !ok {
		return nil
	}

	names := make([]string, 0, len(values))
	for _, value := range values {
		if name, ok := value.(string); ok {
			names = append(names, name)
		}
	}
	sort.Strings(names)
	return names
}
