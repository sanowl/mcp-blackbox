package events

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"time"

	"github.com/coder/websocket"
)

type Stream struct {
	hub            *Hub
	logger         *slog.Logger
	originPatterns []string
}

func NewStream(hub *Hub, logger *slog.Logger, originPatterns []string) *Stream {
	return &Stream{hub: hub, logger: logger, originPatterns: originPatterns}
}

func (s *Stream) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	conn, err := accept(w, r, s.originPatterns)
	if err != nil {
		s.logger.Debug("websocket upgrade rejected", "error", err)
		return
	}
	defer conn.CloseNow()

	conn.SetReadLimit(maxPayload)

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	go drain(ctx, cancel, conn)

	messages, unsubscribe := s.hub.Subscribe(Filter{TargetID: r.URL.Query().Get("targetId")})
	defer unsubscribe()

	ticker := time.NewTicker(pingInterval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return

		case message, ok := <-messages:
			if !ok {
				return
			}
			encoded, err := json.Marshal(message)
			if err != nil {
				continue
			}
			if err := writeText(ctx, conn, string(encoded)); err != nil {
				return
			}

		case <-ticker.C:
			pingCtx, pingCancel := context.WithTimeout(ctx, pingTimeout)
			err := conn.Ping(pingCtx)
			pingCancel()
			if err != nil {
				return
			}
		}
	}
}

func drain(ctx context.Context, cancel context.CancelFunc, conn *websocket.Conn) {
	defer cancel()
	for {
		if _, _, err := conn.Read(ctx); err != nil {
			return
		}
	}
}
