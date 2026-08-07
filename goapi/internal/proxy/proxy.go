package proxy

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/url"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"

	"github.com/sanowl/mcp-blackbox/goapi/internal/events"
	"github.com/sanowl/mcp-blackbox/goapi/internal/fingerprint"
	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonrpc"
	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
	"github.com/sanowl/mcp-blackbox/goapi/internal/redact"
	"github.com/sanowl/mcp-blackbox/goapi/internal/safeurl"
	"github.com/sanowl/mcp-blackbox/goapi/internal/sse"
	"github.com/sanowl/mcp-blackbox/goapi/internal/store"
)

const (
	EventTraceRecorded = "trace:new"

	copyBufferSize   = 32 * 1024
	dialTimeout      = 10 * time.Second
	tlsHandshakeTime = 10 * time.Second
)

var ErrBlockedAddress = errors.New("target resolves to a blocked address")

type TargetStore interface {
	GetTarget(ctx context.Context, id string) (model.Target, error)
}

type TraceStore interface {
	InsertTrace(ctx context.Context, trace *model.Trace) error
}

type Config struct {
	Timeout             time.Duration
	StreamIdleTimeout   time.Duration
	MaxCapturedBytes    int
	MaxRequestBytes     int
	MaxFrames           int
	AllowPrivateTargets bool
}

type Handler struct {
	targets  TargetStore
	traces   TraceStore
	hub      *events.Hub
	redactor *redact.Redactor
	client   *http.Client
	config   Config
	logger   *slog.Logger
}

func New(
	targets TargetStore,
	traces TraceStore,
	hub *events.Hub,
	redactor *redact.Redactor,
	config Config,
	logger *slog.Logger,
) *Handler {
	dialer := &net.Dialer{Timeout: dialTimeout, KeepAlive: 30 * time.Second}
	if !config.AllowPrivateTargets {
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
		ResponseHeaderTimeout: config.Timeout,
	}

	return &Handler{
		targets:  targets,
		traces:   traces,
		hub:      hub,
		redactor: redactor,
		client: &http.Client{
			Transport:     transport,
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
		config: config,
		logger: logger,
	}
}

func (h *Handler) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	target, err := h.targets.GetTarget(r.Context(), r.PathValue("targetId"))
	if err != nil {
		if errors.Is(err, store.ErrNotFound) {
			writeRPCError(w, http.StatusNotFound, -32004, "Target not found")
			return
		}
		h.logger.Error("target lookup failed", "error", err)
		writeRPCError(w, http.StatusInternalServerError, -32603, "Target lookup failed")
		return
	}

	h.relay(w, r, target)
}

func (h *Handler) relay(w http.ResponseWriter, r *http.Request, target model.Target) {
	started := time.Now()

	requestBytes, ok := h.readRequestBody(w, r)
	if !ok {
		return
	}

	upstream, err := upstreamURL(target.TargetURL, r.PathValue("path"), r.URL.RawQuery)
	if err != nil {
		writeRPCError(w, http.StatusBadRequest, -32602, "Target URL is not usable: "+err.Error())
		return
	}

	requestValue, requestRaw := decodePayload(requestBytes)
	requestFacts := jsonrpc.DecodeRequest(requestValue)

	entry := &entry{
		target:          target,
		httpMethod:      r.Method,
		requestRaw:      requestRaw,
		requestHeaders:  FlattenHeaders(r.Header),
		requestFacts:    requestFacts,
		sessionID:       r.Header.Get("Mcp-Session-Id"),
		protocolVersion: firstNonEmpty(r.Header.Get("Mcp-Protocol-Version"), jsonrpc.ProtocolVersion(requestValue)),
	}

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	request, err := http.NewRequestWithContext(ctx, r.Method, upstream, requestReader(requestBytes))
	if err != nil {
		writeRPCError(w, http.StatusBadRequest, -32602, "Could not build upstream request")
		return
	}

	request.Header = BuildForwardHeaders(r.Header, len(requestBytes) > 0)
	request.ContentLength = int64(len(requestBytes))

	response, err := h.client.Do(request)
	if err != nil {
		detail := describeRequestError(ctx, err)
		entry.latency = time.Since(started)
		entry.requestError = detail
		h.record(r, entry)
		writeRPCError(w, http.StatusBadGateway, -32000, detail)
		return
	}
	defer response.Body.Close()

	entry.ttfb = time.Since(started)
	entry.httpStatus = &response.StatusCode
	entry.responseHeaders = FlattenHeaders(response.Header)
	entry.sessionID = firstNonEmpty(response.Header.Get("Mcp-Session-Id"), entry.sessionID)

	contentType := response.Header.Get("Content-Type")

	relayed := PickRelayedHeaders(response.Header)
	for name, values := range relayed {
		w.Header()[name] = values
	}
	w.WriteHeader(response.StatusCode)

	captured, marks, streamErr := h.stream(w, response.Body, cancel)

	entry.latency = time.Since(started)
	entry.streamError = streamErr
	entry.payload = decodeResponsePayload(captured.Bytes(), contentType, marks, h.config.MaxFrames)
	entry.captureTruncated = captured.truncated

	h.record(r, entry)
}

func (h *Handler) stream(w http.ResponseWriter, body io.Reader, cancel context.CancelFunc) (*capture, []sse.ChunkMark, string) {
	captured := newCapture(h.config.MaxCapturedBytes)
	marks := make([]sse.ChunkMark, 0, 8)
	controller := http.NewResponseController(w)
	started := time.Now()

	idle := time.AfterFunc(h.config.StreamIdleTimeout, cancel)
	defer idle.Stop()

	buffer := make([]byte, copyBufferSize)
	offset := 0

	for {
		idle.Reset(h.config.StreamIdleTimeout)

		read, err := body.Read(buffer)
		if read > 0 {
			chunk := buffer[:read]
			offset += read
			captured.Write(chunk)
			marks = append(marks, sse.ChunkMark{AtMs: int(time.Since(started).Milliseconds()), EndOffset: offset})

			if _, writeErr := w.Write(chunk); writeErr != nil {
				return captured, marks, "Client disconnected: " + writeErr.Error()
			}
			_ = controller.Flush()
		}

		if err != nil {
			if errors.Is(err, io.EOF) {
				return captured, marks, ""
			}
			return captured, marks, "Stream interrupted: " + err.Error()
		}
	}
}

func (h *Handler) readRequestBody(w http.ResponseWriter, r *http.Request) ([]byte, bool) {
	if r.Method != http.MethodPost && r.Method != http.MethodPut && r.Method != http.MethodPatch {
		return nil, true
	}

	limited := http.MaxBytesReader(w, r.Body, int64(h.config.MaxRequestBytes))
	body, err := io.ReadAll(limited)
	if err != nil {
		writeRPCError(w, http.StatusRequestEntityTooLarge, -32600, "Request body is too large")
		return nil, false
	}

	return body, true
}

func (h *Handler) record(r *http.Request, entry *entry) {
	trace := entry.trace(h.redactor)

	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 10*time.Second)
	defer cancel()

	if err := h.traces.InsertTrace(ctx, trace); err != nil {
		h.logger.Error("could not record trace", "targetId", entry.target.ID, "error", err)
		return
	}

	h.hub.Publish(EventTraceRecorded, trace.TargetID, trace)
}

type entry struct {
	target           model.Target
	httpMethod       string
	requestRaw       json.RawMessage
	requestHeaders   map[string]string
	responseHeaders  map[string]string
	requestFacts     jsonrpc.RequestFacts
	payload          payload
	httpStatus       *int
	latency          time.Duration
	ttfb             time.Duration
	requestError     string
	streamError      string
	sessionID        string
	protocolVersion  string
	captureTruncated bool
}

func (e *entry) trace(redactor *redact.Redactor) *model.Trace {
	responseFacts := jsonrpc.DecodeResponse(e.payload.Value)

	classification := Classify(ClassifyInput{
		RequestError:    e.requestError,
		StreamError:     e.streamError,
		HTTPStatus:      e.httpStatus,
		HasRPCError:     responseFacts.ErrorCode != nil || responseFacts.ErrorMessage != "",
		RPCErrorMessage: responseFacts.ErrorMessage,
	})

	trace := &model.Trace{
		TargetID:        e.target.ID,
		HTTPMethod:      e.httpMethod,
		RequestBody:     sanitizeJSON(redactor.Body(e.requestRaw)),
		ResponseBody:    sanitizeJSON(redactor.Body(e.payload.Raw)),
		RequestHeaders:  encodeHeaders(redactor.Headers(e.requestHeaders)),
		ResponseHeaders: encodeHeaders(redactor.Headers(e.responseHeaders)),
		Status:          classification.Status,
		HTTPStatus:      e.httpStatus,
		LatencyMs:       int(e.latency.Milliseconds()),
		Pinned:          classification.Status == model.StatusError,
		ToolFailed:      responseFacts.ToolFailed,
		IsNotification:  e.requestFacts.IsNotification,
		BatchSize:       e.requestFacts.BatchSize,
		IsStream:        e.payload.IsStream,
		ErrorCode:       responseFacts.ErrorCode,
		Truncated:       e.captureTruncated || e.payload.Truncated,
	}

	if e.ttfb > 0 {
		ttfb := int(e.ttfb.Milliseconds())
		trace.TTFBMs = &ttfb
	}

	trace.ErrorDetail = optional(classification.ErrorDetail)
	trace.RPCMethod = optional(e.requestFacts.Method)
	trace.RPCID = optional(firstNonEmpty(e.requestFacts.ID, firstOf(responseFacts.IDs)))
	trace.ToolName = optional(e.requestFacts.ToolName)
	trace.SessionID = optional(e.sessionID)
	trace.ProtocolVersion = optional(firstNonEmpty(e.protocolVersion, jsonrpc.ProtocolVersion(e.payload.Value)))

	if len(e.payload.Frames) > 0 {
		if encoded, err := json.Marshal(e.payload.Frames); err == nil {
			trace.Frames = encoded
		}
	}

	if classification.Status == model.StatusError {
		signature := fingerprint.Of(fingerprint.Input{
			RPCMethod:   e.requestFacts.Method,
			ToolName:    e.requestFacts.ToolName,
			ErrorCode:   responseFacts.ErrorCode,
			HTTPStatus:  e.httpStatus,
			ErrorDetail: classification.ErrorDetail,
		})
		trace.FingerprintHash = &signature.Hash
	}

	trace.SearchText = optional(buildSearchText(
		e.requestFacts.Method,
		e.requestFacts.ToolName,
		e.sessionID,
		classification.ErrorDetail,
		string(trace.RequestBody),
		string(trace.ResponseBody),
	))

	return trace
}

func upstreamURL(base, subPath, rawQuery string) (string, error) {
	parsed, err := url.Parse(base)
	if err != nil {
		return "", err
	}

	if subPath != "" {
		parsed = parsed.JoinPath(subPath)
	}

	if rawQuery != "" {
		if parsed.RawQuery == "" {
			parsed.RawQuery = rawQuery
		} else {
			parsed.RawQuery += "&" + rawQuery
		}
	}

	return parsed.String(), nil
}

func requestReader(body []byte) io.Reader {
	if len(body) == 0 {
		return nil
	}
	return bytes.NewReader(body)
}

func describeRequestError(ctx context.Context, err error) string {
	if errors.Is(err, ErrBlockedAddress) {
		return "Target resolves to a blocked private address"
	}
	if errors.Is(err, context.Canceled) && ctx.Err() != nil {
		return "Request cancelled before the target responded"
	}

	var netErr net.Error
	if errors.As(err, &netErr) && netErr.Timeout() {
		return "Timed out"
	}

	var urlErr *url.Error
	if errors.As(err, &urlErr) && urlErr.Timeout() {
		return "Timed out"
	}
	if errors.As(err, &urlErr) {
		return "Proxy request failed: " + urlErr.Err.Error()
	}

	return "Proxy request failed: " + err.Error()
}

func encodeHeaders(headers map[string]string) json.RawMessage {
	if len(headers) == 0 {
		return nil
	}

	encoded, err := json.Marshal(headers)
	if err != nil {
		return nil
	}
	return encoded
}

func sanitizeJSON(raw json.RawMessage) json.RawMessage {
	if len(raw) == 0 || utf8.Valid(raw) {
		return raw
	}
	return json.RawMessage(bytes.ToValidUTF8(raw, nil))
}

func writeRPCError(w http.ResponseWriter, status, code int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)

	body := map[string]any{
		"jsonrpc": "2.0",
		"id":      nil,
		"error":   map[string]any{"code": code, "message": message},
	}
	_ = json.NewEncoder(w).Encode(body)
}

func optional(value string) *string {
	if strings.TrimSpace(value) == "" {
		return nil
	}
	return &value
}

func firstNonEmpty(values ...string) string {
	for _, value := range values {
		if value != "" {
			return value
		}
	}
	return ""
}

func firstOf(values []string) string {
	if len(values) == 0 {
		return ""
	}
	return values[0]
}
