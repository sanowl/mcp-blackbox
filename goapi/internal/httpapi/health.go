package httpapi

import (
	"net/http"
	"time"
)

type healthBody struct {
	Status        string `json:"status"`
	Version       string `json:"version"`
	UptimeSeconds int64  `json:"uptimeSeconds"`
	Database      string `json:"database"`
	Subscribers   int    `json:"subscribers"`
	DroppedEvents uint64 `json:"droppedEvents"`
}

func (a *api) handleHealth(w http.ResponseWriter, r *http.Request) {
	body := healthBody{
		Status:        "ok",
		Version:       a.version,
		UptimeSeconds: int64(time.Since(a.started).Seconds()),
		Database:      "ok",
		Subscribers:   a.hub.Subscribers(),
		DroppedEvents: a.hub.Dropped(),
	}

	status := http.StatusOK
	if err := a.store.Ping(r.Context()); err != nil {
		body.Status = "degraded"
		body.Database = "unreachable"
		status = http.StatusServiceUnavailable
	}

	writeJSON(w, status, body)
}

func (a *api) handleLive(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (a *api) handleReady(w http.ResponseWriter, r *http.Request) {
	if err := a.store.Ping(r.Context()); err != nil {
		writeError(w, http.StatusServiceUnavailable, "Database is unreachable")
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}
