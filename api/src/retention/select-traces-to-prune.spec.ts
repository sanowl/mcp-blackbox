import { selectTracesToPrune } from './select-traces-to-prune';

function trace(id: string, pinned: boolean, secondsAgo: number) {
  return { id, pinned, timestamp: new Date(Date.now() - secondsAgo * 1000) };
}

describe('selectTracesToPrune', () => {
  it('keeps everything when under the limit', () => {
    const traces = [trace('a', false, 3), trace('b', false, 2), trace('c', false, 1)];
    expect(selectTracesToPrune(traces, 10)).toEqual([]);
  });

  it('prunes the oldest non-pinned traces beyond the limit', () => {
    const traces = [trace('newest', false, 1), trace('middle', false, 2), trace('oldest', false, 3)];
    expect(selectTracesToPrune(traces, 2)).toEqual(['oldest']);
  });

  it('never prunes a pinned trace, no matter how old', () => {
    const traces = [trace('newest', false, 1), trace('old-pinned', true, 100), trace('old-unpinned', false, 99)];
    expect(selectTracesToPrune(traces, 1)).toEqual(['old-unpinned']);
  });

  it('returns an empty list when every trace is pinned', () => {
    const traces = [trace('a', true, 1), trace('b', true, 2)];
    expect(selectTracesToPrune(traces, 0)).toEqual([]);
  });
});
