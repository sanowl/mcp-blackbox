package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
	"github.com/sanowl/mcp-blackbox/goapi/internal/store"
)

func TestWriteJSONSetsTheContentType(t *testing.T) {
	recorder := httptest.NewRecorder()

	writeJSON(recorder, http.StatusCreated, map[string]string{"a": "b"})

	if recorder.Code != http.StatusCreated {
		t.Fatalf("status = %d", recorder.Code)
	}
	if !strings.HasPrefix(recorder.Header().Get("Content-Type"), "application/json") {
		t.Fatalf("content-type = %q", recorder.Header().Get("Content-Type"))
	}
	if strings.TrimSpace(recorder.Body.String()) != `{"a":"b"}` {
		t.Fatalf("body = %s", recorder.Body.String())
	}
}

func TestWriteJSONWritesNoBodyForNilPayloads(t *testing.T) {
	recorder := httptest.NewRecorder()

	writeJSON(recorder, http.StatusNoContent, nil)

	if recorder.Body.Len() != 0 {
		t.Fatalf("body = %s", recorder.Body.String())
	}
}

func TestWriteErrorUsesAConsistentShape(t *testing.T) {
	recorder := httptest.NewRecorder()

	writeError(recorder, http.StatusNotFound, "Target not found")

	var body errorBody
	if err := json.Unmarshal(recorder.Body.Bytes(), &body); err != nil {
		t.Fatalf("body = %s", recorder.Body.String())
	}
	if body.StatusCode != 404 || body.Error != "Not Found" || body.Message != "Target not found" {
		t.Fatalf("body = %+v", body)
	}
}

func TestWriteStoreErrorMapsNotFound(t *testing.T) {
	recorder := httptest.NewRecorder()
	writeStoreError(recorder, discardLogger(), store.ErrNotFound, "Trace not found")

	if recorder.Code != http.StatusNotFound {
		t.Fatalf("status = %d", recorder.Code)
	}

	recorder = httptest.NewRecorder()
	writeStoreError(recorder, discardLogger(), errors.New("connection reset"), "Trace not found")

	if recorder.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d", recorder.Code)
	}
	if strings.Contains(recorder.Body.String(), "connection reset") {
		t.Fatalf("internal detail leaked: %s", recorder.Body.String())
	}
}

func TestDecodeJSONBodyRequiresJSONContentType(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/targets", strings.NewReader(`{"name":"x"}`))
	request.Header.Set("Content-Type", "text/plain")

	recorder := httptest.NewRecorder()
	var payload targetPayload

	if decodeJSONBody(recorder, request, &payload, maxJSONBody) {
		t.Fatal("expected the body to be refused")
	}
	if recorder.Code != http.StatusUnsupportedMediaType {
		t.Fatalf("status = %d", recorder.Code)
	}
}

func TestDecodeJSONBodyRejectsUnknownFields(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/targets", strings.NewReader(`{"name":"x","surprise":1}`))
	request.Header.Set("Content-Type", "application/json")

	recorder := httptest.NewRecorder()
	var payload targetPayload

	if decodeJSONBody(recorder, request, &payload, maxJSONBody) {
		t.Fatal("expected unknown fields to be refused")
	}
	if recorder.Code != http.StatusBadRequest {
		t.Fatalf("status = %d", recorder.Code)
	}
}

func TestDecodeJSONBodyRejectsMalformedJSON(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/targets", strings.NewReader(`{"name":`))
	request.Header.Set("Content-Type", "application/json")

	recorder := httptest.NewRecorder()
	var payload targetPayload

	if decodeJSONBody(recorder, request, &payload, maxJSONBody) {
		t.Fatal("expected malformed JSON to be refused")
	}
}

func TestDecodeJSONBodyAcceptsACharsetParameter(t *testing.T) {
	request := httptest.NewRequest(http.MethodPost, "/targets", strings.NewReader(`{"name":"x"}`))
	request.Header.Set("Content-Type", "application/json; charset=utf-8")

	recorder := httptest.NewRecorder()
	var payload targetPayload

	if !decodeJSONBody(recorder, request, &payload, maxJSONBody) {
		t.Fatalf("body was refused: %s", recorder.Body.String())
	}
	if payload.Name != "x" {
		t.Fatalf("payload = %+v", payload)
	}
}

func TestQueryInt(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/traces?limit=25&bad=abc", nil)

	if got := queryInt(request, "limit", 100); got != 25 {
		t.Fatalf("limit = %d", got)
	}
	if got := queryInt(request, "bad", 100); got != 100 {
		t.Fatalf("bad = %d", got)
	}
	if got := queryInt(request, "absent", 100); got != 100 {
		t.Fatalf("absent = %d", got)
	}
}

func TestQueryBool(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/traces?a=true&b=0&c=YES&d=maybe", nil)

	if value := queryBool(request, "a"); value == nil || !*value {
		t.Fatalf("a = %v", value)
	}
	if value := queryBool(request, "b"); value == nil || *value {
		t.Fatalf("b = %v", value)
	}
	if value := queryBool(request, "c"); value == nil || !*value {
		t.Fatalf("c = %v", value)
	}
	if value := queryBool(request, "d"); value != nil {
		t.Fatalf("d = %v", value)
	}
	if value := queryBool(request, "absent"); value != nil {
		t.Fatalf("absent = %v", value)
	}
}

func TestQueryTime(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/traces?since=2026-02-01T09:15:00Z&bad=yesterday", nil)

	value := queryTime(request, "since")
	if value == nil || !value.Equal(time.Date(2026, 2, 1, 9, 15, 0, 0, time.UTC)) {
		t.Fatalf("since = %v", value)
	}
	if queryTime(request, "bad") != nil {
		t.Fatal("an unparseable time should be ignored")
	}
	if queryTime(request, "absent") != nil {
		t.Fatal("a missing time should be ignored")
	}
}

func TestNormalizeStatus(t *testing.T) {
	cases := map[string]string{
		"":        "",
		"ok":      string(model.StatusOK),
		"OK":      string(model.StatusOK),
		" error ": string(model.StatusError),
		"failed":  "invalid",
	}

	for input, want := range cases {
		if got := normalizeStatus(input); got != want {
			t.Fatalf("normalizeStatus(%q) = %q, want %q", input, got, want)
		}
	}
}
