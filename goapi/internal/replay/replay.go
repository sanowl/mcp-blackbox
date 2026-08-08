package replay

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/sanowl/mcp-blackbox/goapi/internal/httpclient"
	"github.com/sanowl/mcp-blackbox/goapi/internal/jsondiff"
	"github.com/sanowl/mcp-blackbox/goapi/internal/jsonrpc"
	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
	"github.com/sanowl/mcp-blackbox/goapi/internal/proxy"
	"github.com/sanowl/mcp-blackbox/goapi/internal/redact"
	"github.com/sanowl/mcp-blackbox/goapi/internal/safeurl"
	"github.com/sanowl/mcp-blackbox/goapi/internal/sse"
)

const (
	maxCapturedBytes = 1 << 20
	maxDiffEntries   = 200
)

var ErrNotReplayable = errors.New("only recorded POST calls carrying a body can be replayed")

type Replay = model.Replay

type Options struct {
	TargetURL string
	Headers   map[string]string
}

type Config struct {
	Timeout             time.Duration
	AllowPrivateTargets bool
}

type Runner struct {
	client   *http.Client
	redactor *redact.Redactor
	config   Config
}

func NewRunner(redactor *redact.Redactor, config Config) *Runner {
	return &Runner{
		client: httpclient.New(httpclient.Options{
			ResponseHeaderTimeout: config.Timeout,
			AllowPrivateTargets:   config.AllowPrivateTargets,
		}),
		redactor: redactor,
		config:   config,
	}
}

func (r *Runner) Run(ctx context.Context, trace model.Trace, target model.Target, options Options) (Replay, error) {
	body, err := requestBody(trace)
	if err != nil {
		return Replay{}, err
	}

	destination := target.TargetURL
	if override := strings.TrimSpace(options.TargetURL); override != "" {
		validated, err := safeurl.Validate(override, r.config.AllowPrivateTargets)
		if err != nil {
			return Replay{}, err
		}
		destination = validated
	}

	result := Replay{
		ID:            uuid.NewString(),
		SourceTraceID: trace.ID,
		TargetID:      trace.TargetID,
		TargetURL:     destination,
		CreatedAt:     time.Now().UTC(),
		Diff:          []jsondiff.Entry{},
	}

	started := time.Now()

	request, err := http.NewRequestWithContext(ctx, http.MethodPost, destination, bytes.NewReader(body))
	if err != nil {
		return Replay{}, fmt.Errorf("build request: %w", err)
	}

	request.Header = replayHeaders(options.Headers)
	request.ContentLength = int64(len(body))

	response, err := r.client.Do(request)
	if err != nil {
		result.Status = model.StatusError
		result.LatencyMs = int(time.Since(started).Milliseconds())
		detail := describeError(err)
		result.ErrorDetail = &detail
		result.DiffSummary = jsondiff.Summary{Identical: false}
		return r.withDelta(result, trace), nil
	}
	defer response.Body.Close()

	captured, readErr := io.ReadAll(io.LimitReader(response.Body, maxCapturedBytes))
	result.LatencyMs = int(time.Since(started).Milliseconds())
	result.HTTPStatus = &response.StatusCode

	value, raw := decodeResponse(captured, response.Header.Get("Content-Type"))
	result.ResponseBody = r.redactor.Body(raw)

	facts := jsonrpc.DecodeResponse(value)
	comparable, _ := jsonrpc.Decode(result.ResponseBody)
	classification := proxy.Classify(proxy.ClassifyInput{
		StreamError:     streamError(readErr),
		HTTPStatus:      result.HTTPStatus,
		HasRPCError:     facts.ErrorCode != nil || facts.ErrorMessage != "",
		RPCErrorMessage: facts.ErrorMessage,
	})

	result.Status = classification.Status
	if classification.ErrorDetail != "" {
		detail := classification.ErrorDetail
		result.ErrorDetail = &detail
	}

	recorded, _ := jsonrpc.Decode(trace.ResponseBody)
	comparison := jsondiff.Compare(recorded, comparable, maxDiffEntries)
	result.Diff = comparison.Entries
	result.DiffSummary = comparison.Summary

	return r.withDelta(result, trace), nil
}

func (r *Runner) withDelta(result Replay, trace model.Trace) Replay {
	delta := result.LatencyMs - trace.LatencyMs
	result.LatencyDeltaMs = &delta
	return result
}

func requestBody(trace model.Trace) ([]byte, error) {
	if trace.HTTPMethod != "" && !strings.EqualFold(trace.HTTPMethod, http.MethodPost) {
		return nil, ErrNotReplayable
	}
	if len(bytes.TrimSpace(trace.RequestBody)) == 0 {
		return nil, ErrNotReplayable
	}

	value, ok := jsonrpc.Decode(trace.RequestBody)
	if !ok || len(jsonrpc.Messages(value)) == 0 {
		return nil, ErrNotReplayable
	}

	return trace.RequestBody, nil
}

func replayHeaders(supplied map[string]string) http.Header {
	headers := http.Header{}
	headers.Set("Content-Type", "application/json")
	headers.Set("Accept", "application/json, text/event-stream")

	for name, value := range supplied {
		if strings.TrimSpace(value) == "" {
			continue
		}
		headers.Set(name, value)
	}

	return headers
}

func decodeResponse(raw []byte, contentType string) (any, json.RawMessage) {
	if sse.IsEventStream(contentType) {
		frames := sse.ParseFrames(raw)
		values := sse.Values(frames)

		switch len(values) {
		case 0:
		case 1:
			encoded, _ := json.Marshal(values[0])
			return values[0], encoded
		default:
			encoded, _ := json.Marshal(values)
			return values, encoded
		}
	}

	trimmed := bytes.TrimSpace(raw)
	if len(trimmed) == 0 {
		return nil, nil
	}

	if value, ok := jsonrpc.Decode(trimmed); ok {
		var compacted bytes.Buffer
		if err := json.Compact(&compacted, trimmed); err == nil {
			return value, json.RawMessage(compacted.Bytes())
		}
		return value, json.RawMessage(trimmed)
	}

	encoded, err := json.Marshal(string(raw))
	if err != nil {
		return nil, nil
	}
	return nil, json.RawMessage(encoded)
}

func streamError(err error) string {
	if err == nil || errors.Is(err, io.EOF) {
		return ""
	}
	return "Response read failed: " + err.Error()
}

func describeError(err error) string {
	if errors.Is(err, httpclient.ErrBlockedAddress) {
		return "Target resolves to a blocked private address"
	}
	return "Replay request failed: " + err.Error()
}
