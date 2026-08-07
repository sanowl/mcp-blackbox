package retention

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"
)

type fakePruner struct {
	mu        sync.Mutex
	locked    bool
	available bool
	released  int
	calls     []int
	pruned    int64
	pruneErr  error
	lockErr   error
}

func (f *fakePruner) TryLock(context.Context, int64) (bool, func(), error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	if f.lockErr != nil {
		return false, nil, f.lockErr
	}
	if !f.available {
		return false, nil, nil
	}

	f.locked = true
	return true, func() {
		f.mu.Lock()
		defer f.mu.Unlock()
		f.locked = false
		f.released++
	}, nil
}

func (f *fakePruner) PruneTraces(_ context.Context, keepPerTarget int) (int64, error) {
	f.mu.Lock()
	defer f.mu.Unlock()

	f.calls = append(f.calls, keepPerTarget)
	return f.pruned, f.pruneErr
}

func (f *fakePruner) callCount() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	return len(f.calls)
}

func discardLogger() *slog.Logger {
	return slog.New(slog.NewTextHandler(io.Discard, nil))
}

func TestSweepPrunesWhileHoldingTheLock(t *testing.T) {
	pruner := &fakePruner{available: true, pruned: 12}
	sweeper := New(pruner, 200, time.Minute, discardLogger())

	pruned, err := sweeper.Sweep(context.Background())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if pruned != 12 {
		t.Fatalf("pruned = %d", pruned)
	}
	if len(pruner.calls) != 1 || pruner.calls[0] != 200 {
		t.Fatalf("calls = %v", pruner.calls)
	}
	if pruner.locked {
		t.Fatal("the lock should have been released")
	}
	if pruner.released != 1 {
		t.Fatalf("released = %d", pruner.released)
	}
}

func TestSweepStandsDownWhenAnotherInstanceHoldsTheLock(t *testing.T) {
	pruner := &fakePruner{available: false}
	sweeper := New(pruner, 200, time.Minute, discardLogger())

	pruned, err := sweeper.Sweep(context.Background())
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if pruned != 0 {
		t.Fatalf("pruned = %d", pruned)
	}
	if len(pruner.calls) != 0 {
		t.Fatalf("a sweep ran without the lock: %v", pruner.calls)
	}
}

func TestSweepReportsLockFailures(t *testing.T) {
	pruner := &fakePruner{lockErr: errors.New("connection refused")}
	sweeper := New(pruner, 200, time.Minute, discardLogger())

	if _, err := sweeper.Sweep(context.Background()); err == nil {
		t.Fatal("expected the lock failure to surface")
	}
}

func TestRunSweepsImmediatelyAndOnEveryTick(t *testing.T) {
	pruner := &fakePruner{available: true}
	sweeper := New(pruner, 50, 20*time.Millisecond, discardLogger())

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	done := make(chan struct{})
	go func() {
		sweeper.Run(ctx)
		close(done)
	}()

	deadline := time.After(2 * time.Second)
	for pruner.callCount() < 3 {
		select {
		case <-deadline:
			t.Fatalf("only %d sweeps ran", pruner.callCount())
		case <-time.After(5 * time.Millisecond):
		}
	}

	cancel()

	select {
	case <-done:
	case <-time.After(time.Second):
		t.Fatal("Run did not stop when its context was cancelled")
	}
}

func TestRunKeepsGoingAfterAFailedSweep(t *testing.T) {
	pruner := &fakePruner{available: true, pruneErr: errors.New("deadlock detected")}
	sweeper := New(pruner, 50, 10*time.Millisecond, discardLogger())

	ctx, cancel := context.WithTimeout(context.Background(), 200*time.Millisecond)
	defer cancel()

	sweeper.Run(ctx)

	if pruner.callCount() < 2 {
		t.Fatalf("sweeper gave up after %d attempts", pruner.callCount())
	}
}
