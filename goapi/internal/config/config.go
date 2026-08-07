package config

import (
	"errors"
	"log/slog"
	"os"
	"strconv"
	"strings"
	"time"
)

type Config struct {
	Port                int
	DatabaseURL         string
	ProxyTimeout        time.Duration
	StreamIdleTimeout   time.Duration
	TracesKeptPerTarget int
	RetentionInterval   time.Duration
	MaxCapturedBytes    int
	MaxRequestBytes     int
	MaxFramesPerTrace   int
	AllowPrivateTargets bool
	APIKey              string
	CORSOrigins         []string
	ShutdownTimeout     time.Duration
	RedactionKeys       []string
	RedactionPaths      []string
	LogLevel            slog.Level
}

var ErrMissingDatabaseURL = errors.New("DATABASE_URL is required")

func Load(lookup func(string) (string, bool)) (Config, error) {
	if lookup == nil {
		lookup = os.LookupEnv
	}

	cfg := Config{
		Port:                Int(lookup, "PORT", 3011, 1, 65535),
		DatabaseURL:         String(lookup, "DATABASE_URL", ""),
		ProxyTimeout:        Millis(lookup, "PROXY_TIMEOUT_MS", 10*time.Second),
		StreamIdleTimeout:   Millis(lookup, "STREAM_IDLE_TIMEOUT_MS", 5*time.Minute),
		TracesKeptPerTarget: Int(lookup, "TRACES_KEPT_PER_TARGET", 200, 0, 1_000_000),
		RetentionInterval:   Millis(lookup, "RETENTION_SWEEP_INTERVAL_MS", 5*time.Minute),
		MaxCapturedBytes:    Int(lookup, "MAX_CAPTURED_BYTES", 1<<20, 1024, 64<<20),
		MaxRequestBytes:     Int(lookup, "MAX_REQUEST_BYTES", 8<<20, 1024, 128<<20),
		MaxFramesPerTrace:   Int(lookup, "MAX_FRAMES_PER_TRACE", 500, 1, 100_000),
		AllowPrivateTargets: Bool(lookup, "ALLOW_PRIVATE_TARGETS", false),
		APIKey:              String(lookup, "API_KEY", ""),
		CORSOrigins:         listOrDefault(List(lookup, "CORS_ORIGINS"), []string{"*"}),
		ShutdownTimeout:     Millis(lookup, "SHUTDOWN_TIMEOUT_MS", 15*time.Second),
		RedactionKeys:       List(lookup, "REDACT_KEYS"),
		RedactionPaths:      List(lookup, "REDACT_PATHS"),
		LogLevel:            Level(lookup, "LOG_LEVEL", slog.LevelInfo),
	}

	if cfg.DatabaseURL == "" {
		return Config{}, ErrMissingDatabaseURL
	}

	return cfg, nil
}

func String(lookup func(string) (string, bool), key, fallback string) string {
	value, ok := lookup(key)
	if !ok {
		return fallback
	}
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return fallback
	}
	return trimmed
}

func Int(lookup func(string) (string, bool), key string, fallback, min, max int) int {
	raw, ok := lookup(key)
	if !ok {
		return fallback
	}
	parsed, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || parsed < min || parsed > max {
		return fallback
	}
	return parsed
}

func Bool(lookup func(string) (string, bool), key string, fallback bool) bool {
	raw, ok := lookup(key)
	if !ok {
		return fallback
	}
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "1", "true", "yes", "on":
		return true
	case "0", "false", "no", "off":
		return false
	default:
		return fallback
	}
}

func List(lookup func(string) (string, bool), key string) []string {
	raw, ok := lookup(key)
	if !ok {
		return nil
	}

	var items []string
	for _, part := range strings.Split(raw, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			items = append(items, trimmed)
		}
	}
	return items
}

func Millis(lookup func(string) (string, bool), key string, fallback time.Duration) time.Duration {
	raw, ok := lookup(key)
	if !ok {
		return fallback
	}
	parsed, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || parsed <= 0 {
		return fallback
	}
	return time.Duration(parsed) * time.Millisecond
}

func Level(lookup func(string) (string, bool), key string, fallback slog.Level) slog.Level {
	raw, ok := lookup(key)
	if !ok {
		return fallback
	}
	var level slog.Level
	if err := level.UnmarshalText([]byte(strings.TrimSpace(raw))); err != nil {
		return fallback
	}
	return level
}

func listOrDefault(values, fallback []string) []string {
	if len(values) == 0 {
		return fallback
	}
	return values
}
