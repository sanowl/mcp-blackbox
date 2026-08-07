package httpapi

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/sanowl/mcp-blackbox/goapi/internal/jsondiff"
	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonrpc"
	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
	"github.com/sanowl/mcp-blackbox/goapi/internal/store"
)

const EventTraceUpdated = "trace:updated"

type diffBody struct {
	Before   traceRef        `json:"before"`
	After    traceRef        `json:"after"`
	Request  jsondiff.Result `json:"request"`
	Response jsondiff.Result `json:"response"`
}

type traceRef struct {
	ID        string            `json:"id"`
	Timestamp string            `json:"timestamp"`
	Status    model.TraceStatus `json:"status"`
	RPCMethod *string           `json:"rpcMethod"`
	ToolName  *string           `json:"toolName"`
}

func (a *api) handleListTraces(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()

	filter := store.TraceFilter{
		TargetID:    strings.TrimSpace(query.Get("targetId")),
		Status:      normalizeStatus(query.Get("status")),
		RPCMethod:   strings.TrimSpace(query.Get("method")),
		ToolName:    strings.TrimSpace(query.Get("tool")),
		SessionID:   strings.TrimSpace(query.Get("sessionId")),
		Fingerprint: strings.TrimSpace(query.Get("fingerprint")),
		Search:      strings.TrimSpace(query.Get("q")),
		Pinned:      queryBool(r, "pinned"),
		ToolFailed:  queryBool(r, "toolFailed"),
		Since:       queryTime(r, "since"),
		Before:      queryTime(r, "before"),
		BeforeID:    strings.TrimSpace(query.Get("beforeId")),
		Limit:       queryInt(r, "limit", store.DefaultTraceLimit),
		Summary:     query.Get("fields") == "summary",
	}

	if filter.Status == "invalid" {
		writeError(w, http.StatusBadRequest, `status must be "ok" or "error"`)
		return
	}

	traces, err := a.store.ListTraces(r.Context(), filter)
	if err != nil {
		writeStoreError(w, a.logger, err, "Trace not found")
		return
	}

	writeJSON(w, http.StatusOK, traces)
}

func (a *api) handleGetTrace(w http.ResponseWriter, r *http.Request) {
	trace, err := a.store.GetTrace(r.Context(), r.PathValue("id"))
	if err != nil {
		writeStoreError(w, a.logger, err, "Trace not found")
		return
	}

	writeJSON(w, http.StatusOK, trace)
}

func (a *api) handleDeleteTrace(w http.ResponseWriter, r *http.Request) {
	if err := a.store.DeleteTrace(r.Context(), r.PathValue("id")); err != nil {
		writeStoreError(w, a.logger, err, "Trace not found")
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func (a *api) handlePinTrace(w http.ResponseWriter, r *http.Request) {
	a.setPinned(w, r, true)
}

func (a *api) handleUnpinTrace(w http.ResponseWriter, r *http.Request) {
	a.setPinned(w, r, false)
}

func (a *api) setPinned(w http.ResponseWriter, r *http.Request, pinned bool) {
	trace, err := a.store.SetTracePinned(r.Context(), r.PathValue("id"), pinned)
	if err != nil {
		writeStoreError(w, a.logger, err, "Trace not found")
		return
	}

	a.hub.Publish(EventTraceUpdated, trace.TargetID, trace)
	writeJSON(w, http.StatusOK, trace)
}

func (a *api) handleDiffTraces(w http.ResponseWriter, r *http.Request) {
	against := strings.TrimSpace(r.URL.Query().Get("against"))
	if against == "" {
		writeError(w, http.StatusBadRequest, "An 'against' trace id is required")
		return
	}

	before, err := a.store.GetTrace(r.Context(), against)
	if err != nil {
		writeStoreError(w, a.logger, err, "Trace not found")
		return
	}

	after, err := a.store.GetTrace(r.Context(), r.PathValue("id"))
	if err != nil {
		writeStoreError(w, a.logger, err, "Trace not found")
		return
	}

	maxEntries := queryInt(r, "max", jsondiff.DefaultMaxEntries)

	writeJSON(w, http.StatusOK, diffBody{
		Before:   describe(before),
		After:    describe(after),
		Request:  jsondiff.Compare(decodeRaw(before.RequestBody), decodeRaw(after.RequestBody), maxEntries),
		Response: jsondiff.Compare(decodeRaw(before.ResponseBody), decodeRaw(after.ResponseBody), maxEntries),
	})
}

func describe(trace model.Trace) traceRef {
	return traceRef{
		ID:        trace.ID,
		Timestamp: trace.Timestamp.Format("2006-01-02T15:04:05.000Z07:00"),
		Status:    trace.Status,
		RPCMethod: trace.RPCMethod,
		ToolName:  trace.ToolName,
	}
}

func decodeRaw(raw json.RawMessage) any {
	value, ok := jsonrpc.Decode(raw)
	if !ok {
		return nil
	}
	return value
}

func normalizeStatus(raw string) string {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "":
		return ""
	case string(model.StatusOK):
		return string(model.StatusOK)
	case string(model.StatusError):
		return string(model.StatusError)
	default:
		return "invalid"
	}
}
