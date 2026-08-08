package conformance

import (
	"sort"
	"time"

	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonrpc"
	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonschema"
	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
	"github.com/sanowl/mcp-blackbox/goapi/internal/toolset"
)

const (
	DirectionArguments = "arguments"
	DirectionResult    = "result"
)

type Finding struct {
	TraceID    string                 `json:"traceId"`
	Timestamp  time.Time              `json:"timestamp"`
	ToolName   string                 `json:"toolName"`
	Direction  string                 `json:"direction"`
	Violations []jsonschema.Violation `json:"violations"`
}

type ToolSummary struct {
	Name             string `json:"name"`
	Calls            int    `json:"calls"`
	CallsWithProblem int    `json:"callsWithProblem"`
	HasInputSchema   bool   `json:"hasInputSchema"`
	HasOutputSchema  bool   `json:"hasOutputSchema"`
}

type Report struct {
	TargetID         string        `json:"targetId"`
	CallsChecked     int           `json:"callsChecked"`
	CallsWithProblem int           `json:"callsWithProblem"`
	Findings         []Finding     `json:"findings"`
	Tools            []ToolSummary `json:"tools"`
	UndeclaredTools  []string      `json:"undeclaredTools"`
	UncalledTools    []string      `json:"uncalledTools"`
	ToolsAvailable   bool          `json:"toolsAvailable"`
}

func Analyze(targetID string, tools []toolset.Descriptor, traces []model.Trace, maxFindings int) Report {
	report := Report{
		TargetID:        targetID,
		Findings:        []Finding{},
		Tools:           []ToolSummary{},
		UndeclaredTools: []string{},
		UncalledTools:   []string{},
		ToolsAvailable:  len(tools) > 0,
	}

	byName := make(map[string]toolset.Descriptor, len(tools))
	summaries := make(map[string]*ToolSummary, len(tools))

	for _, tool := range tools {
		byName[tool.Name] = tool
		summaries[tool.Name] = &ToolSummary{
			Name:            tool.Name,
			HasInputSchema:  jsonschema.Declares(tool.InputSchema),
			HasOutputSchema: jsonschema.Declares(outputSchema(tool)),
		}
	}

	undeclared := map[string]struct{}{}

	for _, trace := range traces {
		name, arguments, ok := callDetails(trace)
		if !ok {
			continue
		}

		report.CallsChecked++

		summary, known := summaries[name]
		if !known {
			undeclared[name] = struct{}{}
		} else {
			summary.Calls++
		}

		problems := false

		if descriptor, found := byName[name]; found {
			if jsonschema.Declares(descriptor.InputSchema) {
				if violations := jsonschema.Validate(descriptor.InputSchema, arguments); len(violations) > 0 {
					problems = true
					report.Findings = append(report.Findings, Finding{
						TraceID:    trace.ID,
						Timestamp:  trace.Timestamp,
						ToolName:   name,
						Direction:  DirectionArguments,
						Violations: violations,
					})
				}
			}

			declaredOutput := outputSchema(descriptor)
			if structured, ok := structuredResult(trace); ok && jsonschema.Declares(declaredOutput) {
				if violations := jsonschema.Validate(declaredOutput, structured); len(violations) > 0 {
					problems = true
					report.Findings = append(report.Findings, Finding{
						TraceID:    trace.ID,
						Timestamp:  trace.Timestamp,
						ToolName:   name,
						Direction:  DirectionResult,
						Violations: violations,
					})
				}
			}
		}

		if problems {
			report.CallsWithProblem++
			if known {
				summary.CallsWithProblem++
			}
		}
	}

	for _, tool := range tools {
		summary := summaries[tool.Name]
		report.Tools = append(report.Tools, *summary)
		if summary.Calls == 0 {
			report.UncalledTools = append(report.UncalledTools, tool.Name)
		}
	}

	for name := range undeclared {
		report.UndeclaredTools = append(report.UndeclaredTools, name)
	}

	sort.Strings(report.UndeclaredTools)
	sort.Strings(report.UncalledTools)
	sort.Slice(report.Tools, func(i, j int) bool {
		if report.Tools[i].CallsWithProblem != report.Tools[j].CallsWithProblem {
			return report.Tools[i].CallsWithProblem > report.Tools[j].CallsWithProblem
		}
		return report.Tools[i].Name < report.Tools[j].Name
	})

	if maxFindings > 0 && len(report.Findings) > maxFindings {
		report.Findings = report.Findings[:maxFindings]
	}

	return report
}

func callDetails(trace model.Trace) (string, any, bool) {
	if trace.RPCMethod == nil || *trace.RPCMethod != jsonrpc.MethodToolsCall {
		return "", nil, false
	}

	value, ok := jsonrpc.Decode(trace.RequestBody)
	if !ok {
		return "", nil, false
	}

	messages := jsonrpc.Messages(value)
	if len(messages) == 0 {
		return "", nil, false
	}

	params, ok := messages[0].Record("params")
	if !ok {
		return "", nil, false
	}

	name, ok := params.String("name")
	if !ok || name == "" {
		return "", nil, false
	}

	arguments, present := params["arguments"]
	if !present {
		arguments = map[string]any{}
	}

	return name, arguments, true
}

func structuredResult(trace model.Trace) (any, bool) {
	value, ok := jsonrpc.Decode(trace.ResponseBody)
	if !ok {
		return nil, false
	}

	for _, message := range jsonrpc.Messages(value) {
		result, ok := message.Record("result")
		if !ok {
			continue
		}
		if structured, present := result["structuredContent"]; present {
			return structured, true
		}
	}

	return nil, false
}

func outputSchema(tool toolset.Descriptor) any {
	record, ok := tool.Raw.(map[string]any)
	if !ok {
		return nil
	}
	return record["outputSchema"]
}
