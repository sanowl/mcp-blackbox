package fingerprint

import (
	"crypto/sha256"
	"encoding/hex"
	"regexp"
	"strconv"
	"strings"
)

const (
	maxNormalizedRunes = 300
	maxTitleRunes      = 200
	hashRunes          = 16
)

type Input struct {
	RPCMethod   string
	ToolName    string
	ErrorCode   *int
	HTTPStatus  *int
	ErrorDetail string
}

type Fingerprint struct {
	Hash       string `json:"hash"`
	Title      string `json:"title"`
	Normalized string `json:"normalized"`
}

type rule struct {
	pattern     *regexp.Regexp
	replacement string
}

var rules = []rule{
	{regexp.MustCompile(`(?i)\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b`), "<uuid>"},
	{regexp.MustCompile(`\b[\w.+-]+@[\w-]+\.[\w.-]+\b`), "<email>"},
	{regexp.MustCompile(`(?i)\b[a-z][a-z0-9+.-]*://\S+`), "<url>"},
	{regexp.MustCompile(`\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}\S*`), "<timestamp>"},
	{regexp.MustCompile(`(?i)\b0x[0-9a-f]+\b`), "<hex>"},
	{regexp.MustCompile(`(?i)\b[0-9a-f]{8,}\b`), "<hex>"},
	{regexp.MustCompile(`"[^"]*"`), `"<str>"`},
	{regexp.MustCompile(`'[^']*'`), "'<str>'"},
	{regexp.MustCompile(`\d+(?:\.\d+)?`), "<n>"},
}

var whitespace = regexp.MustCompile(`\s+`)

func Normalize(message string) string {
	out := message
	for _, r := range rules {
		out = r.pattern.ReplaceAllString(out, r.replacement)
	}
	return truncate(strings.TrimSpace(whitespace.ReplaceAllString(out, " ")), maxNormalizedRunes)
}

func Of(input Input) Fingerprint {
	normalized := Normalize(input.ErrorDetail)

	parts := []string{
		input.RPCMethod,
		input.ToolName,
		optionalInt(input.ErrorCode),
		optionalInt(input.HTTPStatus),
		normalized,
	}

	sum := sha256.Sum256([]byte(strings.Join(parts, " ")))

	return Fingerprint{
		Hash:       hex.EncodeToString(sum[:])[:hashRunes],
		Title:      title(input, normalized),
		Normalized: normalized,
	}
}

func title(input Input, normalized string) string {
	subject := input.ToolName
	if subject == "" {
		subject = input.RPCMethod
	}
	if subject == "" && input.HTTPStatus != nil {
		subject = "HTTP " + strconv.Itoa(*input.HTTPStatus)
	}
	if subject == "" {
		subject = "request"
	}

	code := ""
	if input.ErrorCode != nil {
		code = " (" + strconv.Itoa(*input.ErrorCode) + ")"
	}

	detail := normalized
	if detail == "" {
		detail = "failed"
	}

	return truncate(subject+code+": "+detail, maxTitleRunes)
}

func optionalInt(value *int) string {
	if value == nil {
		return ""
	}
	return strconv.Itoa(*value)
}

func truncate(value string, limit int) string {
	runes := []rune(value)
	if len(runes) <= limit {
		return value
	}
	return string(runes[:limit])
}
