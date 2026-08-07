package safeurl

import (
	"net/url"
	"testing"
)

func FuzzValidateNeverAcceptsAPrivateHost(f *testing.F) {
	seeds := []string{
		"https://example.com",
		"http://127.0.0.1",
		"http://[::1]:8080",
		"http://169.254.169.254/latest/meta-data",
		"http://10.0.0.1",
		"http://192.168.0.1",
		"http://172.16.0.1",
		"http://100.64.0.1",
		"http://0.0.0.0",
		"http://[::ffff:127.0.0.1]",
		"http://localhost",
		"http://LOCALHOST",
		"http://box.local",
		"https://user:pass@example.com",
		"ftp://example.com",
		"not a url",
		"",
		"http://exa mple.com",
		"https://example.com:99999",
		"http://[fd00::1]",
	}

	for _, seed := range seeds {
		f.Add(seed)
	}

	f.Fuzz(func(t *testing.T, raw string) {
		normalized, err := Validate(raw, false)
		if err != nil {
			return
		}

		parsed, parseErr := url.Parse(normalized)
		if parseErr != nil {
			t.Fatalf("accepted %q but it does not reparse: %v", raw, parseErr)
		}

		if parsed.Scheme != "http" && parsed.Scheme != "https" {
			t.Fatalf("accepted a %q URL: %q", parsed.Scheme, raw)
		}
		if parsed.User != nil {
			t.Fatalf("accepted embedded credentials: %q", raw)
		}
		if IsPrivateHost(parsed.Hostname()) {
			t.Fatalf("accepted a private host: %q resolved from %q", parsed.Hostname(), raw)
		}
	})
}

func FuzzIsPrivateHostDoesNotPanic(f *testing.F) {
	for _, seed := range []string{"", ":", "[", "]", "::", "1.2.3.4.5", "999.999.999.999", "::ffff:", "%%%"} {
		f.Add(seed)
	}

	f.Fuzz(func(t *testing.T, host string) {
		if IsPrivateHost(host) != IsPrivateHost(host) {
			t.Fatalf("IsPrivateHost is not deterministic for %q", host)
		}
	})
}
