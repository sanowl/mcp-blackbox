package httpclient

import (
	"errors"
	"net"
	"net/http"
	"syscall"
	"time"

	"github.com/sanowl/mcp-blackbox/goapi/internal/safeurl"
)

var ErrBlockedAddress = errors.New("target resolves to a blocked address")

const (
	dialTimeout      = 10 * time.Second
	tlsHandshakeTime = 10 * time.Second
)

type Options struct {
	ResponseHeaderTimeout time.Duration
	AllowPrivateTargets   bool
	FollowRedirects       bool
}

func New(options Options) *http.Client {
	dialer := &net.Dialer{Timeout: dialTimeout, KeepAlive: 30 * time.Second}

	if !options.AllowPrivateTargets {
		dialer.Control = func(network, address string, _ syscall.RawConn) error {
			if safeurl.IsPrivateNetworkAddress(address) {
				return ErrBlockedAddress
			}
			return nil
		}
	}

	transport := &http.Transport{
		DialContext:           dialer.DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          100,
		MaxIdleConnsPerHost:   16,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   tlsHandshakeTime,
		ExpectContinueTimeout: time.Second,
		ResponseHeaderTimeout: options.ResponseHeaderTimeout,
	}

	client := &http.Client{Transport: transport}
	if !options.FollowRedirects {
		client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	}

	return client
}
