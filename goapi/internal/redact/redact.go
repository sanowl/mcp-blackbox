package redact

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"strconv"
	"strings"
	"unicode"
)

const Placeholder = "[redacted]"

const maxDepth = 32

var DefaultKeys = []string{
	"authorization",
	"cookie",
	"setcookie",
	"password",
	"passwd",
	"secret",
	"clientsecret",
	"token",
	"accesstoken",
	"refreshtoken",
	"idtoken",
	"sessiontoken",
	"apikey",
	"apisecret",
	"privatekey",
	"credentials",
}

type Redactor struct {
	keys        map[string]struct{}
	paths       [][]string
	placeholder string
}

func New(extraKeys, paths []string) *Redactor {
	keys := make(map[string]struct{}, len(DefaultKeys)+len(extraKeys))
	for _, key := range append(append([]string{}, DefaultKeys...), extraKeys...) {
		keys[NormalizeKey(key)] = struct{}{}
	}

	patterns := make([][]string, 0, len(paths))
	for _, path := range paths {
		if trimmed := strings.TrimSpace(path); trimmed != "" {
			patterns = append(patterns, strings.Split(trimmed, "."))
		}
	}

	return &Redactor{keys: keys, paths: patterns, placeholder: Placeholder}
}

func (r *Redactor) Body(raw json.RawMessage) json.RawMessage {
	if len(bytes.TrimSpace(raw)) == 0 {
		return raw
	}

	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()

	var out bytes.Buffer
	if err := r.writeValue(decoder, &out, nil, 0); err != nil {
		return raw
	}
	return json.RawMessage(out.Bytes())
}

func (r *Redactor) Headers(headers map[string]string) map[string]string {
	out := make(map[string]string, len(headers))
	for name, value := range headers {
		if r.sensitiveKey(name) {
			out[name] = r.placeholder
			continue
		}
		out[name] = value
	}
	return out
}

func (r *Redactor) writeValue(decoder *json.Decoder, out *bytes.Buffer, path []string, depth int) error {
	if depth > maxDepth {
		return r.copyRaw(decoder, out)
	}

	token, err := decoder.Token()
	if err != nil {
		return err
	}

	delim, isDelim := token.(json.Delim)
	if !isDelim {
		return writeScalar(out, token)
	}

	switch delim {
	case '{':
		return r.writeObject(decoder, out, path, depth)
	case '[':
		return r.writeArray(decoder, out, path, depth)
	default:
		return errors.New("redact: unexpected delimiter")
	}
}

func (r *Redactor) writeObject(decoder *json.Decoder, out *bytes.Buffer, path []string, depth int) error {
	out.WriteByte('{')

	for index := 0; ; index++ {
		token, err := decoder.Token()
		if err != nil {
			return err
		}
		if delim, ok := token.(json.Delim); ok && delim == '}' {
			out.WriteByte('}')
			return nil
		}

		key, ok := token.(string)
		if !ok {
			return errors.New("redact: expected object key")
		}

		if index > 0 {
			out.WriteByte(',')
		}
		if err := writeScalar(out, key); err != nil {
			return err
		}
		out.WriteByte(':')

		childPath := appendPath(path, key)
		if r.sensitiveKey(key) || r.sensitivePath(childPath) {
			if err := skipValue(decoder); err != nil {
				return err
			}
			if err := writeScalar(out, r.placeholder); err != nil {
				return err
			}
			continue
		}

		if err := r.writeValue(decoder, out, childPath, depth+1); err != nil {
			return err
		}
	}
}

func (r *Redactor) writeArray(decoder *json.Decoder, out *bytes.Buffer, path []string, depth int) error {
	out.WriteByte('[')

	for index := 0; ; index++ {
		if !decoder.More() {
			if _, err := decoder.Token(); err != nil {
				return err
			}
			out.WriteByte(']')
			return nil
		}

		if index > 0 {
			out.WriteByte(',')
		}

		childPath := appendPath(path, strconv.Itoa(index))
		if r.sensitivePath(childPath) {
			if err := skipValue(decoder); err != nil {
				return err
			}
			if err := writeScalar(out, r.placeholder); err != nil {
				return err
			}
			continue
		}

		if err := r.writeValue(decoder, out, childPath, depth+1); err != nil {
			return err
		}
	}
}

func (r *Redactor) copyRaw(decoder *json.Decoder, out *bytes.Buffer) error {
	var raw json.RawMessage
	if err := decoder.Decode(&raw); err != nil {
		return err
	}
	out.Write(raw)
	return nil
}

func (r *Redactor) sensitiveKey(key string) bool {
	_, found := r.keys[NormalizeKey(key)]
	return found
}

func (r *Redactor) sensitivePath(path []string) bool {
	for _, pattern := range r.paths {
		if MatchPath(path, pattern) {
			return true
		}
	}
	return false
}

func NormalizeKey(key string) string {
	var builder strings.Builder
	builder.Grow(len(key))
	for _, char := range strings.ToLower(key) {
		if unicode.IsLetter(char) || unicode.IsDigit(char) {
			builder.WriteRune(char)
		}
	}
	return builder.String()
}

func MatchPath(path, pattern []string) bool {
	if len(pattern) == 0 {
		return len(path) == 0
	}

	if pattern[0] == "**" {
		for i := 0; i <= len(path); i++ {
			if MatchPath(path[i:], pattern[1:]) {
				return true
			}
		}
		return false
	}

	if len(path) == 0 || (pattern[0] != "*" && pattern[0] != path[0]) {
		return false
	}

	return MatchPath(path[1:], pattern[1:])
}

func skipValue(decoder *json.Decoder) error {
	var raw json.RawMessage
	if err := decoder.Decode(&raw); err != nil && !errors.Is(err, io.EOF) {
		return err
	}
	return nil
}

func writeScalar(out *bytes.Buffer, value any) error {
	if number, ok := value.(json.Number); ok {
		out.WriteString(number.String())
		return nil
	}

	encoded, err := json.Marshal(value)
	if err != nil {
		return err
	}
	out.Write(encoded)
	return nil
}

func appendPath(path []string, segment string) []string {
	extended := make([]string, len(path)+1)
	copy(extended, path)
	extended[len(path)] = segment
	return extended
}
