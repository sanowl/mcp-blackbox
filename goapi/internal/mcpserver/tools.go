package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/sanowl/mcp-blackbox/goapi/internal/conformance"
	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonrpc"
	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
	"github.com/sanowl/mcp-blackbox/goapi/internal/store"
	"github.com/sanowl/mcp-blackbox/goapi/internal/toolset"
)

const defaultToolLimit = 20

var errNoTarget = errors.New("no target matched — call list_targets to see what is being recorded")

type tool struct {
	Name        string         `json:"name"`
	Description string         `json:"description"`
	InputSchema map[string]any `json:"inputSchema"`
	run         func(*Server, context.Context, jsonrpc.Message) (any, error)
}

func object(properties map[string]any, required ...string) map[string]any {
	schema := map[string]any{"type": "object", "properties": properties}
	if len(required) > 0 {
		schema["required"] = required
	}
	return schema
}

func stringProperty(description string) map[string]any {
	return map[string]any{"type": "string", "description": description}
}

func integerProperty(description string) map[string]any {
	return map[string]any{"type": "integer", "description": description}
}

func (s *Server) tools() []tool {
	return []tool{
		{
			Name:        "list_targets",
			Description: "List every MCP server being recorded, with its id and upstream URL.",
			InputSchema: object(map[string]any{}),
			run: func(server *Server, ctx context.Context, _ jsonrpc.Message) (any, error) {
				return server.store.ListTargets(ctx)
			},
		},
		{
			Name: "search_traces",
			Description: "Search recorded MCP calls. Filter by target, status (ok|error), rpc method, tool name, " +
				"or a free-text query over the payloads. Returns newest first.",
			InputSchema: object(map[string]any{
				"target": stringProperty("target name or id; omit to search every target"),
				"status": stringProperty("ok or error"),
				"method": stringProperty("JSON-RPC method, e.g. tools/call"),
				"tool":   stringProperty("tool name, e.g. search_docs"),
				"query":  stringProperty("free text matched against the recorded payloads"),
				"limit":  integerProperty("maximum results, default 20"),
			}),
			run: (*Server).searchTraces,
		},
		{
			Name:        "get_trace",
			Description: "Fetch one recorded call in full: request, response, headers, SSE frames and timings.",
			InputSchema: object(map[string]any{
				"traceId": stringProperty("the trace id returned by search_traces"),
			}, "traceId"),
			run: (*Server).getTrace,
		},
		{
			Name: "list_failures",
			Description: "List failures for a target grouped by fingerprint, most frequent first. Repeated instances " +
				"of the same error collapse into one entry with a count and a first/last seen.",
			InputSchema: object(map[string]any{
				"target": stringProperty("target name or id"),
				"limit":  integerProperty("maximum groups, default 20"),
			}, "target"),
			run: (*Server).listFailures,
		},
		{
			Name: "tool_drift",
			Description: "Report how a target's advertised tool contract changed between its two most recent " +
				"tools/list snapshots, flagging breaking changes.",
			InputSchema: object(map[string]any{
				"target": stringProperty("target name or id"),
			}, "target"),
			run: (*Server).toolDrift,
		},
		{
			Name: "schema_violations",
			Description: "Check recorded tools/call traffic against the target's advertised inputSchema and " +
				"outputSchema. Reports arguments that violate the contract, tools called but never advertised, " +
				"and tools advertised but never called.",
			InputSchema: object(map[string]any{
				"target": stringProperty("target name or id"),
			}, "target"),
			run: (*Server).schemaViolations,
		},
		{
			Name:        "target_stats",
			Description: "Traffic and latency summary for a target: call volume, error rate, p50/p95/p99, top methods and tools.",
			InputSchema: object(map[string]any{
				"target": stringProperty("target name or id"),
				"window": stringProperty("time window such as 1h, 24h or 7d; default 24h"),
			}, "target"),
			run: (*Server).targetStats,
		},
	}
}

func (s *Server) searchTraces(ctx context.Context, arguments jsonrpc.Message) (any, error) {
	filter := store.TraceFilter{
		Status:    strings.TrimSpace(text(arguments, "status")),
		RPCMethod: strings.TrimSpace(text(arguments, "method")),
		ToolName:  strings.TrimSpace(text(arguments, "tool")),
		Search:    strings.TrimSpace(text(arguments, "query")),
		Limit:     number(arguments, "limit", defaultToolLimit),
		Summary:   true,
	}

	if name := strings.TrimSpace(text(arguments, "target")); name != "" {
		target, err := s.resolveTarget(ctx, name)
		if err != nil {
			return nil, err
		}
		filter.TargetID = target.ID
	}

	traces, err := s.store.ListTraces(ctx, filter)
	if err != nil {
		return nil, err
	}

	return summarise(traces), nil
}

func (s *Server) getTrace(ctx context.Context, arguments jsonrpc.Message) (any, error) {
	id := strings.TrimSpace(text(arguments, "traceId"))
	if id == "" {
		return nil, errors.New("traceId is required")
	}

	trace, err := s.store.GetTrace(ctx, id)
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			return nil, fmt.Errorf("no trace with id %s", id)
		}
		return nil, err
	}

	return trace, nil
}

func (s *Server) listFailures(ctx context.Context, arguments jsonrpc.Message) (any, error) {
	target, err := s.resolveTarget(ctx, text(arguments, "target"))
	if err != nil {
		return nil, err
	}

	return s.store.ListIssues(ctx, target.ID, number(arguments, "limit", defaultToolLimit))
}

func (s *Server) toolDrift(ctx context.Context, arguments jsonrpc.Message) (any, error) {
	target, err := s.resolveTarget(ctx, text(arguments, "target"))
	if err != nil {
		return nil, err
	}

	catalogues, err := s.catalogues(ctx, target.ID)
	if err != nil {
		return nil, err
	}

	if len(catalogues) == 0 {
		return map[string]any{"message": "no tools/list call has been recorded for this target yet"}, nil
	}

	current := catalogues[0]
	for _, previous := range catalogues[1:] {
		if toolset.Hash(previous) == toolset.Hash(current) {
			continue
		}

		drift := toolset.DiffSets(previous, current)
		return map[string]any{
			"drift":    drift,
			"breaking": toolset.Breaking(drift),
			"tools":    current,
		}, nil
	}

	return map[string]any{
		"drift":    []toolset.Drift{},
		"breaking": false,
		"tools":    current,
		"message":  "the tool contract has not changed across the recorded snapshots",
	}, nil
}

func (s *Server) schemaViolations(ctx context.Context, arguments jsonrpc.Message) (any, error) {
	target, err := s.resolveTarget(ctx, text(arguments, "target"))
	if err != nil {
		return nil, err
	}

	catalogues, err := s.catalogues(ctx, target.ID)
	if err != nil {
		return nil, err
	}

	var tools []toolset.Descriptor
	if len(catalogues) > 0 {
		tools = catalogues[0]
	}

	traces, err := s.store.ListTraces(ctx, store.TraceFilter{
		TargetID:  target.ID,
		RPCMethod: jsonrpc.MethodToolsCall,
		Limit:     200,
	})
	if err != nil {
		return nil, err
	}

	return conformance.Analyze(target.ID, tools, traces, 50), nil
}

func (s *Server) targetStats(ctx context.Context, arguments jsonrpc.Message) (any, error) {
	target, err := s.resolveTarget(ctx, text(arguments, "target"))
	if err != nil {
		return nil, err
	}

	window, bucket := parseWindow(text(arguments, "window"))
	stats, err := s.store.Stats(ctx, target.ID, s.now().Add(-window), bucket)
	if err != nil {
		return nil, err
	}

	stats.Series = nil
	return stats, nil
}

func (s *Server) resolveTarget(ctx context.Context, name string) (model.Target, error) {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" {
		return model.Target{}, errNoTarget
	}

	if target, err := s.store.GetTarget(ctx, trimmed); err == nil {
		return target, nil
	}

	targets, err := s.store.ListTargets(ctx)
	if err != nil {
		return model.Target{}, err
	}

	for _, target := range targets {
		if strings.EqualFold(target.Name, trimmed) {
			return target, nil
		}
	}

	for _, target := range targets {
		if strings.Contains(strings.ToLower(target.Name), strings.ToLower(trimmed)) {
			return target, nil
		}
	}

	return model.Target{}, errNoTarget
}

func (s *Server) catalogues(ctx context.Context, targetID string) ([][]toolset.Descriptor, error) {
	snapshots, err := s.store.ListToolSnapshots(ctx, targetID, 50)
	if err != nil {
		return nil, err
	}

	catalogues := make([][]toolset.Descriptor, 0, len(snapshots))
	for _, snapshot := range snapshots {
		value, ok := jsonrpc.Decode(snapshot.ResponseBody)
		if !ok {
			continue
		}
		if tools, ok := toolset.Extract(value); ok {
			catalogues = append(catalogues, tools)
		}
	}

	return catalogues, nil
}

func summarise(traces []model.Trace) []map[string]any {
	rows := make([]map[string]any, 0, len(traces))

	for _, trace := range traces {
		row := map[string]any{
			"traceId":   trace.ID,
			"timestamp": trace.Timestamp,
			"status":    trace.Status,
			"latencyMs": trace.LatencyMs,
		}

		if trace.RPCMethod != nil {
			row["method"] = *trace.RPCMethod
		}
		if trace.ToolName != nil {
			row["tool"] = *trace.ToolName
		}
		if trace.ErrorDetail != nil {
			row["error"] = *trace.ErrorDetail
		}
		if trace.HTTPStatus != nil {
			row["httpStatus"] = *trace.HTTPStatus
		}
		if trace.ToolFailed {
			row["toolFailed"] = true
		}

		rows = append(rows, row)
	}

	return rows
}

func text(arguments jsonrpc.Message, key string) string {
	value, _ := arguments.String(key)
	return value
}

func number(arguments jsonrpc.Message, key string, fallback int) int {
	value, ok := arguments.Int(key)
	if !ok || value <= 0 {
		return fallback
	}
	return value
}

func encode(value any) (string, error) {
	encoded, err := json.MarshalIndent(value, "", "  ")
	if err != nil {
		return "", err
	}
	return string(encoded), nil
}
