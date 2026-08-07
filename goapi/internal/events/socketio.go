package events

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"strings"
	"sync/atomic"
	"time"

	"github.com/coder/websocket"
	"github.com/google/uuid"
)

const (
	engineOpen    = "0"
	engineClose   = "1"
	enginePing    = "2"
	enginePong    = "3"
	engineMessage = "4"

	socketConnect      = "0"
	socketDisconnect   = "1"
	socketEvent        = "2"
	socketConnectError = "4"

	pingInterval = 25 * time.Second
	pingTimeout  = 20 * time.Second
	maxPayload   = 1 << 20

	writeTimeout = 10 * time.Second
)

type handshake struct {
	SID          string   `json:"sid"`
	Upgrades     []string `json:"upgrades"`
	PingInterval int64    `json:"pingInterval"`
	PingTimeout  int64    `json:"pingTimeout"`
	MaxPayload   int      `json:"maxPayload"`
}

type SocketIO struct {
	hub            *Hub
	logger         *slog.Logger
	originPatterns []string
}

func NewSocketIO(hub *Hub, logger *slog.Logger, originPatterns []string) *SocketIO {
	return &SocketIO{hub: hub, logger: logger, originPatterns: originPatterns}
}

func (s *SocketIO) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.URL.Query().Get("transport") != "websocket" {
		http.Error(w, `{"code":3,"message":"Only the websocket transport is supported"}`, http.StatusBadRequest)
		return
	}

	conn, err := accept(w, r, s.originPatterns)
	if err != nil {
		return
	}
	defer conn.CloseNow()

	conn.SetReadLimit(maxPayload)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	session := uuid.NewString()
	opening, err := json.Marshal(handshake{
		SID:          session,
		Upgrades:     []string{},
		PingInterval: pingInterval.Milliseconds(),
		PingTimeout:  pingTimeout.Milliseconds(),
		MaxPayload:   maxPayload,
	})
	if err != nil {
		return
	}

	if err := writeText(ctx, conn, engineOpen+string(opening)); err != nil {
		return
	}

	messages, unsubscribe := s.hub.Subscribe(Filter{TargetID: r.URL.Query().Get("targetId")})
	defer unsubscribe()

	var connected atomic.Bool
	outbound := make(chan string, 16)
	pongs := make(chan struct{}, 1)

	go s.read(ctx, cancel, conn, session, &connected, outbound, pongs)

	ticker := time.NewTicker(pingInterval)
	defer ticker.Stop()

	deadline := time.Now().Add(pingInterval + pingTimeout)

	for {
		select {
		case <-ctx.Done():
			return

		case <-pongs:
			deadline = time.Now().Add(pingInterval + pingTimeout)

		case frame := <-outbound:
			if err := writeText(ctx, conn, frame); err != nil {
				return
			}

		case message, ok := <-messages:
			if !ok {
				return
			}
			if !connected.Load() {
				continue
			}
			frame, err := encodeEvent(message)
			if err != nil {
				continue
			}
			if err := writeText(ctx, conn, frame); err != nil {
				return
			}

		case <-ticker.C:
			if time.Now().After(deadline) {
				conn.Close(websocket.StatusPolicyViolation, "ping timeout")
				return
			}
			if err := writeText(ctx, conn, enginePing); err != nil {
				return
			}
		}
	}
}

func (s *SocketIO) read(
	ctx context.Context,
	cancel context.CancelFunc,
	conn *websocket.Conn,
	session string,
	connected *atomic.Bool,
	outbound chan<- string,
	pongs chan<- struct{},
) {
	defer cancel()

	for {
		kind, data, err := conn.Read(ctx)
		if err != nil {
			return
		}
		if kind != websocket.MessageText || len(data) == 0 {
			continue
		}

		packet := string(data)
		switch packet[0] {
		case engineClose[0]:
			return

		case enginePing[0]:
			if !offer(ctx, outbound, enginePong) {
				return
			}

		case enginePong[0]:
			select {
			case pongs <- struct{}{}:
			default:
			}

		case engineMessage[0]:
			if !s.handleSocketPacket(ctx, packet[1:], session, connected, outbound) {
				return
			}
		}
	}
}

func (s *SocketIO) handleSocketPacket(
	ctx context.Context,
	packet string,
	session string,
	connected *atomic.Bool,
	outbound chan<- string,
) bool {
	if packet == "" {
		return true
	}

	switch packet[0] {
	case socketConnect[0]:
		if namespace := parseNamespace(packet[1:]); namespace != "/" {
			return offer(ctx, outbound, engineMessage+socketConnectError+namespace+`,{"message":"Invalid namespace"}`)
		}
		connected.Store(true)
		return offer(ctx, outbound, engineMessage+socketConnect+`{"sid":"`+session+`"}`)

	case socketDisconnect[0]:
		return false

	default:
		return true
	}
}

func encodeEvent(message Message) (string, error) {
	payload, err := json.Marshal([]any{message.Event, json.RawMessage(message.Data)})
	if err != nil {
		return "", err
	}
	return engineMessage + socketEvent + string(payload), nil
}

func parseNamespace(rest string) string {
	if rest == "" || !strings.HasPrefix(rest, "/") {
		return "/"
	}

	if comma := strings.IndexByte(rest, ','); comma != -1 {
		return rest[:comma]
	}

	if brace := strings.IndexByte(rest, '{'); brace != -1 {
		return strings.TrimSuffix(rest[:brace], ",")
	}

	return rest
}

func offer(ctx context.Context, outbound chan<- string, frame string) bool {
	select {
	case outbound <- frame:
		return true
	case <-ctx.Done():
		return false
	}
}

func writeText(ctx context.Context, conn *websocket.Conn, frame string) error {
	writeCtx, cancel := context.WithTimeout(ctx, writeTimeout)
	defer cancel()
	return conn.Write(writeCtx, websocket.MessageText, []byte(frame))
}

func accept(w http.ResponseWriter, r *http.Request, originPatterns []string) (*websocket.Conn, error) {
	options := &websocket.AcceptOptions{OriginPatterns: originPatterns}
	for _, pattern := range originPatterns {
		if pattern == "*" {
			options = &websocket.AcceptOptions{InsecureSkipVerify: true}
			break
		}
	}
	return websocket.Accept(w, r, options)
}
