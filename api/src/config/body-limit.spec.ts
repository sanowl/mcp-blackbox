import { DEFAULT_MAX_BODY, readBodyLimit } from './body-limit';

describe('readBodyLimit', () => {
  it('defaults when nothing is configured', () => {
    expect(readBodyLimit(undefined)).toBe(DEFAULT_MAX_BODY);
    expect(readBodyLimit('')).toBe(DEFAULT_MAX_BODY);
    expect(readBodyLimit('   ')).toBe(DEFAULT_MAX_BODY);
  });

  it('accepts the sizes body-parser understands', () => {
    expect(readBodyLimit('5mb')).toBe('5mb');
    expect(readBodyLimit('500kb')).toBe('500kb');
    expect(readBodyLimit('1.5mb')).toBe('1.5mb');
    expect(readBodyLimit('  10mb  ')).toBe('10mb');
  });

  it('falls back rather than passing junk to body-parser', () => {
    for (const junk of ['huge', '10 megabytes', 'mb', '-5mb', '10tb']) {
      expect(readBodyLimit(junk)).toBe(DEFAULT_MAX_BODY);
    }
  });

  it('defaults to something a real MCP payload fits inside', () => {
    expect(DEFAULT_MAX_BODY).toMatch(/^\d+mb$/);
    expect(Number(DEFAULT_MAX_BODY.replace('mb', ''))).toBeGreaterThanOrEqual(10);
  });
});
