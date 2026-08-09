import { RetainableTrace, selectForDeletion, selectSurvivors, shapeOf } from './select-survivors';

let clock = 0;

function trace(shape: Partial<RetainableTrace>, secondsAgo: number): RetainableTrace {
  return {
    id: `t${++clock}`,
    timestamp: new Date(Date.now() - secondsAgo * 1000),
    rpcMethod: 'tools/call',
    toolName: 'search',
    status: 'ok',
    toolFailed: false,
    ...shape,
  };
}

function shapesOf(traces: RetainableTrace[], kept: Set<string>): Set<string> {
  return new Set(traces.filter((t) => kept.has(t.id)).map(shapeOf));
}

describe('shapeOf', () => {
  it('separates calls that are worth keeping separately', () => {
    const search = trace({ toolName: 'search' }, 1);
    const write = trace({ toolName: 'write' }, 1);
    const failed = trace({ toolName: 'search', status: 'error' }, 1);
    const toolFailed = trace({ toolName: 'search', toolFailed: true }, 1);

    const shapes = new Set([search, write, failed, toolFailed].map(shapeOf));
    expect(shapes.size).toBe(4);
  });

  it('treats the same kind of call as the same shape', () => {
    expect(shapeOf(trace({}, 1))).toBe(shapeOf(trace({}, 500)));
  });
});

describe('selectSurvivors', () => {
  it('keeps everything when the budget is not binding', () => {
    const traces = [trace({}, 3), trace({}, 2), trace({}, 1)];
    expect(selectSurvivors(traces, 10).size).toBe(3);
  });

  it('keeps nothing for a zero or negative budget', () => {
    const traces = [trace({}, 1)];
    expect(selectSurvivors(traces, 0).size).toBe(0);
    expect(selectSurvivors(traces, -5).size).toBe(0);
  });

  it('keeps the newest when every trace is the same shape', () => {
    const oldest = trace({}, 3);
    const middle = trace({}, 2);
    const newest = trace({}, 1);

    const kept = selectSurvivors([oldest, middle, newest], 2);

    expect(kept.has(newest.id)).toBe(true);
    expect(kept.has(middle.id)).toBe(true);
    expect(kept.has(oldest.id)).toBe(false);
  });

  it('saves a rare shape that recency alone would delete', () => {
    const routine = Array.from({ length: 50 }, (_, i) => trace({ toolName: 'health' }, i + 1));
    const rare = trace({ toolName: 'checkout', status: 'error' }, 500);

    const kept = selectSurvivors([...routine, rare], 10);

    expect(kept.has(rare.id)).toBe(true);
  });

  it('retains as many distinct shapes as the budget allows', () => {
    const traces = [
      ...Array.from({ length: 20 }, (_, i) => trace({ toolName: 'a' }, i + 1)),
      ...Array.from({ length: 20 }, (_, i) => trace({ toolName: 'b' }, i + 1)),
      ...Array.from({ length: 20 }, (_, i) => trace({ toolName: 'c' }, i + 1)),
    ];

    expect(shapesOf(traces, selectSurvivors(traces, 3)).size).toBe(3);
    expect(shapesOf(traces, selectSurvivors(traces, 2)).size).toBe(2);
  });

  it('cannot retain more shapes than exist', () => {
    const traces = Array.from({ length: 30 }, (_, i) => trace({ toolName: 'only' }, i + 1));
    expect(shapesOf(traces, selectSurvivors(traces, 10)).size).toBe(1);
  });

  it('spreads the budget evenly before going deep in any one shape', () => {
    const traces = [
      ...Array.from({ length: 10 }, (_, i) => trace({ toolName: 'a' }, i + 1)),
      ...Array.from({ length: 10 }, (_, i) => trace({ toolName: 'b' }, i + 1)),
    ];

    const kept = selectSurvivors(traces, 4);
    const perShape = new Map<string, number>();
    for (const t of traces) {
      if (!kept.has(t.id)) continue;
      perShape.set(shapeOf(t), (perShape.get(shapeOf(t)) ?? 0) + 1);
    }

    expect([...perShape.values()].sort()).toEqual([2, 2]);
  });

  it('is deterministic for identical timestamps', () => {
    const same = new Date();
    const traces: RetainableTrace[] = ['a', 'b', 'c'].map((id) => ({
      id,
      timestamp: same,
      rpcMethod: 'tools/call',
      toolName: 'search',
      status: 'ok',
      toolFailed: false,
    }));

    const first = [...selectSurvivors(traces, 2)].sort();
    for (let i = 0; i < 20; i++) {
      expect([...selectSurvivors(traces, 2)].sort()).toEqual(first);
    }
  });

  it('never keeps more than the budget', () => {
    const traces = Array.from({ length: 100 }, (_, i) =>
      trace({ toolName: `tool-${i % 7}` }, i + 1),
    );

    for (const budget of [1, 5, 13, 40, 99]) {
      expect(selectSurvivors(traces, budget).size).toBe(budget);
    }
  });

  it('deletes exactly what it does not keep', () => {
    const traces = Array.from({ length: 25 }, (_, i) => trace({ toolName: `t-${i % 4}` }, i + 1));

    const deleted = selectForDeletion(traces, 10);
    const kept = selectSurvivors(traces, 10);

    expect(deleted).toHaveLength(15);
    expect(deleted.some((id) => kept.has(id))).toBe(false);
  });
});
