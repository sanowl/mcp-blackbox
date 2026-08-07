package httpapi

import (
	"net/http"
	"strings"

	"github.com/sanowl/mcp-blackbox/goapi/internal/safeurl"
)

const maxTargetNameLength = 200

type targetPayload struct {
	Name      string `json:"name"`
	TargetURL string `json:"targetUrl"`
}

func (a *api) handleListTargets(w http.ResponseWriter, r *http.Request) {
	targets, err := a.store.ListTargets(r.Context())
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	writeJSON(w, http.StatusOK, targets)
}

func (a *api) handleGetTarget(w http.ResponseWriter, r *http.Request) {
	target, err := a.store.GetTarget(r.Context(), r.PathValue("id"))
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	writeJSON(w, http.StatusOK, target)
}

func (a *api) handleCreateTarget(w http.ResponseWriter, r *http.Request) {
	var payload targetPayload
	if !decodeJSONBody(w, r, &payload, maxJSONBody) {
		return
	}

	name := strings.TrimSpace(payload.Name)
	if name == "" || len(name) > maxTargetNameLength {
		writeError(w, http.StatusBadRequest, "A name between 1 and 200 characters is required")
		return
	}

	normalized, err := safeurl.Validate(payload.TargetURL, a.config.AllowPrivateTargets)
	if err != nil {
		writeError(w, http.StatusBadRequest, explainURL(err))
		return
	}

	target, err := a.store.CreateTarget(r.Context(), name, normalized)
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	writeJSON(w, http.StatusCreated, target)
}

func (a *api) handleUpdateTarget(w http.ResponseWriter, r *http.Request) {
	var payload targetPayload
	if !decodeJSONBody(w, r, &payload, maxJSONBody) {
		return
	}

	name := strings.TrimSpace(payload.Name)
	if len(name) > maxTargetNameLength {
		writeError(w, http.StatusBadRequest, "A name may not exceed 200 characters")
		return
	}

	normalized := ""
	if strings.TrimSpace(payload.TargetURL) != "" {
		validated, err := safeurl.Validate(payload.TargetURL, a.config.AllowPrivateTargets)
		if err != nil {
			writeError(w, http.StatusBadRequest, explainURL(err))
			return
		}
		normalized = validated
	}

	if name == "" && normalized == "" {
		writeError(w, http.StatusBadRequest, "Nothing to update")
		return
	}

	target, err := a.store.UpdateTarget(r.Context(), r.PathValue("id"), name, normalized)
	if err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	writeJSON(w, http.StatusOK, target)
}

func (a *api) handleDeleteTarget(w http.ResponseWriter, r *http.Request) {
	if err := a.store.DeleteTarget(r.Context(), r.PathValue("id")); err != nil {
		writeStoreError(w, a.logger, err, "Target not found")
		return
	}

	w.WriteHeader(http.StatusNoContent)
}

func explainURL(err error) string {
	if safeurl.IsPrivateTarget(err) {
		return err.Error() + ". Set ALLOW_PRIVATE_TARGETS=true in goapi/.env to record a server running on this machine."
	}
	return err.Error()
}
