package jsonrpc

import (
	"bytes"
	"encoding/json"
	"strconv"
)

type Message map[string]any

func Decode(raw []byte) (any, bool) {
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil, false
	}

	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()

	var value any
	if err := decoder.Decode(&value); err != nil {
		return nil, false
	}
	return value, true
}

func Messages(value any) []Message {
	switch typed := value.(type) {
	case Message:
		return []Message{typed}
	case map[string]any:
		return []Message{Message(typed)}
	case []any:
		messages := make([]Message, 0, len(typed))
		for _, item := range typed {
			if record, ok := item.(map[string]any); ok {
				messages = append(messages, Message(record))
			}
		}
		return messages
	default:
		return nil
	}
}

func MessagesFromBytes(raw []byte) []Message {
	value, ok := Decode(raw)
	if !ok {
		return nil
	}
	return Messages(value)
}

func (m Message) Record(key string) (Message, bool) {
	record, ok := m[key].(map[string]any)
	if !ok {
		return nil, false
	}
	return Message(record), true
}

func (m Message) String(key string) (string, bool) {
	value, ok := m[key].(string)
	return value, ok
}

func (m Message) Int(key string) (int, bool) {
	switch typed := m[key].(type) {
	case json.Number:
		parsed, err := typed.Int64()
		if err != nil {
			return 0, false
		}
		return int(parsed), true
	case float64:
		return int(typed), true
	case int:
		return typed, true
	default:
		return 0, false
	}
}

func (m Message) Bool(key string) bool {
	value, _ := m[key].(bool)
	return value
}

func NormalizeID(value any) (string, bool) {
	switch typed := value.(type) {
	case string:
		return typed, true
	case json.Number:
		return typed.String(), true
	case float64:
		return strconv.FormatFloat(typed, 'f', -1, 64), true
	default:
		return "", false
	}
}
