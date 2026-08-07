package httpapi

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func okHandler() http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = io.WriteString(w, "done")
	})
}

func TestRecoveryTurnsPanicsIntoServerErrors(t *testing.T) {
	handler := recovery(discardLogger())(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		panic("boom")
	}))

	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/targets", nil))

	if recorder.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d", recorder.Code)
	}
	if !strings.Contains(recorder.Body.String(), "Internal server error") {
		t.Fatalf("body = %s", recorder.Body.String())
	}
}

func TestRequestLoggerStampsARequestID(t *testing.T) {
	handler := requestLogger(discardLogger())(okHandler())

	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/targets", nil))

	if recorder.Header().Get(requestIDHeader) == "" {
		t.Fatal("expected a request id header")
	}
}

func TestRequestLoggerKeepsAnIncomingRequestID(t *testing.T) {
	handler := requestLogger(discardLogger())(okHandler())

	request := httptest.NewRequest(http.MethodGet, "/targets", nil)
	request.Header.Set(requestIDHeader, "abc-123")

	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)

	if recorder.Header().Get(requestIDHeader) != "abc-123" {
		t.Fatalf("requestId = %q", recorder.Header().Get(requestIDHeader))
	}
}

func TestCORSAllowsEveryOriginWhenConfiguredWithAStar(t *testing.T) {
	handler := cors([]string{"*"})(okHandler())

	request := httptest.NewRequest(http.MethodGet, "/targets", nil)
	request.Header.Set("Origin", "http://localhost:3000")

	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)

	if recorder.Header().Get("Access-Control-Allow-Origin") != "*" {
		t.Fatalf("allow-origin = %q", recorder.Header().Get("Access-Control-Allow-Origin"))
	}
	if !strings.Contains(recorder.Header().Get("Access-Control-Expose-Headers"), "Mcp-Session-Id") {
		t.Fatalf("expose-headers = %q", recorder.Header().Get("Access-Control-Expose-Headers"))
	}
}

func TestCORSEchoesOnlyAllowedOrigins(t *testing.T) {
	handler := cors([]string{"https://app.example.com"})(okHandler())

	allowed := httptest.NewRequest(http.MethodGet, "/targets", nil)
	allowed.Header.Set("Origin", "https://app.example.com")

	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, allowed)

	if recorder.Header().Get("Access-Control-Allow-Origin") != "https://app.example.com" {
		t.Fatalf("allow-origin = %q", recorder.Header().Get("Access-Control-Allow-Origin"))
	}

	blocked := httptest.NewRequest(http.MethodGet, "/targets", nil)
	blocked.Header.Set("Origin", "https://evil.example.com")

	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, blocked)

	if recorder.Header().Get("Access-Control-Allow-Origin") != "" {
		t.Fatalf("allow-origin = %q", recorder.Header().Get("Access-Control-Allow-Origin"))
	}
}

func TestCORSAnswersPreflight(t *testing.T) {
	handler := cors([]string{"*"})(okHandler())

	request := httptest.NewRequest(http.MethodOptions, "/targets", nil)
	request.Header.Set("Origin", "http://localhost:3000")
	request.Header.Set("Access-Control-Request-Method", "POST")
	request.Header.Set("Access-Control-Request-Headers", "content-type, x-api-key")

	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, request)

	if recorder.Code != http.StatusNoContent {
		t.Fatalf("status = %d", recorder.Code)
	}
	if recorder.Header().Get("Access-Control-Allow-Headers") != "content-type, x-api-key" {
		t.Fatalf("allow-headers = %q", recorder.Header().Get("Access-Control-Allow-Headers"))
	}
}

func TestAPIKeyGuardIsOffWhenNoKeyIsConfigured(t *testing.T) {
	handler := apiKeyGuard("", nil)(okHandler())

	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/targets", nil))

	if recorder.Code != http.StatusOK {
		t.Fatalf("status = %d", recorder.Code)
	}
}

func TestAPIKeyGuardRejectsMissingAndWrongKeys(t *testing.T) {
	handler := apiKeyGuard("s3cret", []string{"/t/", "/health"})(okHandler())

	recorder := httptest.NewRecorder()
	handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/targets", nil))
	if recorder.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d", recorder.Code)
	}

	wrong := httptest.NewRequest(http.MethodGet, "/targets", nil)
	wrong.Header.Set("X-API-Key", "nope")

	recorder = httptest.NewRecorder()
	handler.ServeHTTP(recorder, wrong)
	if recorder.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d", recorder.Code)
	}
}

func TestAPIKeyGuardAcceptsEveryCarrier(t *testing.T) {
	handler := apiKeyGuard("s3cret", nil)(okHandler())

	header := httptest.NewRequest(http.MethodGet, "/targets", nil)
	header.Header.Set("X-API-Key", "s3cret")

	bearer := httptest.NewRequest(http.MethodGet, "/targets", nil)
	bearer.Header.Set("Authorization", "Bearer s3cret")

	query := httptest.NewRequest(http.MethodGet, "/ws?apiKey=s3cret", nil)

	for _, request := range []*http.Request{header, bearer, query} {
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, request)
		if recorder.Code != http.StatusOK {
			t.Fatalf("%s was rejected with %d", request.URL, recorder.Code)
		}
	}
}

func TestAPIKeyGuardLeavesTheProxyPathOpen(t *testing.T) {
	handler := apiKeyGuard("s3cret", []string{"/t/", "/health"})(okHandler())

	for _, path := range []string{"/t/abc", "/health"} {
		recorder := httptest.NewRecorder()
		handler.ServeHTTP(recorder, httptest.NewRequest(http.MethodPost, path, nil))
		if recorder.Code != http.StatusOK {
			t.Fatalf("%s was rejected with %d", path, recorder.Code)
		}
	}
}

func TestChainAppliesMiddlewareInOrder(t *testing.T) {
	var order []string

	tag := func(name string) middleware {
		return func(next http.Handler) http.Handler {
			return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				order = append(order, name)
				next.ServeHTTP(w, r)
			})
		}
	}

	handler := chain(okHandler(), tag("first"), tag("second"))
	handler.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/", nil))

	if len(order) != 2 || order[0] != "first" || order[1] != "second" {
		t.Fatalf("order = %v", order)
	}
}
