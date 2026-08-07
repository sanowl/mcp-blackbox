package retention

import (
	"context"
	"log/slog"
	"time"
)

const LockKey = 8163264129

type Pruner interface {
	PruneTraces(ctx context.Context, keepPerTarget int) (int64, error)
	TryLock(ctx context.Context, key int64) (bool, func(), error)
}

type Sweeper struct {
	pruner   Pruner
	keep     int
	interval time.Duration
	logger   *slog.Logger
}

func New(pruner Pruner, keepPerTarget int, interval time.Duration, logger *slog.Logger) *Sweeper {
	return &Sweeper{pruner: pruner, keep: keepPerTarget, interval: interval, logger: logger}
}

func (s *Sweeper) Run(ctx context.Context) {
	ticker := time.NewTicker(s.interval)
	defer ticker.Stop()

	s.sweepOnce(ctx)

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			s.sweepOnce(ctx)
		}
	}
}

func (s *Sweeper) Sweep(ctx context.Context) (int64, error) {
	acquired, release, err := s.pruner.TryLock(ctx, LockKey)
	if err != nil {
		return 0, err
	}
	if !acquired {
		return 0, nil
	}
	defer release()

	return s.pruner.PruneTraces(ctx, s.keep)
}

func (s *Sweeper) sweepOnce(ctx context.Context) {
	sweepCtx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()

	pruned, err := s.Sweep(sweepCtx)
	if err != nil {
		s.logger.Error("retention sweep failed", "error", err)
		return
	}

	if pruned > 0 {
		s.logger.Info("pruned traces", "count", pruned, "keptPerTarget", s.keep)
	}
}
