package store

import (
	"context"
	"time"

	"github.com/google/uuid"

	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
)

const targetColumns = `id, name, "targetUrl", "createdAt"`

func (s *Store) ListTargets(ctx context.Context) ([]model.Target, error) {
	rows, err := s.pool.Query(ctx, `SELECT `+targetColumns+` FROM targets ORDER BY "createdAt" ASC, id ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	targets := make([]model.Target, 0, 8)
	for rows.Next() {
		var target model.Target
		if err := rows.Scan(&target.ID, &target.Name, &target.TargetURL, &target.CreatedAt); err != nil {
			return nil, err
		}
		targets = append(targets, target)
	}

	return targets, rows.Err()
}

func (s *Store) GetTarget(ctx context.Context, id string) (model.Target, error) {
	parsed, err := uuid.Parse(id)
	if err != nil {
		return model.Target{}, ErrNotFound
	}

	var target model.Target
	err = s.pool.QueryRow(ctx, `SELECT `+targetColumns+` FROM targets WHERE id = $1`, parsed).
		Scan(&target.ID, &target.Name, &target.TargetURL, &target.CreatedAt)
	if err != nil {
		return model.Target{}, normalizeError(err)
	}

	return target, nil
}

func (s *Store) CreateTarget(ctx context.Context, name, targetURL string) (model.Target, error) {
	target := model.Target{
		ID:        uuid.NewString(),
		Name:      name,
		TargetURL: targetURL,
		CreatedAt: time.Now().UTC(),
	}

	err := s.pool.QueryRow(
		ctx,
		`INSERT INTO targets (id, name, "targetUrl", "createdAt") VALUES ($1, $2, $3, $4) RETURNING "createdAt"`,
		target.ID, target.Name, target.TargetURL, target.CreatedAt,
	).Scan(&target.CreatedAt)
	if err != nil {
		return model.Target{}, err
	}

	return target, nil
}

func (s *Store) UpdateTarget(ctx context.Context, id, name, targetURL string) (model.Target, error) {
	parsed, err := uuid.Parse(id)
	if err != nil {
		return model.Target{}, ErrNotFound
	}

	var target model.Target
	err = s.pool.QueryRow(
		ctx,
		`UPDATE targets
		 SET name = COALESCE(NULLIF($2, ''), name),
		     "targetUrl" = COALESCE(NULLIF($3, ''), "targetUrl")
		 WHERE id = $1
		 RETURNING `+targetColumns,
		parsed, name, targetURL,
	).Scan(&target.ID, &target.Name, &target.TargetURL, &target.CreatedAt)
	if err != nil {
		return model.Target{}, normalizeError(err)
	}

	return target, nil
}

func (s *Store) DeleteTarget(ctx context.Context, id string) error {
	parsed, err := uuid.Parse(id)
	if err != nil {
		return ErrNotFound
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx, `DELETE FROM traces WHERE "targetId" = $1`, parsed.String()); err != nil {
		return err
	}

	tag, err := tx.Exec(ctx, `DELETE FROM targets WHERE id = $1`, parsed)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}

	return tx.Commit(ctx)
}
