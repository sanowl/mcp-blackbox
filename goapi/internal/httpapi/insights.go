package httpapi

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/sanowl/mcp-blackbox/goapi/internal/conformance"
	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonrpc"
	"github.com/sanowl/mcp-blackbox/goapi/internal/store"
	"github.com/sanowl/mcp-blackbox/goapi/internal/toolset"
)

const (
	defaultWindow          = "24h"
	maxWindow              = 90 * 24 * time.Hour
	toolSnapshotHistory    = 50
	conformanceCallLimit   = 200
	maxConformanceFindings = 200
)

type snapshotBody struct {
	TraceID   string               `json:"traceId"`
	Timestamp time.Time            `json:"timestamp"`
	Hash      string               `json:"hash"`
	ToolCount int                  `json:"toolCount"`
	Tools     []toolset.Descriptor `json:"tools,omitempty"`
}

type toolsBody struct {
	TargetID string          `json:"targetId"`
	Current  *snapshotBody   `json:"current"`
	Previous *snapshotBody   `json:"previous"`
	Drift    []toolset.Drift `json:"drift"`
	Breaking bool            `json:"breaking"`
	History  []snapshotBody  `json:"history"`
}

func (a *api) handleTargetStats(w http.ResponseWriter, r *http.Request) {
	target, err := a.store.GetTarget(r.Context(), r.PathValue("id"))
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	window, bucket, ok := parseWindow(r.URL.Query().Get("window"))
	if !ok {
		writeError(w, http.StatusBadRequest, "window must look like 30m, 24h or 7d and cannot exceed 90d")
		return
	}

	stats, err := a.store.Stats(r.Context(), target.ID, time.Now().Add(-window), bucket)
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	stats.Window = formatWindow(window)
	writeJSON(w, http.StatusOK, stats)
}

func (a *api) handleTargetIssues(w http.ResponseWriter, r *http.Request) {
	target, err := a.store.GetTarget(r.Context(), r.PathValue("id"))
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	issues, err := a.store.ListIssues(r.Context(), target.ID, queryInt(r, "limit", 50))
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	writeJSON(w, http.StatusOK, issues)
}

func (a *api) handleTargetTools(w http.ResponseWriter, r *http.Request) {
	target, err := a.store.GetTarget(r.Context(), r.PathValue("id"))
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	snapshots, err := a.store.ListToolSnapshots(r.Context(), target.ID, toolSnapshotHistory)
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	body := toolsBody{TargetID: target.ID, Drift: []toolset.Drift{}, History: []snapshotBody{}}
	catalogues := make([][]toolset.Descriptor, 0, len(snapshots))

	for _, snapshot := range snapshots {
		value, ok := jsonrpc.Decode(snapshot.ResponseBody)
		if !ok {
			continue
		}

		tools, ok := toolset.Extract(value)
		if !ok {
			continue
		}

		body.History = append(body.History, snapshotBody{
			TraceID:   snapshot.TraceID,
			Timestamp: snapshot.Timestamp,
			Hash:      toolset.Hash(tools),
			ToolCount: len(tools),
		})
		catalogues = append(catalogues, tools)
	}

	if len(body.History) > 0 {
		current := body.History[0]
		current.Tools = catalogues[0]
		body.Current = &current

		for index := 1; index < len(body.History); index++ {
			if body.History[index].Hash == current.Hash {
				continue
			}

			previous := body.History[index]
			previous.Tools = catalogues[index]
			body.Previous = &previous
			body.Drift = toolset.DiffSets(catalogues[index], catalogues[0])
			body.Breaking = toolset.Breaking(body.Drift)
			break
		}
	}

	writeJSON(w, http.StatusOK, body)
}

func parseWindow(raw string) (time.Duration, string, bool) {
	trimmed := strings.ToLower(strings.TrimSpace(raw))
	if trimmed == "" {
		trimmed = defaultWindow
	}

	var window time.Duration

	if strings.HasSuffix(trimmed, "d") {
		days, err := strconv.Atoi(strings.TrimSuffix(trimmed, "d"))
		if err != nil || days <= 0 {
			return 0, "", false
		}
		window = time.Duration(days) * 24 * time.Hour
	} else {
		parsed, err := time.ParseDuration(trimmed)
		if err != nil || parsed <= 0 {
			return 0, "", false
		}
		window = parsed
	}

	if window > maxWindow {
		return 0, "", false
	}

	return window, bucketFor(window), true
}

func bucketFor(window time.Duration) string {
	switch {
	case window <= 2*time.Hour:
		return "minute"
	case window <= 7*24*time.Hour:
		return "hour"
	default:
		return "day"
	}
}

func formatWindow(window time.Duration) string {
	if window%(24*time.Hour) == 0 {
		return strconv.Itoa(int(window/(24*time.Hour))) + "d"
	}
	return window.String()
}

func (a *api) handleTargetConformance(w http.ResponseWriter, r *http.Request) {
	target, err := a.store.GetTarget(r.Context(), r.PathValue("id"))
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	tools, err := a.latestTools(r, target.ID)
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	traces, err := a.store.ListTraces(r.Context(), store.TraceFilter{
		TargetID:  target.ID,
		RPCMethod: jsonrpc.MethodToolsCall,
		Limit:     queryInt(r, "limit", conformanceCallLimit),
	})
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	writeJSON(w, http.StatusOK, conformance.Analyze(target.ID, tools, traces, maxConformanceFindings))
}

func (a *api) latestTools(r *http.Request, targetID string) ([]toolset.Descriptor, error) {
	snapshots, err := a.store.ListToolSnapshots(r.Context(), targetID, toolSnapshotHistory)
	if err != nil {
		return nil, err
	}

	for _, snapshot := range snapshots {
		value, ok := jsonrpc.Decode(snapshot.ResponseBody)
		if !ok {
			continue
		}
		if tools, ok := toolset.Extract(value); ok {
			return tools, nil
		}
	}

	return nil, nil
}
