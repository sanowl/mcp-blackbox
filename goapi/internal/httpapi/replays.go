package httpapi

import (
	"errors"
	"net/http"
	"strings"

	"github.com/sanowl/mcp-blackbox/goapi/internal/replay"
	"github.com/sanowl/mcp-blackbox/goapi/internal/safeurl"
)

const EventReplayRecorded = "replay:new"

const maxReplayHeaders = 12

type replayPayload struct {
	TargetURL string            `json:"targetUrl"`
	Headers   map[string]string `json:"headers"`
}

func (a *api) handleReplayTrace(w http.ResponseWriter, r *http.Request) {
	if a.replays == nil {
		writeError(w, http.StatusServiceUnavailable, "Replay is not configured")
		return
	}

	var payload replayPayload
	if r.ContentLength > 0 && !decodeJSONBody(w, r, &payload, maxJSONBody) {
		return
	}

	if len(payload.Headers) > maxReplayHeaders {
		writeError(w, http.StatusBadRequest, "At most 12 headers may be supplied")
		return
	}

	trace, err := a.store.GetTrace(r.Context(), r.PathValue("id"))
	if err != nil {
		writeStoreError(w, a.logger, err, "Trace not found")
		return
	}

	target, err := a.store.GetTarget(r.Context(), trace.TargetID)
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	result, err := a.replays.Run(r.Context(), trace, target, replay.Options{
		TargetURL: strings.TrimSpace(payload.TargetURL),
		Headers:   payload.Headers,
	})
	if err != nil {
		if errors.Is(err, replay.ErrNotReplayable) {
			writeError(w, http.StatusUnprocessableEntity, err.Error())
			return
		}

		var urlErr *safeurl.Error
		if errors.As(err, &urlErr) {
			writeError(w, http.StatusBadRequest, explainURL(err))
			return
		}

		a.logger.Error("replay failed", "traceId", trace.ID, "error", err)
		writeError(w, http.StatusInternalServerError, "Replay failed")
		return
	}

	if err := a.store.InsertReplay(r.Context(), &result); err != nil {
		a.logger.Error("could not record replay", "traceId", trace.ID, "error", err)
		writeError(w, http.StatusInternalServerError, "Could not record the replay")
		return
	}

	a.hub.Publish(EventReplayRecorded, result.TargetID, result)
	writeJSON(w, http.StatusCreated, result)
}

func (a *api) handleListReplays(w http.ResponseWriter, r *http.Request) {
	replays, err := a.store.ListReplays(r.Context(), r.PathValue("id"), queryInt(r, "limit", 20))
	if err != nil {
		writeStoreError(w, a.logger, err, "Trace not found")
		return
	}

	writeJSON(w, http.StatusOK, replays)
}
