import { DEFAULT_MAX_CHANGES, diffJson } from './diff-json';

describe('diffJson', () => {
  it('calls two identical bodies identical', () => {
    const body = { jsonrpc: '2.0', id: 1, result: { tools: [{ name: 'search' }] } };
    expect(diffJson(body, structuredClone(body))).toMatchObject({ identical: true, changes: [], changeCount: 0 });
  });

  it('does not care about key order, which is not a regression', () => {
    expect(diffJson({ a: 1, b: 2 }, { b: 2, a: 1 }).identical).toBe(true);
  });

  it('reports a changed leaf with both values', () => {
    const diff = diffJson({ result: { count: 3 } }, { result: { count: 4 } });

    expect(diff.identical).toBe(false);
    expect(diff.changes).toEqual([{ path: 'result.count', kind: 'changed', before: 3, after: 4 }]);
  });

  it('reports an added key', () => {
    const diff = diffJson({ result: {} }, { result: { warning: 'deprecated' } });
    expect(diff.changes).toEqual([{ path: 'result.warning', kind: 'added', after: 'deprecated' }]);
  });

  it('reports a removed key', () => {
    const diff = diffJson({ result: { cursor: 'abc' } }, { result: {} });
    expect(diff.changes).toEqual([{ path: 'result.cursor', kind: 'removed', before: 'abc' }]);
  });

  it('walks into arrays by index', () => {
    const diff = diffJson(
      { content: [{ text: 'one' }, { text: 'two' }] },
      { content: [{ text: 'one' }, { text: 'CHANGED' }] },
    );

    expect(diff.changes).toEqual([
      { path: 'content.1.text', kind: 'changed', before: 'two', after: 'CHANGED' },
    ]);
  });

  it('reports a longer array as additions', () => {
    const diff = diffJson({ items: [1] }, { items: [1, 2, 3] });

    expect(diff.changes).toEqual([
      { path: 'items.1', kind: 'added', after: 2 },
      { path: 'items.2', kind: 'added', after: 3 },
    ]);
  });

  it('reports a shorter array as removals', () => {
    const diff = diffJson({ items: [1, 2] }, { items: [1] });
    expect(diff.changes).toEqual([{ path: 'items.1', kind: 'removed', before: 2 }]);
  });

  it('treats a type change as one change rather than walking into it', () => {
    const diff = diffJson({ result: { tools: [] } }, { result: 'none' });

    expect(diff.changes).toEqual([
      { path: 'result', kind: 'changed', before: { tools: [] }, after: 'none' },
    ]);
  });

  it('does not confuse a number with its string spelling', () => {
    expect(diffJson({ status: 200 }, { status: '200' }).identical).toBe(false);
  });

  it('treats null and a missing key as different things', () => {
    expect(diffJson({ a: null }, {}).changes).toEqual([{ path: 'a', kind: 'removed', before: null }]);
    expect(diffJson({ a: null }, { a: null }).identical).toBe(true);
  });

  it('diffs bodies that are not objects at all', () => {
    expect(diffJson('same', 'same').identical).toBe(true);
    expect(diffJson('before', 'after').changes).toEqual([
      { path: '', kind: 'changed', before: 'before', after: 'after' },
    ]);
    expect(diffJson(null, { a: 1 }).identical).toBe(false);
  });

  describe('ignored paths', () => {
    it('ignores an exact path', () => {
      const diff = diffJson(
        { result: { at: '2026-01-01T00:00:00Z', text: 'same' } },
        { result: { at: '2026-08-09T00:00:00Z', text: 'same' } },
        { ignorePaths: ['result.at'] },
      );

      expect(diff.identical).toBe(true);
    });

    it('ignores at any depth with **', () => {
      const diff = diffJson(
        { result: { items: [{ id: 'a1' }, { id: 'a2' }] } },
        { result: { items: [{ id: 'b1' }, { id: 'b2' }] } },
        { ignorePaths: ['**.id'] },
      );

      expect(diff.identical).toBe(true);
    });

    it('ignores one segment with *', () => {
      const diff = diffJson({ a: { n: 1 }, b: { n: 1 } }, { a: { n: 2 }, b: { n: 2 } }, { ignorePaths: ['*.n'] });
      expect(diff.identical).toBe(true);
    });

    it('still reports what was not ignored', () => {
      const diff = diffJson(
        { result: { at: 'then', text: 'one' } },
        { result: { at: 'now', text: 'two' } },
        { ignorePaths: ['result.at'] },
      );

      expect(diff.changes).toEqual([{ path: 'result.text', kind: 'changed', before: 'one', after: 'two' }]);
    });

    it('ignoring a subtree ignores everything under it', () => {
      const diff = diffJson({ meta: { a: 1, b: { c: 2 } } }, { meta: { a: 9, b: { c: 9 } } }, { ignorePaths: ['meta'] });
      expect(diff.identical).toBe(true);
    });
  });

  describe('when there are a great many changes', () => {
    const before = { items: Array.from({ length: 500 }, (_, i) => ({ n: i })) };
    const after = { items: Array.from({ length: 500 }, (_, i) => ({ n: i + 1 })) };

    it('reports the true count even when it lists fewer', () => {
      const diff = diffJson(before, after);

      expect(diff.changeCount).toBe(500);
      expect(diff.changes).toHaveLength(DEFAULT_MAX_CHANGES);
      expect(diff.capped).toBe(true);
    });

    it('honours a caller-supplied cap', () => {
      const diff = diffJson(before, after, { maxChanges: 5 });

      expect(diff.changes).toHaveLength(5);
      expect(diff.changeCount).toBe(500);
      expect(diff.capped).toBe(true);
    });

    it('is not capped when everything fits', () => {
      expect(diffJson({ a: 1 }, { a: 2 }).capped).toBe(false);
    });
  });
});
