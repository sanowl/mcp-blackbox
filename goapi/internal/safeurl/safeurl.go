package safeurl

import (
	"errors"
	"fmt"
	"net"
	"net/netip"
	"net/url"
	"strings"
)

var localNames = []string{"localhost", "metadata", "metadata.google.internal"}

var localSuffixes = []string{".local", ".localhost", ".internal", ".home.arpa"}

var reservedV4 = []netip.Prefix{
	netip.MustParsePrefix("0.0.0.0/8"),
	netip.MustParsePrefix("100.64.0.0/10"),
	netip.MustParsePrefix("198.18.0.0/15"),
}

type Error struct {
	Reason  string
	Private bool
}

func (e *Error) Error() string {
	return e.Reason
}

func IsPrivateTarget(err error) bool {
	var typed *Error
	return errors.As(err, &typed) && typed.Private
}

func Validate(raw string, allowPrivate bool) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", &Error{Reason: "A target URL is required"}
	}

	parsed, err := url.Parse(trimmed)
	if err != nil {
		return "", &Error{Reason: "Not a valid URL"}
	}

	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		if parsed.Scheme == "" {
			return "", &Error{Reason: "Not a valid URL"}
		}
		return "", &Error{Reason: fmt.Sprintf("Unsupported protocol %s", parsed.Scheme)}
	}

	if parsed.Host == "" {
		return "", &Error{Reason: "Not a valid URL"}
	}

	if parsed.User != nil {
		return "", &Error{Reason: "Credentials in the URL are not accepted"}
	}

	hostname := parsed.Hostname()
	if hostname == "" {
		return "", &Error{Reason: "Not a valid URL"}
	}

	if !allowPrivate && IsPrivateHost(hostname) {
		return "", &Error{
			Reason:  fmt.Sprintf("%s resolves to a private or local address", hostname),
			Private: true,
		}
	}

	return parsed.String(), nil
}

func IsPrivateHost(hostname string) bool {
	host := strings.ToLower(strings.Trim(hostname, "[]"))

	for _, name := range localNames {
		if host == name {
			return true
		}
	}

	for _, suffix := range localSuffixes {
		if strings.HasSuffix(host, suffix) {
			return true
		}
	}

	addr, err := netip.ParseAddr(host)
	if err != nil {
		return false
	}

	return IsPrivateAddr(addr)
}

func IsPrivateAddr(addr netip.Addr) bool {
	if addr.Is4In6() {
		addr = addr.Unmap()
	}

	switch {
	case !addr.IsValid(),
		addr.IsLoopback(),
		addr.IsUnspecified(),
		addr.IsPrivate(),
		addr.IsLinkLocalUnicast(),
		addr.IsLinkLocalMulticast(),
		addr.IsInterfaceLocalMulticast(),
		addr.IsMulticast():
		return true
	}

	if addr.Is4() {
		for _, prefix := range reservedV4 {
			if prefix.Contains(addr) {
				return true
			}
		}
	}

	return false
}

func IsPrivateNetworkAddress(address string) bool {
	host, _, err := net.SplitHostPort(address)
	if err != nil {
		host = address
	}

	addr, err := netip.ParseAddr(strings.Trim(host, "[]"))
	if err != nil {
		return false
	}

	return IsPrivateAddr(addr)
}
