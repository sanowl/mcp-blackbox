package events

import (
	"encoding/json"
	"sync"
	"sync/atomic"
)

const subscriberBuffer = 64

type Message struct {
	Event string          `json:"event"`
	Data  json.RawMessage `json:"data"`
}

type Filter struct {
	TargetID string
}

type Hub struct {
	mu          sync.RWMutex
	subscribers map[uint64]*subscriber
	nextID      uint64
	dropped     atomic.Uint64
}

type subscriber struct {
	filter   Filter
	messages chan Message
}

func NewHub() *Hub {
	return &Hub{subscribers: make(map[uint64]*subscriber)}
}

func (h *Hub) Subscribe(filter Filter) (<-chan Message, func()) {
	h.mu.Lock()
	defer h.mu.Unlock()

	h.nextID++
	id := h.nextID
	sub := &subscriber{filter: filter, messages: make(chan Message, subscriberBuffer)}
	h.subscribers[id] = sub

	return sub.messages, func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		if existing, found := h.subscribers[id]; found {
			delete(h.subscribers, id)
			close(existing.messages)
		}
	}
}

func (h *Hub) Publish(event string, targetID string, payload any) {
	encoded, err := json.Marshal(payload)
	if err != nil {
		return
	}

	message := Message{Event: event, Data: encoded}

	h.mu.RLock()
	defer h.mu.RUnlock()

	for _, sub := range h.subscribers {
		if sub.filter.TargetID != "" && sub.filter.TargetID != targetID {
			continue
		}

		select {
		case sub.messages <- message:
		default:
			h.dropped.Add(1)
		}
	}
}

func (h *Hub) Subscribers() int {
	h.mu.RLock()
	defer h.mu.RUnlock()
	return len(h.subscribers)
}

func (h *Hub) Dropped() uint64 {
	return h.dropped.Load()
}
