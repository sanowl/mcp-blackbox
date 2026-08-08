package mcpserver

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonrpc"
	"github.com/sanowl/mcp-blackbox/goapi/internal/store"
)

const (
	ProtocolVersion = "2025-06-18"
	ServerName      = "mcp-blackbox"

	maxRequestBytes = 1 << 20
	defaultWindow   = 24 * time.Hour
)

const (
	codeParseError     = -32700
	codeInvalidRequest = -32600
	codeMethodNotFound = -32601
	codeInvalidParams  = -32602
)

type Server struct {
	store   *store.Store
	logger  *slog.Logger
	version string
	now     func() time.Time
}

func New(database *store.Store, logger *slog.Logger, version string) *Server {
	return &Server{store: database, logger: logger, version: version, now: time.Now}
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxRequestBytes))
	if err != nil {
		s.writeError(w, http.StatusRequestEntityTooLarge, nil, codeInvalidRequest, "Request body is too large")
		return
	}

	value, ok := jsonrpc.Decode(body)
	if !ok {
		s.writeError(w, http.StatusBadRequest, nil, codeParseError, "Parse error")
		return
	}

	messages := jsonrpc.Messages(value)
	if len(messages) == 0 {
		s.writeError(w, http.StatusBadRequest, nil, codeInvalidRequest, "Expected a JSON-RPC message")
		return
	}

	responses := make([]any, 0, len(messages))
	for _, message := range messages {
		if response, ok := s.dispatch(r.Context(), message); ok {
			responses = append(responses, response)
		}
	}

	if len(responses) == 0 {
		w.WriteHeader(http.StatusAccepted)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)

	if len(responses) == 1 && len(messages) == 1 {
		_ = json.NewEncoder(w).Encode(responses[0])
		return
	}

	_ = json.NewEncoder(w).Encode(responses)
}

func (s *Server) dispatch(ctx context.Context, message jsonrpc.Message) (any, bool) {
	method, _ := message.String("method")
	id, hasID := jsonrpc.NormalizeID(message["id"])

	if !hasID {
		return nil, false
	}

	switch method {
	case "initialize":
		return s.result(id, map[string]any{
			"protocolVersion": ProtocolVersion,
			"capabilities":    map[string]any{"tools": map[string]any{}},
			"serverInfo":      map[string]any{"name": ServerName, "version": s.version},
		}), true

	case "ping":
		return s.result(id, map[string]any{}), true

	case "tools/list":
		return s.result(id, map[string]any{"tools": s.tools()}), true

	case "tools/call":
		return s.callTool(ctx, id, message), true

	default:
		return s.failure(id, codeMethodNotFound, "Method not found: "+method), true
	}
}

func (s *Server) callTool(ctx context.Context, id string, message jsonrpc.Message) any {
	params, ok := message.Record("params")
	if !ok {
		return s.failure(id, codeInvalidParams, "params is required")
	}

	name, _ := params.String("name")
	if name == "" {
		return s.failure(id, codeInvalidParams, "params.name is required")
	}

	arguments, ok := params.Record("arguments")
	if !ok {
		arguments = jsonrpc.Message{}
	}

	for _, candidate := range s.tools() {
		if candidate.Name != name {
			continue
		}

		outcome, err := candidate.run(s, ctx, arguments)
		if err != nil {
			return s.result(id, toolError(err.Error()))
		}

		encoded, err := encode(outcome)
		if err != nil {
			s.logger.Error("could not encode tool result", "tool", name, "error", err)
			return s.result(id, toolError("Could not encode the result"))
		}

		return s.result(id, map[string]any{
			"content": []map[string]any{{"type": "text", "text": encoded}},
		})
	}

	return s.failure(id, codeInvalidParams, "Unknown tool: "+name)
}

func (s *Server) result(id string, payload any) map[string]any {
	return map[string]any{"jsonrpc": "2.0", "id": identifier(id), "result": payload}
}

func (s *Server) failure(id string, code int, message string) map[string]any {
	return map[string]any{
		"jsonrpc": "2.0",
		"id":      identifier(id),
		"error":   map[string]any{"code": code, "message": message},
	}
}

func (s *Server) writeError(w http.ResponseWriter, status int, id any, code int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)

	_ = json.NewEncoder(w).Encode(map[string]any{
		"jsonrpc": "2.0",
		"id":      id,
		"error":   map[string]any{"code": code, "message": message},
	})
}

func toolError(message string) map[string]any {
	return map[string]any{
		"isError": true,
		"content": []map[string]any{{"type": "text", "text": message}},
	}
}

func identifier(id string) any {
	if parsed, err := strconv.Atoi(id); err == nil {
		return parsed
	}
	return id
}

func parseWindow(raw string) (time.Duration, string) {
	trimmed := strings.ToLower(strings.TrimSpace(raw))
	if trimmed == "" {
		return defaultWindow, "hour"
	}

	if strings.HasSuffix(trimmed, "d") {
		if days, err := strconv.Atoi(strings.TrimSuffix(trimmed, "d")); err == nil && days > 0 {
			return time.Duration(days) * 24 * time.Hour, "day"
		}
		return defaultWindow, "hour"
	}

	parsed, err := time.ParseDuration(trimmed)
	if err != nil || parsed <= 0 {
		return defaultWindow, "hour"
	}

	if parsed <= 2*time.Hour {
		return parsed, "minute"
	}
	return parsed, "hour"
}
