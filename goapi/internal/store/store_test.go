package store

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/sanowl/mcp-blackbox/goapi/internal/model"
)

func newStore(t *testing.T) *Store {
	t.Helper()

	databaseURL := os.Getenv("TEST_DATABASE_URL")
	if databaseURL == "" {
		t.Skip("set TEST_DATABASE_URL to run the store tests against a real Postgres")
	}

	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	database, err := Open(ctx, databaseURL)
	if err != nil {
		t.Fatalf("could not open the database: %v", err)
	}
	t.Cleanup(database.Close)

	if err := database.Migrate(ctx); err != nil {
		t.Fatalf("could not migrate: %v", err)
	}

	return database
}

func newTarget(t *testing.T, database *Store) model.Target {
	t.Helper()

	target, err := database.CreateTarget(context.Background(), "test-"+uuid.NewString(), "https://mcp.example.com/rpc")
	if err != nil {
		t.Fatalf("could not create a target: %v", err)
	}

	t.Cleanup(func() { _ = database.DeleteTarget(context.Background(), target.ID) })
	return target
}

func insert(t *testing.T, database *Store, target model.Target, mutate func(*model.Trace)) *model.Trace {
	t.Helper()

	method := "tools/call"
	tool := "search"
	detail := "Method not found"
	status := 200

	trace := &model.Trace{
		TargetID:     target.ID,
		HTTPMethod:   "POST",
		RequestBody:  json.RawMessage(`{"jsonrpc":"2.0","id":1,"method":"tools/call"}`),
		ResponseBody: json.RawMessage(`{"jsonrpc":"2.0","id":1,"result":{}}`),
		Status:       model.StatusOK,
		HTTPStatus:   &status,
		LatencyMs:    42,
		RPCMethod:    &method,
		ToolName:     &tool,
		ErrorDetail:  &detail,
		BatchSize:    1,
		Timestamp:    time.Now().UTC(),
	}

	if mutate != nil {
		mutate(trace)
	}

	if err := database.InsertTrace(context.Background(), trace); err != nil {
		t.Fatalf("could not insert a trace: %v", err)
	}

	return trace
}

func TestMigrateIsIdempotent(t *testing.T) {
	database := newStore(t)

	if err := database.Migrate(context.Background()); err != nil {
		t.Fatalf("second migration failed: %v", err)
	}
}

func TestTargetLifecycle(t *testing.T) {
	database := newStore(t)
	ctx := context.Background()

	target := newTarget(t, database)

	fetched, err := database.GetTarget(ctx, target.ID)
	if err != nil {
		t.Fatalf("could not read the target back: %v", err)
	}
	if fetched.Name != target.Name || fetched.TargetURL != target.TargetURL {
		t.Fatalf("target = %+v", fetched)
	}

	updated, err := database.UpdateTarget(ctx, target.ID, "renamed", "")
	if err != nil {
		t.Fatalf("could not update: %v", err)
	}
	if updated.Name != "renamed" || updated.TargetURL != target.TargetURL {
		t.Fatalf("updated = %+v", updated)
	}

	targets, err := database.ListTargets(ctx)
	if err != nil {
		t.Fatalf("could not list: %v", err)
	}
	if len(targets) == 0 {
		t.Fatal("expected at least one target")
	}

	if err := database.DeleteTarget(ctx, target.ID); err != nil {
		t.Fatalf("could not delete: %v", err)
	}
	if _, err := database.GetTarget(ctx, target.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
}

func TestMissingRowsReportNotFound(t *testing.T) {
	database := newStore(t)
	ctx := context.Background()

	if _, err := database.GetTarget(ctx, uuid.NewString()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
	if _, err := database.GetTarget(ctx, "not-a-uuid"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
	if _, err := database.GetTrace(ctx, uuid.NewString()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
	if err := database.DeleteTrace(ctx, uuid.NewString()); !errors.Is(err, ErrNotFound) {
		t.Fatalf("err = %v", err)
	}
}

func TestDeletingATargetRemovesItsTraces(t *testing.T) {
	database := newStore(t)
	ctx := context.Background()

	target := newTarget(t, database)
	insert(t, database, target, nil)

	if err := database.DeleteTarget(ctx, target.ID); err != nil {
		t.Fatalf("could not delete: %v", err)
	}

	traces, err := database.ListTraces(ctx, TraceFilter{TargetID: target.ID})
	if err != nil {
		t.Fatalf("could not list: %v", err)
	}
	if len(traces) != 0 {
		t.Fatalf("traces = %d", len(traces))
	}
}

func TestTraceRoundTripsEveryColumn(t *testing.T) {
	database := newStore(t)

	target := newTarget(t, database)
	session := "session-1"
	version := "2025-06-18"
	hash := "abc123"
	ttfb := 12
	code := -32601

	written := insert(t, database, target, func(trace *model.Trace) {
		trace.Status = model.StatusError
		trace.Pinned = true
		trace.SessionID = &session
		trace.ProtocolVersion = &version
		trace.FingerprintHash = &hash
		trace.TTFBMs = &ttfb
		trace.ErrorCode = &code
		trace.IsStream = true
		trace.ToolFailed = true
		trace.Truncated = true
		trace.Frames = json.RawMessage(`[{"event":"message","data":"{}","byteOffset":0,"atMs":5}]`)
		trace.RequestHeaders = json.RawMessage(`{"authorization":"[redacted]"}`)
		trace.ResponseHeaders = json.RawMessage(`{"content-type":"text/event-stream"}`)
	})

	read, err := database.GetTrace(context.Background(), written.ID)
	if err != nil {
		t.Fatalf("could not read the trace back: %v", err)
	}

	if read.Status != model.StatusError || !read.Pinned || !read.IsStream || !read.ToolFailed || !read.Truncated {
		t.Fatalf("flags did not round trip: %+v", read)
	}
	if read.SessionID == nil || *read.SessionID != session {
		t.Fatalf("sessionId = %v", read.SessionID)
	}
	if read.ErrorCode == nil || *read.ErrorCode != code {
		t.Fatalf("errorCode = %v", read.ErrorCode)
	}
	if read.TTFBMs == nil || *read.TTFBMs != ttfb {
		t.Fatalf("ttfbMs = %v", read.TTFBMs)
	}
	if len(read.Frames) == 0 || len(read.RequestHeaders) == 0 || len(read.ResponseHeaders) == 0 {
		t.Fatalf("json columns did not round trip: %+v", read)
	}
	if string(read.RequestBody) == "" {
		t.Fatal("requestBody did not round trip")
	}
}

func TestListTracesFiltersAndOrders(t *testing.T) {
	database := newStore(t)
	ctx := context.Background()

	target := newTarget(t, database)
	other := "resources/list"
	searchable := "needle in the haystack"

	oldest := insert(t, database, target, func(trace *model.Trace) {
		trace.Timestamp = time.Now().UTC().Add(-2 * time.Hour)
	})
	failed := insert(t, database, target, func(trace *model.Trace) {
		trace.Status = model.StatusError
		trace.Pinned = true
		trace.Timestamp = time.Now().UTC().Add(-time.Hour)
		trace.SearchText = &searchable
	})
	newest := insert(t, database, target, func(trace *model.Trace) {
		trace.RPCMethod = &other
		trace.Timestamp = time.Now().UTC()
	})

	all, err := database.ListTraces(ctx, TraceFilter{TargetID: target.ID})
	if err != nil {
		t.Fatalf("could not list: %v", err)
	}
	if len(all) != 3 || all[0].ID != newest.ID || all[2].ID != oldest.ID {
		t.Fatalf("ordering = %+v", all)
	}

	errored, err := database.ListTraces(ctx, TraceFilter{TargetID: target.ID, Status: string(model.StatusError)})
	if err != nil {
		t.Fatalf("could not filter by status: %v", err)
	}
	if len(errored) != 1 || errored[0].ID != failed.ID {
		t.Fatalf("status filter = %+v", errored)
	}

	byMethod, err := database.ListTraces(ctx, TraceFilter{TargetID: target.ID, RPCMethod: other})
	if err != nil {
		t.Fatalf("could not filter by method: %v", err)
	}
	if len(byMethod) != 1 || byMethod[0].ID != newest.ID {
		t.Fatalf("method filter = %+v", byMethod)
	}

	bySearch, err := database.ListTraces(ctx, TraceFilter{TargetID: target.ID, Search: "needle"})
	if err != nil {
		t.Fatalf("could not search: %v", err)
	}
	if len(bySearch) != 1 || bySearch[0].ID != failed.ID {
		t.Fatalf("search filter = %+v", bySearch)
	}

	pinned := true
	byPinned, err := database.ListTraces(ctx, TraceFilter{TargetID: target.ID, Pinned: &pinned})
	if err != nil {
		t.Fatalf("could not filter by pinned: %v", err)
	}
	if len(byPinned) != 1 {
		t.Fatalf("pinned filter = %+v", byPinned)
	}

	page, err := database.ListTraces(ctx, TraceFilter{TargetID: target.ID, Limit: 1})
	if err != nil {
		t.Fatalf("could not limit: %v", err)
	}
	if len(page) != 1 {
		t.Fatalf("limit = %d", len(page))
	}

	next, err := database.ListTraces(ctx, TraceFilter{
		TargetID: target.ID,
		Before:   &page[0].Timestamp,
		BeforeID: page[0].ID,
	})
	if err != nil {
		t.Fatalf("could not page: %v", err)
	}
	if len(next) != 2 || next[0].ID != failed.ID {
		t.Fatalf("keyset page = %+v", next)
	}
}

func TestSetTracePinned(t *testing.T) {
	database := newStore(t)
	ctx := context.Background()

	target := newTarget(t, database)
	trace := insert(t, database, target, nil)

	pinned, err := database.SetTracePinned(ctx, trace.ID, true)
	if err != nil {
		t.Fatalf("could not pin: %v", err)
	}
	if !pinned.Pinned {
		t.Fatal("expected the trace to be pinned")
	}

	unpinned, err := database.SetTracePinned(ctx, trace.ID, false)
	if err != nil {
		t.Fatalf("could not unpin: %v", err)
	}
	if unpinned.Pinned {
		t.Fatal("expected the trace to be unpinned")
	}
}

func TestPruneKeepsTheNewestAndEveryPinnedTrace(t *testing.T) {
	database := newStore(t)
	ctx := context.Background()

	target := newTarget(t, database)

	for i := 0; i < 5; i++ {
		offset := time.Duration(i) * time.Minute
		insert(t, database, target, func(trace *model.Trace) {
			trace.Timestamp = time.Now().UTC().Add(-offset)
		})
	}

	oldPinned := insert(t, database, target, func(trace *model.Trace) {
		trace.Pinned = true
		trace.Timestamp = time.Now().UTC().Add(-24 * time.Hour)
	})

	if _, err := database.PruneTraces(ctx, 2); err != nil {
		t.Fatalf("could not prune: %v", err)
	}

	remaining, err := database.ListTraces(ctx, TraceFilter{TargetID: target.ID})
	if err != nil {
		t.Fatalf("could not list: %v", err)
	}

	if len(remaining) != 3 {
		t.Fatalf("remaining = %d", len(remaining))
	}

	found := false
	for _, trace := range remaining {
		if trace.ID == oldPinned.ID {
			found = true
		}
	}
	if !found {
		t.Fatal("a pinned trace was pruned")
	}
}

func TestTryLockIsExclusive(t *testing.T) {
	database := newStore(t)
	ctx := context.Background()

	acquired, release, err := database.TryLock(ctx, 918273645)
	if err != nil || !acquired {
		t.Fatalf("acquired = %v err = %v", acquired, err)
	}

	second, releaseSecond, err := database.TryLock(ctx, 918273645)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if second {
		releaseSecond()
		t.Fatal("the same lock was handed out twice")
	}

	release()

	third, releaseThird, err := database.TryLock(ctx, 918273645)
	if err != nil || !third {
		t.Fatalf("the lock was not released: acquired = %v err = %v", third, err)
	}
	releaseThird()
}

func TestStatsSummarisesTraffic(t *testing.T) {
	database := newStore(t)
	ctx := context.Background()

	target := newTarget(t, database)

	for i := 0; i < 4; i++ {
		insert(t, database, target, func(trace *model.Trace) {
			trace.LatencyMs = 10 * (i + 1)
		})
	}
	insert(t, database, target, func(trace *model.Trace) {
		trace.Status = model.StatusError
		trace.LatencyMs = 500
	})

	stats, err := database.Stats(ctx, target.ID, time.Now().Add(-time.Hour), "minute")
	if err != nil {
		t.Fatalf("could not read stats: %v", err)
	}

	if stats.Total != 5 || stats.Errors != 1 {
		t.Fatalf("stats = %+v", stats)
	}
	if stats.ErrorRate < 0.19 || stats.ErrorRate > 0.21 {
		t.Fatalf("errorRate = %f", stats.ErrorRate)
	}
	if stats.LatencyMaxMs != 500 || stats.LatencyP50Ms <= 0 {
		t.Fatalf("latency = %+v", stats)
	}
	if len(stats.TopMethods) == 0 || stats.TopMethods[0].Name != "tools/call" {
		t.Fatalf("topMethods = %+v", stats.TopMethods)
	}
	if len(stats.TopTools) == 0 || stats.TopTools[0].Name != "search" {
		t.Fatalf("topTools = %+v", stats.TopTools)
	}
	if len(stats.Series) == 0 {
		t.Fatal("expected a time series")
	}
	if stats.FirstSeen == nil || stats.LastSeen == nil {
		t.Fatalf("bounds = %+v %+v", stats.FirstSeen, stats.LastSeen)
	}
}

func TestListIssuesGroupsByFingerprint(t *testing.T) {
	database := newStore(t)
	ctx := context.Background()

	target := newTarget(t, database)
	repeated := "repeated-hash"
	lonely := "lonely-hash"

	for i := 0; i < 3; i++ {
		insert(t, database, target, func(trace *model.Trace) {
			trace.Status = model.StatusError
			trace.FingerprintHash = &repeated
		})
	}
	insert(t, database, target, func(trace *model.Trace) {
		trace.Status = model.StatusError
		trace.FingerprintHash = &lonely
	})
	insert(t, database, target, nil)

	issues, err := database.ListIssues(ctx, target.ID, 10)
	if err != nil {
		t.Fatalf("could not read issues: %v", err)
	}

	if len(issues) != 2 {
		t.Fatalf("issues = %+v", issues)
	}
	if issues[0].FingerprintHash != repeated || issues[0].Count != 3 {
		t.Fatalf("top issue = %+v", issues[0])
	}
	if issues[0].Title == "" || issues[0].SampleTraceID == "" {
		t.Fatalf("issue is missing detail: %+v", issues[0])
	}
	if issues[0].LastSeen.Before(issues[0].FirstSeen) {
		t.Fatalf("issue window = %+v", issues[0])
	}
}

func TestListToolSnapshotsReturnsListingsNewestFirst(t *testing.T) {
	database := newStore(t)
	ctx := context.Background()

	target := newTarget(t, database)
	listing := "tools/list"

	older := insert(t, database, target, func(trace *model.Trace) {
		trace.RPCMethod = &listing
		trace.ResponseBody = json.RawMessage(`{"result":{"tools":[{"name":"a"}]}}`)
		trace.Timestamp = time.Now().UTC().Add(-time.Hour)
	})
	newer := insert(t, database, target, func(trace *model.Trace) {
		trace.RPCMethod = &listing
		trace.ResponseBody = json.RawMessage(`{"result":{"tools":[{"name":"a"},{"name":"b"}]}}`)
	})
	insert(t, database, target, nil)

	snapshots, err := database.ListToolSnapshots(ctx, target.ID, 10)
	if err != nil {
		t.Fatalf("could not read snapshots: %v", err)
	}

	if len(snapshots) != 2 {
		t.Fatalf("snapshots = %+v", snapshots)
	}
	if snapshots[0].TraceID != newer.ID || snapshots[1].TraceID != older.ID {
		t.Fatalf("ordering = %+v", snapshots)
	}
}
