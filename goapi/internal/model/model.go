package model

import (
	"encoding/json"
	"time"

	"github.com/sanowl/mcp-blackbox/goapi/internal/jsondiff"
)

type TraceStatus string

const (
	StatusOK    TraceStatus = "ok"
	StatusError TraceStatus = "error"
)

type Target struct {
	ID        string    `json:"id"`
	Name      string    `json:"name"`
	TargetURL string    `json:"targetUrl"`
	CreatedAt time.Time `json:"createdAt"`
}

type Trace struct {
	ID              string          `json:"id"`
	TargetID        string          `json:"targetId"`
	HTTPMethod      string          `json:"httpMethod"`
	RequestBody     json.RawMessage `json:"requestBody"`
	ResponseBody    json.RawMessage `json:"responseBody"`
	RequestHeaders  json.RawMessage `json:"requestHeaders"`
	ResponseHeaders json.RawMessage `json:"responseHeaders"`
	Status          TraceStatus     `json:"status"`
	HTTPStatus      *int            `json:"httpStatus"`
	LatencyMs       int             `json:"latencyMs"`
	ErrorDetail     *string         `json:"errorDetail"`
	Pinned          bool            `json:"pinned"`
	RPCMethod       *string         `json:"rpcMethod"`
	RPCID           *string         `json:"rpcId"`
	ToolName        *string         `json:"toolName"`
	ErrorCode       *int            `json:"errorCode"`
	ToolFailed      bool            `json:"toolFailed"`
	IsNotification  bool            `json:"isNotification"`
	BatchSize       int             `json:"batchSize"`
	SessionID       *string         `json:"sessionId"`
	ProtocolVersion *string         `json:"protocolVersion"`
	IsStream        bool            `json:"isStream"`
	Frames          json.RawMessage `json:"frames"`
	TTFBMs          *int            `json:"ttfbMs"`
	FingerprintHash *string         `json:"fingerprintHash"`
	SearchText      *string         `json:"-"`
	Truncated       bool            `json:"truncated"`
	Timestamp       time.Time       `json:"timestamp"`
}

type Issue struct {
	FingerprintHash string      `json:"fingerprintHash"`
	Title           string      `json:"title"`
	Count           int         `json:"count"`
	FirstSeen       time.Time   `json:"firstSeen"`
	LastSeen        time.Time   `json:"lastSeen"`
	RPCMethod       *string     `json:"rpcMethod"`
	ToolName        *string     `json:"toolName"`
	ErrorCode       *int        `json:"errorCode"`
	HTTPStatus      *int        `json:"httpStatus"`
	SampleTraceID   string      `json:"sampleTraceId"`
	Status          TraceStatus `json:"status"`
}

type Stats struct {
	TargetID      string         `json:"targetId"`
	Window        string         `json:"window"`
	Total         int            `json:"total"`
	Errors        int            `json:"errors"`
	ToolFailures  int            `json:"toolFailures"`
	ErrorRate     float64        `json:"errorRate"`
	LatencyP50Ms  float64        `json:"latencyP50Ms"`
	LatencyP95Ms  float64        `json:"latencyP95Ms"`
	LatencyP99Ms  float64        `json:"latencyP99Ms"`
	LatencyMaxMs  int            `json:"latencyMaxMs"`
	StreamedCalls int            `json:"streamedCalls"`
	TopMethods    []NamedCount   `json:"topMethods"`
	TopTools      []NamedCount   `json:"topTools"`
	FirstSeen     *time.Time     `json:"firstSeen"`
	LastSeen      *time.Time     `json:"lastSeen"`
	Series        []SeriesBucket `json:"series"`
}

type NamedCount struct {
	Name   string `json:"name"`
	Count  int    `json:"count"`
	Errors int    `json:"errors"`
}

type SeriesBucket struct {
	Bucket time.Time `json:"bucket"`
	Total  int       `json:"total"`
	Errors int       `json:"errors"`
}

func StatusFor(isError bool) TraceStatus {
	if isError {
		return StatusError
	}
	return StatusOK
}

type Replay struct {
	ID             string           `json:"id"`
	SourceTraceID  string           `json:"sourceTraceId"`
	TargetID       string           `json:"targetId"`
	TargetURL      string           `json:"targetUrl"`
	Status         TraceStatus      `json:"status"`
	HTTPStatus     *int             `json:"httpStatus"`
	LatencyMs      int              `json:"latencyMs"`
	LatencyDeltaMs *int             `json:"latencyDeltaMs"`
	ErrorDetail    *string          `json:"errorDetail"`
	ResponseBody   json.RawMessage  `json:"responseBody"`
	Diff           []jsondiff.Entry `json:"diff"`
	DiffSummary    jsondiff.Summary `json:"diffSummary"`
	CreatedAt      time.Time        `json:"createdAt"`
}
