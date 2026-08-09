export interface Options {
  targetId: string;
  apiUrl: string;
  apiKey: string | null;
  sessionId: string | null;
  quiet: boolean;
  command: string;
  commandArgs: string[];
}

export class UsageError extends Error {}

export const USAGE = `mcp-blackbox-stdio — record a stdio MCP server by wrapping it

  mcp-blackbox-stdio --target <id> [options] -- <command> [args...]

  --target <id>      target to file traces under (or BLACKBOX_TARGET_ID)
  --api <url>        blackbox API (default http://localhost:3011, or BLACKBOX_API_URL)
  --key <key>        API key, if the API requires one (or BLACKBOX_API_KEY)
  --session <id>     label these calls as one session (default: a generated one)
  --quiet            do not report to stderr what is being recorded

Everything after -- is the server to run, launched exactly as given:

  mcp-blackbox-stdio --target 8e4b… -- npx -y @modelcontextprotocol/server-filesystem /tmp
`;

/**
 * Parses the wrapper's own arguments and hands the rest to the child untouched.
 *
 * The `--` is required rather than inferred. A stdio server's command line has
 * flags of its own, and guessing where ours stop is how a wrapper ends up
 * eating an argument the server needed.
 */
export function parseArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): Options {
  const separator = argv.indexOf('--');
  if (separator === -1) {
    throw new UsageError('Missing --, which separates these options from the server to run');
  }

  const own = argv.slice(0, separator);
  const rest = argv.slice(separator + 1);

  if (rest.length === 0) {
    throw new UsageError('Nothing to run after --');
  }

  const flags = new Map<string, string>();
  let quiet = false;

  for (let index = 0; index < own.length; index++) {
    const flag = own[index];

    if (flag === '--quiet') {
      quiet = true;
      continue;
    }

    if (!flag.startsWith('--')) {
      throw new UsageError(`Unexpected argument before --: ${flag}`);
    }

    const [name, inlineValue] = splitFlag(flag);
    const value = inlineValue ?? own[++index];

    if (value === undefined) throw new UsageError(`${name} needs a value`);
    if (!KNOWN_FLAGS.includes(name)) throw new UsageError(`Unknown option: ${name}`);

    flags.set(name, value);
  }

  const targetId = flags.get('--target') ?? env.BLACKBOX_TARGET_ID ?? '';
  if (targetId === '') {
    throw new UsageError('--target is required (or set BLACKBOX_TARGET_ID)');
  }

  return {
    targetId,
    apiUrl: stripTrailingSlash(flags.get('--api') ?? env.BLACKBOX_API_URL ?? 'http://localhost:3011'),
    apiKey: flags.get('--key') ?? env.BLACKBOX_API_KEY ?? null,
    sessionId: flags.get('--session') ?? env.BLACKBOX_SESSION_ID ?? null,
    quiet,
    command: rest[0],
    commandArgs: rest.slice(1),
  };
}

const KNOWN_FLAGS = ['--target', '--api', '--key', '--session'];

function splitFlag(flag: string): [string, string | undefined] {
  const equals = flag.indexOf('=');
  return equals === -1 ? [flag, undefined] : [flag.slice(0, equals), flag.slice(equals + 1)];
}

function stripTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}
