import { UsageError, parseArgs } from './args';

const noEnv = {} as NodeJS.ProcessEnv;

describe('parseArgs', () => {
  it('reads the target and the command to run', () => {
    const options = parseArgs(['--target', 't-1', '--', 'npx', '-y', 'server-filesystem', '/tmp'], noEnv);

    expect(options).toMatchObject({
      targetId: 't-1',
      command: 'npx',
      commandArgs: ['-y', 'server-filesystem', '/tmp'],
    });
  });

  it('defaults the API to the local one', () => {
    expect(parseArgs(['--target', 't-1', '--', 'server'], noEnv).apiUrl).toBe('http://localhost:3011');
  });

  it('accepts --flag=value as well as --flag value', () => {
    const options = parseArgs(['--target=t-1', '--api=http://blackbox:3011', '--', 'server'], noEnv);
    expect(options).toMatchObject({ targetId: 't-1', apiUrl: 'http://blackbox:3011' });
  });

  it('strips a trailing slash off the API url so paths do not double up', () => {
    expect(parseArgs(['--target', 't', '--api', 'http://x:3011/', '--', 's'], noEnv).apiUrl).toBe('http://x:3011');
  });

  it('falls back to the environment', () => {
    const env = {
      BLACKBOX_TARGET_ID: 't-env',
      BLACKBOX_API_URL: 'http://env:3011',
      BLACKBOX_API_KEY: 'k-env',
      BLACKBOX_SESSION_ID: 's-env',
    } as NodeJS.ProcessEnv;

    expect(parseArgs(['--', 'server'], env)).toMatchObject({
      targetId: 't-env',
      apiUrl: 'http://env:3011',
      apiKey: 'k-env',
      sessionId: 's-env',
    });
  });

  it('prefers a flag over the environment', () => {
    const env = { BLACKBOX_TARGET_ID: 't-env' } as NodeJS.ProcessEnv;
    expect(parseArgs(['--target', 't-flag', '--', 'server'], env).targetId).toBe('t-flag');
  });

  it('leaves the key and session unset when nothing supplies them', () => {
    const options = parseArgs(['--target', 't', '--', 'server'], noEnv);
    expect(options.apiKey).toBeNull();
    expect(options.sessionId).toBeNull();
  });

  it('reads --quiet without a value', () => {
    expect(parseArgs(['--target', 't', '--quiet', '--', 'server'], noEnv).quiet).toBe(true);
    expect(parseArgs(['--target', 't', '--', 'server'], noEnv).quiet).toBe(false);
  });

  describe('the server command is passed through untouched', () => {
    it('keeps flags that look like ours', () => {
      // The whole reason -- is required: --target here belongs to the server.
      const options = parseArgs(['--target', 't-1', '--', 'my-server', '--target', 'something-else', '--quiet'], noEnv);

      expect(options.targetId).toBe('t-1');
      expect(options.commandArgs).toEqual(['--target', 'something-else', '--quiet']);
    });

    it('keeps a lone -- in the server arguments', () => {
      const options = parseArgs(['--target', 't', '--', 'sh', '-c', 'echo --'], noEnv);
      expect(options.commandArgs).toEqual(['-c', 'echo --']);
    });
  });

  describe('refusals', () => {
    it('needs the separator', () => {
      expect(() => parseArgs(['--target', 't', 'server'], noEnv)).toThrow(UsageError);
    });

    it('needs something to run after it', () => {
      expect(() => parseArgs(['--target', 't', '--'], noEnv)).toThrow(/Nothing to run/);
    });

    it('needs a target from somewhere', () => {
      expect(() => parseArgs(['--', 'server'], noEnv)).toThrow(/--target is required/);
    });

    it('rejects an unknown option rather than ignoring it', () => {
      expect(() => parseArgs(['--target', 't', '--colour', 'blue', '--', 's'], noEnv)).toThrow(/Unknown option/);
    });

    it('rejects a bare argument before the separator', () => {
      expect(() => parseArgs(['server', '--target', 't', '--', 's'], noEnv)).toThrow(/Unexpected argument/);
    });

    it('rejects a flag with no value', () => {
      expect(() => parseArgs(['--target', '--', 's'], noEnv)).toThrow(UsageError);
    });
  });
});
