package config

import (
	"log/slog"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func lookupFrom(values map[string]string) func(string) (string, bool) {
	return func(key string) (string, bool) {
		value, found := values[key]
		return value, found
	}
}

func TestLoadRequiresADatabaseURL(t *testing.T) {
	if _, err := Load(lookupFrom(map[string]string{})); err != ErrMissingDatabaseURL {
		t.Fatalf("err = %v", err)
	}
}

func TestLoadAppliesDefaults(t *testing.T) {
	settings, err := Load(lookupFrom(map[string]string{"DATABASE_URL": "postgres://localhost/db"}))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if settings.Port != 3011 {
		t.Fatalf("port = %d", settings.Port)
	}
	if settings.ProxyTimeout != 10*time.Second {
		t.Fatalf("proxyTimeout = %s", settings.ProxyTimeout)
	}
	if settings.TracesKeptPerTarget != 200 {
		t.Fatalf("tracesKeptPerTarget = %d", settings.TracesKeptPerTarget)
	}
	if settings.RetentionInterval != 5*time.Minute {
		t.Fatalf("retentionInterval = %s", settings.RetentionInterval)
	}
	if len(settings.CORSOrigins) != 1 || settings.CORSOrigins[0] != "*" {
		t.Fatalf("corsOrigins = %v", settings.CORSOrigins)
	}
	if settings.AllowPrivateTargets {
		t.Fatal("private targets should be off by default")
	}
}

func TestLoadReadsOverrides(t *testing.T) {
	settings, err := Load(lookupFrom(map[string]string{
		"DATABASE_URL":                "postgres://localhost/db",
		"PORT":                        "4000",
		"PROXY_TIMEOUT_MS":            "2500",
		"TRACES_KEPT_PER_TARGET":      "10",
		"RETENTION_SWEEP_INTERVAL_MS": "60000",
		"ALLOW_PRIVATE_TARGETS":       "yes",
		"CORS_ORIGINS":                "http://localhost:3000, https://app.example.com",
		"REDACT_KEYS":                 "customerRef",
		"LOG_LEVEL":                   "debug",
	}))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if settings.Port != 4000 {
		t.Fatalf("port = %d", settings.Port)
	}
	if settings.ProxyTimeout != 2500*time.Millisecond {
		t.Fatalf("proxyTimeout = %s", settings.ProxyTimeout)
	}
	if !settings.AllowPrivateTargets {
		t.Fatal("expected private targets to be enabled")
	}
	if len(settings.CORSOrigins) != 2 || settings.CORSOrigins[1] != "https://app.example.com" {
		t.Fatalf("corsOrigins = %v", settings.CORSOrigins)
	}
	if len(settings.RedactionKeys) != 1 || settings.RedactionKeys[0] != "customerRef" {
		t.Fatalf("redactionKeys = %v", settings.RedactionKeys)
	}
	if settings.LogLevel != slog.LevelDebug {
		t.Fatalf("logLevel = %s", settings.LogLevel)
	}
}

func TestLoadFallsBackOnUnusableValues(t *testing.T) {
	settings, err := Load(lookupFrom(map[string]string{
		"DATABASE_URL":     "postgres://localhost/db",
		"PORT":             "not-a-number",
		"PROXY_TIMEOUT_MS": "-5",
		"LOG_LEVEL":        "loud",
	}))
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if settings.Port != 3011 {
		t.Fatalf("port = %d", settings.Port)
	}
	if settings.ProxyTimeout != 10*time.Second {
		t.Fatalf("proxyTimeout = %s", settings.ProxyTimeout)
	}
	if settings.LogLevel != slog.LevelInfo {
		t.Fatalf("logLevel = %s", settings.LogLevel)
	}
}

func TestIntRejectsValuesOutsideTheAllowedRange(t *testing.T) {
	lookup := lookupFrom(map[string]string{"LOW": "0", "HIGH": "999999"})

	if got := Int(lookup, "LOW", 7, 1, 100); got != 7 {
		t.Fatalf("got %d", got)
	}
	if got := Int(lookup, "HIGH", 7, 1, 100); got != 7 {
		t.Fatalf("got %d", got)
	}
}

func TestBoolReadsCommonSpellings(t *testing.T) {
	lookup := lookupFrom(map[string]string{"A": "on", "B": "OFF", "C": "maybe"})

	if !Bool(lookup, "A", false) {
		t.Fatal("on should read as true")
	}
	if Bool(lookup, "B", true) {
		t.Fatal("OFF should read as false")
	}
	if !Bool(lookup, "C", true) {
		t.Fatal("an unparseable value should fall back")
	}
}

func TestLoadDotEnvDoesNotOverrideTheProcessEnvironment(t *testing.T) {
	directory := t.TempDir()
	path := filepath.Join(directory, ".env")

	contents := "# a comment\n\nexport PORT=9999\nDATABASE_URL='postgres://from-file/db'\nQUOTED=\"spaced value\"\nBROKEN\n"
	if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
		t.Fatalf("could not write env file: %v", err)
	}

	t.Setenv("PORT", "1234")

	if err := LoadDotEnv(path); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	if os.Getenv("PORT") != "1234" {
		t.Fatalf("PORT = %q", os.Getenv("PORT"))
	}
	if os.Getenv("DATABASE_URL") != "postgres://from-file/db" {
		t.Fatalf("DATABASE_URL = %q", os.Getenv("DATABASE_URL"))
	}
	if os.Getenv("QUOTED") != "spaced value" {
		t.Fatalf("QUOTED = %q", os.Getenv("QUOTED"))
	}

	os.Unsetenv("DATABASE_URL")
	os.Unsetenv("QUOTED")
}

func TestLoadDotEnvIgnoresAMissingFile(t *testing.T) {
	if err := LoadDotEnv(filepath.Join(t.TempDir(), "absent")); err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
}
