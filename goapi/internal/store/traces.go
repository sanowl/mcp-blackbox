package store

import (
	"context"
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
)

const (
	DefaultTraceLimit = 100
	MaxTraceLimit     = 500
)

const traceColumns = `id, "targetId", "httpMethod", "requestBody", "responseBody", "requestHeaders",
	"responseHeaders", status, "httpStatus", "latencyMs", "errorDetail", pinned, "rpcMethod", "rpcId",
	"toolName", "errorCode", "toolFailed", "isNotification", "batchSize", "sessionId", "protocolVersion",
	"isStream", frames, "ttfbMs", "fingerprintHash", truncated, timestamp`

const traceSummaryColumns = `id, "targetId", "httpMethod", NULL::jsonb, NULL::jsonb, NULL::jsonb,
	NULL::jsonb, status, "httpStatus", "latencyMs", "errorDetail", pinned, "rpcMethod", "rpcId",
	"toolName", "errorCode", "toolFailed", "isNotification", "batchSize", "sessionId", "protocolVersion",
	"isStream", NULL::jsonb, "ttfbMs", "fingerprintHash", truncated, timestamp`

type TraceFilter struct {
	TargetID    string
	Status      string
	RPCMethod   string
	ToolName    string
	SessionID   string
	Fingerprint string
	Search      string
	Pinned      *bool
	ToolFailed  *bool
	Since       *time.Time
	Before      *time.Time
	BeforeID    string
	Limit       int
	Summary     bool
}

func (s *Store) InsertTrace(ctx context.Context, trace *model.Trace) error {
	if trace.ID == "" {
		trace.ID = uuid.NewString()
	}
	if trace.Timestamp.IsZero() {
		trace.Timestamp = time.Now().UTC()
	}

	id, err := uuid.Parse(trace.ID)
	if err != nil {
		return err
	}

	_, err = s.pool.Exec(
		ctx,
		`INSERT INTO traces (
			id, "targetId", "httpMethod", "requestBody", "responseBody", "requestHeaders", "responseHeaders",
			status, "httpStatus", "latencyMs", "errorDetail", pinned, "rpcMethod", "rpcId", "toolName",
			"errorCode", "toolFailed", "isNotification", "batchSize", "sessionId", "protocolVersion",
			"isStream", frames, "ttfbMs", "fingerprintHash", "searchText", truncated, timestamp
		) VALUES (
			$1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
			$21, $22, $23, $24, $25, $26, $27, $28
		)`,
		id, trace.TargetID, trace.HTTPMethod, nullableJSON(trace.RequestBody), nullableJSON(trace.ResponseBody),
		nullableJSON(trace.RequestHeaders), nullableJSON(trace.ResponseHeaders), string(trace.Status),
		trace.HTTPStatus, trace.LatencyMs, trace.ErrorDetail, trace.Pinned, trace.RPCMethod, trace.RPCID,
		trace.ToolName, trace.ErrorCode, trace.ToolFailed, trace.IsNotification, trace.BatchSize,
		trace.SessionID, trace.ProtocolVersion, trace.IsStream, nullableJSON(trace.Frames), trace.TTFBMs,
		trace.FingerprintHash, trace.SearchText, trace.Truncated, trace.Timestamp,
	)

	return err
}

func (s *Store) GetTrace(ctx context.Context, id string) (model.Trace, error) {
	parsed, err := uuid.Parse(id)
	if err != nil {
		return model.Trace{}, ErrNotFound
	}

	rows, err := s.pool.Query(ctx, `SELECT `+traceColumns+` FROM traces WHERE id = $1`, parsed)
	if err != nil {
		return model.Trace{}, err
	}
	defer rows.Close()

	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return model.Trace{}, err
		}
		return model.Trace{}, ErrNotFound
	}

	return scanTrace(rows)
}

func (s *Store) ListTraces(ctx context.Context, filter TraceFilter) ([]model.Trace, error) {
	conditions := make([]string, 0, 10)
	args := make([]any, 0, 10)

	add := func(clause string, value any) {
		args = append(args, value)
		conditions = append(conditions, strings.ReplaceAll(clause, "?", "$"+strconv.Itoa(len(args))))
	}

	if filter.TargetID != "" {
		add(`"targetId" = ?`, filter.TargetID)
	}
	if filter.Status != "" {
		add(`status = ?`, filter.Status)
	}
	if filter.RPCMethod != "" {
		add(`"rpcMethod" = ?`, filter.RPCMethod)
	}
	if filter.ToolName != "" {
		add(`"toolName" = ?`, filter.ToolName)
	}
	if filter.SessionID != "" {
		add(`"sessionId" = ?`, filter.SessionID)
	}
	if filter.Fingerprint != "" {
		add(`"fingerprintHash" = ?`, filter.Fingerprint)
	}
	if filter.Pinned != nil {
		add(`pinned = ?`, *filter.Pinned)
	}
	if filter.ToolFailed != nil {
		add(`"toolFailed" = ?`, *filter.ToolFailed)
	}
	if filter.Since != nil {
		add(`timestamp >= ?`, *filter.Since)
	}
	if filter.Search != "" {
		add(`"searchText" ILIKE ?`, "%"+escapeLike(filter.Search)+"%")
	}

	if filter.Before != nil {
		if beforeID, err := uuid.Parse(filter.BeforeID); err == nil {
			args = append(args, *filter.Before, beforeID)
			conditions = append(conditions, "(timestamp, id) < ($"+strconv.Itoa(len(args)-1)+", $"+strconv.Itoa(len(args))+")")
		} else {
			add(`timestamp < ?`, *filter.Before)
		}
	}

	columns := traceColumns
	if filter.Summary {
		columns = traceSummaryColumns
	}

	query := `SELECT ` + columns + ` FROM traces`
	if len(conditions) > 0 {
		query += " WHERE " + strings.Join(conditions, " AND ")
	}

	args = append(args, clampLimit(filter.Limit))
	query += " ORDER BY timestamp DESC, id DESC LIMIT $" + strconv.Itoa(len(args))

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	traces := make([]model.Trace, 0, 32)
	for rows.Next() {
		trace, err := scanTrace(rows)
		if err != nil {
			return nil, err
		}
		traces = append(traces, trace)
	}

	return traces, rows.Err()
}

func (s *Store) SetTracePinned(ctx context.Context, id string, pinned bool) (model.Trace, error) {
	parsed, err := uuid.Parse(id)
	if err != nil {
		return model.Trace{}, ErrNotFound
	}

	rows, err := s.pool.Query(
		ctx,
		`UPDATE traces SET pinned = $2 WHERE id = $1 RETURNING `+traceColumns,
		parsed, pinned,
	)
	if err != nil {
		return model.Trace{}, err
	}
	defer rows.Close()

	if !rows.Next() {
		if err := rows.Err(); err != nil {
			return model.Trace{}, err
		}
		return model.Trace{}, ErrNotFound
	}

	return scanTrace(rows)
}

func (s *Store) DeleteTrace(ctx context.Context, id string) error {
	parsed, err := uuid.Parse(id)
	if err != nil {
		return ErrNotFound
	}

	tag, err := s.pool.Exec(ctx, `DELETE FROM traces WHERE id = $1`, parsed)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}

	return nil
}

func (s *Store) PruneTraces(ctx context.Context, keepPerTarget int) (int64, error) {
	if keepPerTarget < 0 {
		keepPerTarget = 0
	}

	tag, err := s.pool.Exec(
		ctx,
		`DELETE FROM traces WHERE id IN (
			SELECT id FROM (
				SELECT id, row_number() OVER (PARTITION BY "targetId" ORDER BY timestamp DESC, id DESC) AS position
				FROM traces
				WHERE pinned = false
			) ranked
			WHERE position > $1
		)`,
		keepPerTarget,
	)
	if err != nil {
		return 0, err
	}

	return tag.RowsAffected(), nil
}

func scanTrace(rows pgx.Rows) (model.Trace, error) {
	var (
		trace           model.Trace
		status          string
		requestBody     []byte
		responseBody    []byte
		requestHeaders  []byte
		responseHeaders []byte
		frames          []byte
	)

	err := rows.Scan(
		&trace.ID, &trace.TargetID, &trace.HTTPMethod, &requestBody, &responseBody, &requestHeaders,
		&responseHeaders, &status, &trace.HTTPStatus, &trace.LatencyMs, &trace.ErrorDetail, &trace.Pinned,
		&trace.RPCMethod, &trace.RPCID, &trace.ToolName, &trace.ErrorCode, &trace.ToolFailed,
		&trace.IsNotification, &trace.BatchSize, &trace.SessionID, &trace.ProtocolVersion, &trace.IsStream,
		&frames, &trace.TTFBMs, &trace.FingerprintHash, &trace.Truncated, &trace.Timestamp,
	)
	if err != nil {
		return model.Trace{}, err
	}

	trace.Status = model.TraceStatus(status)
	trace.RequestBody = json.RawMessage(requestBody)
	trace.ResponseBody = json.RawMessage(responseBody)
	trace.RequestHeaders = json.RawMessage(requestHeaders)
	trace.ResponseHeaders = json.RawMessage(responseHeaders)
	trace.Frames = json.RawMessage(frames)

	return trace, nil
}

func nullableJSON(raw json.RawMessage) any {
	if len(raw) == 0 {
		return nil
	}
	return []byte(raw)
}

func clampLimit(limit int) int {
	if limit <= 0 {
		return DefaultTraceLimit
	}
	if limit > MaxTraceLimit {
		return MaxTraceLimit
	}
	return limit
}

func escapeLike(value string) string {
	replacer := strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`)
	return replacer.Replace(value)
}
