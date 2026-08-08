package store

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"

	"github.com/sanowl/mcp-blackbox/goapi/internal/jsondiff"
	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
)

const replayColumns = `id, "sourceTraceId", "targetId", "targetUrl", status, "httpStatus", "latencyMs",
	"latencyDeltaMs", "errorDetail", "responseBody", diff, "diffSummary", "createdAt"`

func (s *Store) InsertReplay(ctx context.Context, entry *model.Replay) error {
	id, err := uuid.Parse(entry.ID)
	if err != nil {
		return err
	}

	source, err := uuid.Parse(entry.SourceTraceID)
	if err != nil {
		return err
	}

	diff, err := json.Marshal(entry.Diff)
	if err != nil {
		return err
	}

	summary, err := json.Marshal(entry.DiffSummary)
	if err != nil {
		return err
	}

	_, err = s.pool.Exec(
		ctx,
		`INSERT INTO replays (
			id, "sourceTraceId", "targetId", "targetUrl", status, "httpStatus", "latencyMs",
			"latencyDeltaMs", "errorDetail", "responseBody", diff, "diffSummary", "createdAt"
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
		id, source, entry.TargetID, entry.TargetURL, string(entry.Status), entry.HTTPStatus,
		entry.LatencyMs, entry.LatencyDeltaMs, entry.ErrorDetail, nullableJSON(entry.ResponseBody),
		diff, summary, entry.CreatedAt,
	)

	return err
}

func (s *Store) ListReplays(ctx context.Context, sourceTraceID string, limit int) ([]model.Replay, error) {
	source, err := uuid.Parse(sourceTraceID)
	if err != nil {
		return nil, ErrNotFound
	}

	rows, err := s.pool.Query(
		ctx,
		`SELECT `+replayColumns+` FROM replays WHERE "sourceTraceId" = $1 ORDER BY "createdAt" DESC LIMIT $2`,
		source, clampLimit(limit),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	replays := make([]model.Replay, 0, 8)
	for rows.Next() {
		var (
			entry        model.Replay
			status       string
			responseBody []byte
			diff         []byte
			summary      []byte
		)

		err := rows.Scan(
			&entry.ID, &entry.SourceTraceID, &entry.TargetID, &entry.TargetURL, &status, &entry.HTTPStatus,
			&entry.LatencyMs, &entry.LatencyDeltaMs, &entry.ErrorDetail, &responseBody, &diff, &summary,
			&entry.CreatedAt,
		)
		if err != nil {
			return nil, err
		}

		entry.Status = model.TraceStatus(status)
		entry.ResponseBody = json.RawMessage(responseBody)
		entry.Diff = []jsondiff.Entry{}

		if len(diff) > 0 {
			_ = json.Unmarshal(diff, &entry.Diff)
		}
		if len(summary) > 0 {
			_ = json.Unmarshal(summary, &entry.DiffSummary)
		}

		replays = append(replays, entry)
	}

	return replays, rows.Err()
}
