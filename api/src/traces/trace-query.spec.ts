import { ILike } from 'typeorm';
import { DEFAULT_TRACE_LIMIT, MAX_TRACE_LIMIT, buildTraceWhere, isTraceStatus, readLimit } from './trace-query';

describe('readLimit', () => {
  it('falls back when the limit is missing or unusable', () => {
    for (const raw of [undefined, '', 'abc', '0', '-5', '1.5']) {
      expect(readLimit(raw)).toBe(DEFAULT_TRACE_LIMIT);
    }
  });

  it('honours a sensible limit', () => {
    expect(readLimit('25')).toBe(25);
  });

  it('caps a limit that would drag the whole table back', () => {
    expect(readLimit('100000')).toBe(MAX_TRACE_LIMIT);
  });
});

describe('isTraceStatus', () => {
  it('accepts only the two real statuses', () => {
    expect(isTraceStatus('ok')).toBe(true);
    expect(isTraceStatus('error')).toBe(true);
    expect(isTraceStatus('failed')).toBe(false);
    expect(isTraceStatus('')).toBe(false);
  });
});

describe('buildTraceWhere', () => {
  it('is empty when nothing was asked for', () => {
    expect(buildTraceWhere({})).toEqual({});
  });

  it('filters by target', () => {
    expect(buildTraceWhere({ targetId: 't-1' })).toEqual({ targetId: 't-1' });
  });

  it('filters by method, tool and session', () => {
    expect(buildTraceWhere({ method: 'tools/call', tool: 'search_docs', sessionId: 's-1' })).toEqual({
      rpcMethod: 'tools/call',
      toolName: 'search_docs',
      sessionId: 's-1',
    });
  });

  it('accepts a real status and ignores a made-up one', () => {
    expect(buildTraceWhere({ status: 'error' })).toEqual({ status: 'error' });
    expect(buildTraceWhere({ status: 'exploded' })).toEqual({});
  });

  it('turns a wildcard tool into a pattern match', () => {
    expect(buildTraceWhere({ tool: 'search_*' })).toEqual({ toolName: ILike('search_%') });
  });

  it('filters to tool-level failures only when asked', () => {
    expect(buildTraceWhere({ toolFailed: 'true' })).toEqual({ toolFailed: true });
    expect(buildTraceWhere({ toolFailed: 'false' })).toEqual({});
  });

  it('combines filters', () => {
    expect(buildTraceWhere({ targetId: 't-1', status: 'error', method: 'tools/call' })).toEqual({
      targetId: 't-1',
      status: 'error',
      rpcMethod: 'tools/call',
    });
  });
});
