package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

	"github.com/sanowl/mcp-blackbox/goapi/internal/events"
)

func chainedSocketServer(t *testing.T, hub *events.Hub, apiKey string) *httptest.Server {
	t.Helper()

	mux := http.NewServeMux()
	mux.Handle("GET /ws", events.NewStream(hub, discardLogger(), []string{"*"}))
	mux.Handle("GET /socket.io/", events.NewSocketIO(hub, discardLogger(), []string{"*"}))

	handler := chain(
		mux,
		recovery(discardLogger()),
		requestLogger(discardLogger()),
		cors([]string{"*"}),
		apiKeyGuard(apiKey, []string{"/t/", "/health"}),
	)

	server := httptest.NewServer(handler)
	t.Cleanup(server.Close)
	return server
}

func wsURL(server *httptest.Server, path string) string {
	return strings.Replace(server.URL, "http://", "ws://", 1) + path
}

func TestWebSocketUpgradeSurvivesTheMiddlewareChain(t *testing.T) {
	hub := events.NewHub()
	server := chainedSocketServer(t, hub, "")

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	conn, _, err := websocket.Dial(ctx, wsURL(server, "/ws?targetId=target-1"), nil)
	if err != nil {
		t.Fatalf("the middleware chain broke the websocket upgrade: %v", err)
	}
	defer conn.CloseNow()

	waitForSubscriber(t, hub)
	hub.Publish("trace:new", "target-1", map[string]string{"id": "trace-1"})

	readCtx, readCancel := context.WithTimeout(ctx, 2*time.Second)
	defer readCancel()

	_, data, err := conn.Read(readCtx)
	if err != nil {
		t.Fatalf("read failed: %v", err)
	}

	var message events.Message
	if err := json.Unmarshal(data, &message); err != nil {
		t.Fatalf("payload was not JSON: %s", data)
	}
	if message.Event != "trace:new" {
		t.Fatalf("event = %q", message.Event)
	}
}

func TestSocketIOHandshakeSurvivesTheMiddlewareChain(t *testing.T) {
	hub := events.NewHub()
	server := chainedSocketServer(t, hub, "")

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	conn, _, err := websocket.Dial(ctx, wsURL(server, "/socket.io/?EIO=4&transport=websocket"), nil)
	if err != nil {
		t.Fatalf("the middleware chain broke the socket.io upgrade: %v", err)
	}
	defer conn.CloseNow()

	readCtx, readCancel := context.WithTimeout(ctx, 2*time.Second)
	defer readCancel()

	_, data, err := conn.Read(readCtx)
	if err != nil {
		t.Fatalf("read failed: %v", err)
	}
	if !strings.HasPrefix(string(data), "0{") {
		t.Fatalf("opening frame = %q", data)
	}
}

func TestWebSocketUpgradeStillHonoursTheAPIKey(t *testing.T) {
	hub := events.NewHub()
	server := chainedSocketServer(t, hub, "s3cret")

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if conn, _, err := websocket.Dial(ctx, wsURL(server, "/ws"), nil); err == nil {
		conn.CloseNow()
		t.Fatal("an unauthenticated websocket was accepted")
	}

	conn, _, err := websocket.Dial(ctx, wsURL(server, "/ws?apiKey=s3cret"), nil)
	if err != nil {
		t.Fatalf("an authenticated websocket was rejected: %v", err)
	}
	conn.CloseNow()
}

func waitForSubscriber(t *testing.T, hub *events.Hub) {
	t.Helper()

	for attempt := 0; attempt < 100; attempt++ {
		if hub.Subscribers() > 0 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}

	t.Fatal("no subscriber registered in time")
}
