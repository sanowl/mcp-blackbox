package store

import (
	"context"
	"encoding/json"
	"time"

	"github.com/sanowl/mcp-blackbox/goapi/internal/fingerprint"
	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
)

type ToolSnapshot struct {
	TraceID      string
	Timestamp    time.Time
	ResponseBody json.RawMessage
}

func (s *Store) ListIssues(ctx context.Context, targetID string, limit int) ([]model.Issue, error) {
	rows, err := s.pool.Query(
		ctx,
		`SELECT "fingerprintHash",
		        count(*)::int,
		        min(timestamp),
		        max(timestamp),
		        (array_agg(id ORDER BY timestamp DESC))[1]::text,
		        (array_agg("rpcMethod" ORDER BY timestamp DESC))[1],
		        (array_agg("toolName" ORDER BY timestamp DESC))[1],
		        (array_agg("errorCode" ORDER BY timestamp DESC))[1],
		        (array_agg("httpStatus" ORDER BY timestamp DESC))[1],
		        (array_agg("errorDetail" ORDER BY timestamp DESC))[1]
		 FROM traces
		 WHERE "targetId" = $1 AND status = 'error' AND "fingerprintHash" IS NOT NULL
		 GROUP BY "fingerprintHash"
		 ORDER BY count(*) DESC, max(timestamp) DESC
		 LIMIT $2`,
		targetID, clampLimit(limit),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	issues := make([]model.Issue, 0, 16)
	for rows.Next() {
		var (
			issue       model.Issue
			errorDetail *string
		)

		err := rows.Scan(
			&issue.FingerprintHash, &issue.Count, &issue.FirstSeen, &issue.LastSeen, &issue.SampleTraceID,
			&issue.RPCMethod, &issue.ToolName, &issue.ErrorCode, &issue.HTTPStatus, &errorDetail,
		)
		if err != nil {
			return nil, err
		}

		issue.Status = model.StatusError
		issue.Title = fingerprint.Of(fingerprint.Input{
			RPCMethod:   derefString(issue.RPCMethod),
			ToolName:    derefString(issue.ToolName),
			ErrorCode:   issue.ErrorCode,
			HTTPStatus:  issue.HTTPStatus,
			ErrorDetail: derefString(errorDetail),
		}).Title

		issues = append(issues, issue)
	}

	return issues, rows.Err()
}

func (s *Store) Stats(ctx context.Context, targetID string, since time.Time, bucket string) (model.Stats, error) {
	stats := model.Stats{TargetID: targetID}

	err := s.pool.QueryRow(
		ctx,
		`SELECT count(*)::int,
		        count(*) FILTER (WHERE status = 'error')::int,
		        count(*) FILTER (WHERE "toolFailed")::int,
		        count(*) FILTER (WHERE "isStream")::int,
		        COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY "latencyMs"), 0),
		        COALESCE(percentile_cont(0.95) WITHIN GROUP (ORDER BY "latencyMs"), 0),
		        COALESCE(percentile_cont(0.99) WITHIN GROUP (ORDER BY "latencyMs"), 0),
		        COALESCE(max("latencyMs"), 0)::int,
		        min(timestamp),
		        max(timestamp)
		 FROM traces
		 WHERE "targetId" = $1 AND timestamp >= $2`,
		targetID, since,
	).Scan(
		&stats.Total, &stats.Errors, &stats.ToolFailures, &stats.StreamedCalls,
		&stats.LatencyP50Ms, &stats.LatencyP95Ms, &stats.LatencyP99Ms, &stats.LatencyMaxMs,
		&stats.FirstSeen, &stats.LastSeen,
	)
	if err != nil {
		return model.Stats{}, err
	}

	if stats.Total > 0 {
		stats.ErrorRate = float64(stats.Errors) / float64(stats.Total)
	}

	if stats.TopMethods, err = s.topBy(ctx, `"rpcMethod"`, targetID, since); err != nil {
		return model.Stats{}, err
	}
	if stats.TopTools, err = s.topBy(ctx, `"toolName"`, targetID, since); err != nil {
		return model.Stats{}, err
	}
	if stats.Series, err = s.series(ctx, targetID, since, bucket); err != nil {
		return model.Stats{}, err
	}

	return stats, nil
}

func (s *Store) ListToolSnapshots(ctx context.Context, targetID string, limit int) ([]ToolSnapshot, error) {
	rows, err := s.pool.Query(
		ctx,
		`SELECT id, timestamp, "responseBody"
		 FROM traces
		 WHERE "targetId" = $1 AND "rpcMethod" = 'tools/list' AND status = 'ok' AND "responseBody" IS NOT NULL
		 ORDER BY timestamp DESC, id DESC
		 LIMIT $2`,
		targetID, clampLimit(limit),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	snapshots := make([]ToolSnapshot, 0, 8)
	for rows.Next() {
		var (
			snapshot ToolSnapshot
			body     []byte
		)
		if err := rows.Scan(&snapshot.TraceID, &snapshot.Timestamp, &body); err != nil {
			return nil, err
		}
		snapshot.ResponseBody = json.RawMessage(body)
		snapshots = append(snapshots, snapshot)
	}

	return snapshots, rows.Err()
}

func (s *Store) topBy(ctx context.Context, column, targetID string, since time.Time) ([]model.NamedCount, error) {
	rows, err := s.pool.Query(
		ctx,
		`SELECT `+column+`,
		        count(*)::int,
		        count(*) FILTER (WHERE status = 'error')::int
		 FROM traces
		 WHERE "targetId" = $1 AND timestamp >= $2 AND `+column+` IS NOT NULL
		 GROUP BY 1
		 ORDER BY 2 DESC, 1 ASC
		 LIMIT 10`,
		targetID, since,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	counts := make([]model.NamedCount, 0, 10)
	for rows.Next() {
		var entry model.NamedCount
		if err := rows.Scan(&entry.Name, &entry.Count, &entry.Errors); err != nil {
			return nil, err
		}
		counts = append(counts, entry)
	}

	return counts, rows.Err()
}

func (s *Store) series(ctx context.Context, targetID string, since time.Time, bucket string) ([]model.SeriesBucket, error) {
	rows, err := s.pool.Query(
		ctx,
		`SELECT date_trunc($3, timestamp) AS bucket,
		        count(*)::int,
		        count(*) FILTER (WHERE status = 'error')::int
		 FROM traces
		 WHERE "targetId" = $1 AND timestamp >= $2
		 GROUP BY 1
		 ORDER BY 1 ASC`,
		targetID, since, bucket,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	buckets := make([]model.SeriesBucket, 0, 32)
	for rows.Next() {
		var entry model.SeriesBucket
		if err := rows.Scan(&entry.Bucket, &entry.Total, &entry.Errors); err != nil {
			return nil, err
		}
		buckets = append(buckets, entry)
	}

	return buckets, rows.Err()
}

func derefString(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}
