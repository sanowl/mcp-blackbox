package events

import (
	"context"
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func readFrame(t *testing.T, ctx context.Context, conn *websocket.Conn) string {
	t.Helper()

	readCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()

	_, data, err := conn.Read(readCtx)
	if err != nil {
		t.Fatalf("read failed: %v", err)
	}
	return string(data)
}

func TestHubDeliversToEverySubscriber(t *testing.T) {
	hub := NewHub()

	first, closeFirst := hub.Subscribe(Filter{})
	defer closeFirst()
	second, closeSecond := hub.Subscribe(Filter{})
	defer closeSecond()

	hub.Publish("trace:new", "target-1", map[string]string{"id": "trace-1"})

	for _, messages := range []<-chan Message{first, second} {
		select {
		case message := <-messages:
			if message.Event != "trace:new" || !strings.Contains(string(message.Data), "trace-1") {
				t.Fatalf("message = %+v", message)
			}
		case <-time.After(time.Second):
			t.Fatal("subscriber received nothing")
		}
	}
}

func TestHubHonoursTargetFilters(t *testing.T) {
	hub := NewHub()

	messages, unsubscribe := hub.Subscribe(Filter{TargetID: "wanted"})
	defer unsubscribe()

	hub.Publish("trace:new", "other", map[string]string{"id": "ignored"})
	hub.Publish("trace:new", "wanted", map[string]string{"id": "kept"})

	select {
	case message := <-messages:
		if !strings.Contains(string(message.Data), "kept") {
			t.Fatalf("message = %s", message.Data)
		}
	case <-time.After(time.Second):
		t.Fatal("subscriber received nothing")
	}
}

func TestHubDropsInsteadOfBlockingWhenASubscriberStalls(t *testing.T) {
	hub := NewHub()

	_, unsubscribe := hub.Subscribe(Filter{})
	defer unsubscribe()

	for i := 0; i < subscriberBuffer+10; i++ {
		hub.Publish("trace:new", "target", map[string]int{"i": i})
	}

	if hub.Dropped() == 0 {
		t.Fatal("expected dropped events to be counted")
	}
	if hub.Subscribers() != 1 {
		t.Fatalf("subscribers = %d", hub.Subscribers())
	}
}

func TestHubUnsubscribeIsIdempotent(t *testing.T) {
	hub := NewHub()

	_, unsubscribe := hub.Subscribe(Filter{})
	unsubscribe()
	unsubscribe()

	if hub.Subscribers() != 0 {
		t.Fatalf("subscribers = %d", hub.Subscribers())
	}
}

func TestSocketIOCompletesTheEngineHandshakeAndEmitsEvents(t *testing.T) {
	hub := NewHub()

	server := httptest.NewServer(NewSocketIO(hub, discardLogger(), []string{"*"}))
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	address := strings.Replace(server.URL, "http://", "ws://", 1) + "/socket.io/?EIO=4&transport=websocket"
	conn, _, err := websocket.Dial(ctx, address, nil)
	if err != nil {
		t.Fatalf("dial failed: %v", err)
	}
	defer conn.CloseNow()

	opening := readFrame(t, ctx, conn)
	if !strings.HasPrefix(opening, "0{") {
		t.Fatalf("opening frame = %q", opening)
	}

	var handshakePayload handshake
	if err := json.Unmarshal([]byte(opening[1:]), &handshakePayload); err != nil {
		t.Fatalf("handshake = %q", opening)
	}
	if handshakePayload.SID == "" || handshakePayload.PingInterval == 0 {
		t.Fatalf("handshake = %+v", handshakePayload)
	}

	if err := conn.Write(ctx, websocket.MessageText, []byte("40")); err != nil {
		t.Fatalf("connect failed: %v", err)
	}

	if accepted := readFrame(t, ctx, conn); !strings.HasPrefix(accepted, "40{") {
		t.Fatalf("connect reply = %q", accepted)
	}

	waitForSubscriber(t, hub)
	hub.Publish("trace:new", "target-1", map[string]any{"id": "trace-1", "status": "error"})

	frame := readFrame(t, ctx, conn)
	if !strings.HasPrefix(frame, "42[") {
		t.Fatalf("event frame = %q", frame)
	}

	var payload []json.RawMessage
	if err := json.Unmarshal([]byte(frame[2:]), &payload); err != nil {
		t.Fatalf("event payload = %q", frame)
	}
	if string(payload[0]) != `"trace:new"` {
		t.Fatalf("event name = %s", payload[0])
	}
	if !strings.Contains(string(payload[1]), "trace-1") {
		t.Fatalf("event data = %s", payload[1])
	}
}

func TestSocketIOAnswersEnginePings(t *testing.T) {
	server := httptest.NewServer(NewSocketIO(NewHub(), discardLogger(), []string{"*"}))
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	address := strings.Replace(server.URL, "http://", "ws://", 1) + "/socket.io/?EIO=4&transport=websocket"
	conn, _, err := websocket.Dial(ctx, address, nil)
	if err != nil {
		t.Fatalf("dial failed: %v", err)
	}
	defer conn.CloseNow()

	readFrame(t, ctx, conn)

	if err := conn.Write(ctx, websocket.MessageText, []byte("2")); err != nil {
		t.Fatalf("ping failed: %v", err)
	}

	if pong := readFrame(t, ctx, conn); pong != "3" {
		t.Fatalf("pong = %q", pong)
	}
}

func TestSocketIORejectsPollingTransport(t *testing.T) {
	server := httptest.NewServer(NewSocketIO(NewHub(), discardLogger(), []string{"*"}))
	defer server.Close()

	response, err := http.Get(server.URL + "/socket.io/?EIO=4&transport=polling")
	if err != nil {
		t.Fatalf("request failed: %v", err)
	}
	defer response.Body.Close()

	if response.StatusCode != http.StatusBadRequest {
		t.Fatalf("status = %d", response.StatusCode)
	}
}

func TestStreamSendsPlainJSONEnvelopes(t *testing.T) {
	hub := NewHub()

	server := httptest.NewServer(NewStream(hub, discardLogger(), []string{"*"}))
	defer server.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	address := strings.Replace(server.URL, "http://", "ws://", 1) + "/ws?targetId=target-1"
	conn, _, err := websocket.Dial(ctx, address, nil)
	if err != nil {
		t.Fatalf("dial failed: %v", err)
	}
	defer conn.CloseNow()

	waitForSubscriber(t, hub)
	hub.Publish("trace:new", "target-1", map[string]string{"id": "trace-1"})

	var message Message
	if err := json.Unmarshal([]byte(readFrame(t, ctx, conn)), &message); err != nil {
		t.Fatalf("envelope was not JSON: %v", err)
	}
	if message.Event != "trace:new" || !strings.Contains(string(message.Data), "trace-1") {
		t.Fatalf("message = %+v", message)
	}
}

func TestParseNamespace(t *testing.T) {
	cases := map[string]string{
		"":           "/",
		"{}":         "/",
		"/admin,":    "/admin",
		"/admin,{}":  "/admin",
		`/x,{"a":1}`: "/x",
		"/onlyspace": "/onlyspace",
	}

	for input, want := range cases {
		if got := parseNamespace(input); got != want {
			t.Fatalf("parseNamespace(%q) = %q, want %q", input, got, want)
		}
	}
}

func waitForSubscriber(t *testing.T, hub *Hub) {
	t.Helper()

	for attempt := 0; attempt < 100; attempt++ {
		if hub.Subscribers() > 0 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}

	t.Fatal("no subscriber registered in time")
}
