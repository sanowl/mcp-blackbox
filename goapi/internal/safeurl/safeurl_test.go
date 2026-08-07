package safeurl

import "testing"

func TestValidateAcceptsPublicHTTPURLs(t *testing.T) {
	normalized, err := Validate("https://mcp.example.com/rpc", false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if normalized != "https://mcp.example.com/rpc" {
		t.Fatalf("normalized = %q", normalized)
	}
}

func TestValidateRejectsNonHTTPProtocols(t *testing.T) {
	for _, raw := range []string{"ftp://example.com", "file:///etc/passwd", "javascript:alert(1)"} {
		if _, err := Validate(raw, false); err == nil {
			t.Fatalf("expected %q to be rejected", raw)
		}
	}
}

func TestValidateRejectsGarbage(t *testing.T) {
	for _, raw := range []string{"", "   ", "not a url", "http://"} {
		if _, err := Validate(raw, false); err == nil {
			t.Fatalf("expected %q to be rejected", raw)
		}
	}
}

func TestValidateRejectsEmbeddedCredentials(t *testing.T) {
	if _, err := Validate("https://user:pass@example.com", false); err == nil {
		t.Fatal("expected credentials to be rejected")
	}
}

func TestValidateRejectsPrivateHostsUnlessAllowed(t *testing.T) {
	private := []string{
		"http://localhost:3000",
		"http://127.0.0.1:8080",
		"http://[::1]:8080",
		"http://10.0.0.5",
		"http://172.16.4.1",
		"http://192.168.1.10",
		"http://169.254.169.254/latest/meta-data",
		"http://metadata.google.internal/x",
		"http://100.64.0.1",
		"http://box.local",
		"http://0.0.0.0",
	}

	for _, raw := range private {
		if _, err := Validate(raw, false); err == nil {
			t.Fatalf("expected %q to be rejected", raw)
		}
		if _, err := Validate(raw, true); err != nil {
			t.Fatalf("expected %q to be allowed when private targets are enabled: %v", raw, err)
		}
	}
}

func TestValidateRejectsMappedIPv4Loopback(t *testing.T) {
	if _, err := Validate("http://[::ffff:127.0.0.1]", false); err == nil {
		t.Fatal("expected a mapped loopback address to be rejected")
	}
}

func TestIsPrivateHostLeavesPublicNamesAlone(t *testing.T) {
	for _, host := range []string{"example.com", "8.8.8.8", "2606:4700:4700::1111", "notlocal.example"} {
		if IsPrivateHost(host) {
			t.Fatalf("%q should not be treated as private", host)
		}
	}
}

func TestIsPrivateNetworkAddressInspectsDialTargets(t *testing.T) {
	if !IsPrivateNetworkAddress("127.0.0.1:8080") {
		t.Fatal("loopback dial target should be blocked")
	}
	if !IsPrivateNetworkAddress("[fd00::1]:443") {
		t.Fatal("unique local dial target should be blocked")
	}
	if IsPrivateNetworkAddress("93.184.216.34:443") {
		t.Fatal("public dial target should be allowed")
	}
}
