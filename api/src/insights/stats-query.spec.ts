import {
  DEFAULT_WINDOW_MINUTES,
  MAX_WINDOW_MINUTES,
  errorRateOf,
  readWindowMinutes,
  toOverallStats,
  toToolStats,
} from './stats-query';
import { DEFAULT_SESSION_LIMIT, MAX_SESSION_LIMIT, readSessionLimit, toSessionSummary } from './sessions-query';

describe('readWindowMinutes', () => {
  it('defaults to an hour', () => {
    expect(readWindowMinutes(undefined)).toBe(DEFAULT_WINDOW_MINUTES);
    expect(readWindowMinutes('')).toBe(DEFAULT_WINDOW_MINUTES);
    expect(readWindowMinutes('soon')).toBe(DEFAULT_WINDOW_MINUTES);
  });

  it('reads a number of minutes', () => {
    expect(readWindowMinutes('15')).toBe(15);
    expect(readWindowMinutes('1440')).toBe(1440);
  });

  it('floors a fractional window rather than passing it to an interval', () => {
    expect(readWindowMinutes('10.7')).toBe(10);
  });

  it('refuses a window below a minute', () => {
    expect(readWindowMinutes('0')).toBe(DEFAULT_WINDOW_MINUTES);
    expect(readWindowMinutes('-30')).toBe(DEFAULT_WINDOW_MINUTES);
  });

  it('clamps a window that would scan the whole table', () => {
    expect(readWindowMinutes('99999999')).toBe(MAX_WINDOW_MINUTES);
  });
});

describe('errorRateOf', () => {
  it('is a proportion, rounded to four places', () => {
    expect(errorRateOf(1, 3)).toBe(0.3333);
    expect(errorRateOf(1, 2)).toBe(0.5);
    expect(errorRateOf(0, 10)).toBe(0);
    expect(errorRateOf(7, 7)).toBe(1);
  });

  it('is zero rather than NaN when nothing was called', () => {
    expect(errorRateOf(0, 0)).toBe(0);
    expect(errorRateOf(3, 0)).toBe(0);
  });
});

describe('toToolStats', () => {
  it('normalises the row and derives the rate', () => {
    expect(
      toToolStats({
        rpcMethod: 'tools/call',
        toolName: 'search',
        calls: 10,
        errors: 2,
        toolFailures: 1,
        p50: 40,
        p95: 800,
        p99: 1200,
        maxLatencyMs: 1500,
      }),
    ).toEqual({
      rpcMethod: 'tools/call',
      toolName: 'search',
      calls: 10,
      errors: 2,
      errorRate: 0.2,
      toolFailures: 1,
      p50: 40,
      p95: 800,
      p99: 1200,
      maxLatencyMs: 1500,
    });
  });

  it('parses the strings node-postgres uses for wide integer types', () => {
    const stats = toToolStats({ calls: '2500000000', errors: '5', toolFailures: '0' });

    expect(stats.calls).toBe(2500000000);
    expect(stats.errors).toBe(5);
  });

  it('keeps a null method or tool null rather than turning it into a string', () => {
    const stats = toToolStats({ rpcMethod: null, toolName: null, calls: 1, errors: 0, toolFailures: 0 });

    expect(stats.rpcMethod).toBeNull();
    expect(stats.toolName).toBeNull();
  });

  it('keeps null percentiles null rather than reporting a latency of zero', () => {
    const stats = toToolStats({ calls: 0, errors: 0, toolFailures: 0, p50: null, p95: null, p99: null });

    expect(stats.p50).toBeNull();
    expect(stats.maxLatencyMs).toBeNull();
  });
});

describe('toOverallStats', () => {
  it('reads the session count', () => {
    expect(toOverallStats({ calls: 4, errors: 1, toolFailures: 0, sessions: 2 })).toMatchObject({
      calls: 4,
      errorRate: 0.25,
      sessions: 2,
    });
  });

  it('is all zeroes for a window with nothing in it, rather than throwing', () => {
    expect(toOverallStats(undefined)).toEqual({
      calls: 0,
      errors: 0,
      errorRate: 0,
      toolFailures: 0,
      sessions: 0,
      p50: null,
      p95: null,
      p99: null,
      maxLatencyMs: null,
    });
  });
});

describe('readSessionLimit', () => {
  it('defaults, and clamps to a maximum', () => {
    expect(readSessionLimit(undefined)).toBe(DEFAULT_SESSION_LIMIT);
    expect(readSessionLimit('10')).toBe(10);
    expect(readSessionLimit('100000')).toBe(MAX_SESSION_LIMIT);
    expect(readSessionLimit('0')).toBe(DEFAULT_SESSION_LIMIT);
    expect(readSessionLimit('1.5')).toBe(DEFAULT_SESSION_LIMIT);
  });
});

describe('toSessionSummary', () => {
  it('normalises a row', () => {
    const startedAt = new Date('2026-08-09T10:00:00Z');
    const lastSeen = new Date('2026-08-09T10:05:00Z');

    expect(
      toSessionSummary({
        sessionId: 'sess-1',
        calls: 12,
        errors: 1,
        toolFailures: 2,
        startedAt,
        lastSeen,
        durationMs: '300000',
        tools: ['search', 'write'],
        methods: ['tools/call'],
      }),
    ).toEqual({
      sessionId: 'sess-1',
      calls: 12,
      errors: 1,
      toolFailures: 2,
      startedAt,
      lastSeen,
      durationMs: 300000,
      tools: ['search', 'write'],
      methods: ['tools/call'],
    });
  });

  it('accepts timestamps that arrived as strings', () => {
    const summary = toSessionSummary({ sessionId: 's', startedAt: '2026-08-09T10:00:00Z', lastSeen: 'not a date' });

    expect(summary.startedAt).toEqual(new Date('2026-08-09T10:00:00Z'));
    expect(summary.lastSeen).toBeNull();
  });

  it('is empty rather than undefined when a session touched no tools', () => {
    expect(toSessionSummary({ sessionId: 's', tools: null, methods: undefined })).toMatchObject({
      tools: [],
      methods: [],
    });
  });
});
