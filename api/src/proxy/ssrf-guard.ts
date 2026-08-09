import { promises as dns } from 'dns';

/**
 * Blocks the ranges that matter for SSRF: loopback, RFC1918 private
 * space, link-local (which is where cloud metadata endpoints like
 * 169.254.169.254 live), carrier-grade NAT, and "this network".
 */
export function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => Number.isNaN(p) || p < 0 || p > 255)) return false;
  const [a, b] = parts;

  if (a === 127) return true; // loopback
  if (a === 10) return true; // private
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 169 && b === 254) return true; // link-local, includes cloud metadata
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 0) return true; // "this network"
  return false;
}

export function isBlockedIpv6(ip: string): boolean {
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return true; // loopback / unspecified
  if (lower.startsWith('fe80:')) return true; // link-local
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // unique local, fc00::/7
  if (lower.startsWith('::ffff:')) {
    const embedded = lower.slice('::ffff:'.length);
    return isBlockedIpv4(embedded);
  }
  return false;
}

export function isBlockedIp(ip: string, family: number): boolean {
  return family === 6 ? isBlockedIpv6(ip) : isBlockedIpv4(ip);
}

function isIpv4Literal(host: string): boolean {
  return /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(host);
}

export interface ResolvedAddress {
  address: string;
  family: number;
}

export type Lookup = (hostname: string) => Promise<ResolvedAddress[]>;

export interface DialOptions {
  /**
   * Whether a target on loopback or a private network is allowed.
   *
   * Off by default, because a hosted blackbox with an open target
   * registration endpoint is otherwise a request forger pointed at its own
   * network. On for local use, because the single most common thing anyone
   * wants to record is an MCP server they are running on localhost — and a
   * recorder that cannot record the server you are developing is a
   * recorder nobody can use.
   */
  allowPrivate?: boolean;
  /** Injectable so the guard can be tested without depending on a resolver. */
  lookup?: Lookup;
}

const defaultLookup: Lookup = async (hostname) => {
  const results = await dns.lookup(hostname, { all: true });
  return results.map(({ address, family }) => ({ address, family }));
};

/**
 * Resolves the hostname the same way the actual outbound request will,
 * and throws if that resolves to a blocked address. Called immediately
 * before dialing, not just at target registration — a hostname can
 * point somewhere safe when it's registered and somewhere internal by
 * the time a request is actually made.
 *
 * Every address a hostname resolves to is checked, not just the first.
 * A multi-homed name that answers with one public address and one
 * internal one would otherwise pass the guard and then be dialed on
 * whichever address the connect happened to pick.
 */
export async function assertSafeToDial(hostname: string, options: DialOptions = {}): Promise<void> {
  if (options.allowPrivate) return;

  if (hostname.includes(':') && !isIpv4Literal(hostname)) {
    if (isBlockedIpv6(stripBrackets(hostname))) {
      throw new Error(`Blocked target address: ${hostname}`);
    }
    return;
  }

  if (isIpv4Literal(hostname)) {
    if (isBlockedIpv4(hostname)) {
      throw new Error(`Blocked target address: ${hostname}`);
    }
    return;
  }

  if (isLoopbackName(hostname)) {
    throw new Error(`Blocked target address: ${hostname}`);
  }

  const resolved = await (options.lookup ?? defaultLookup)(hostname);
  const blocked = resolved.find(({ address, family }) => isBlockedIp(address, family));
  if (blocked) {
    throw new Error(`Blocked target address: ${hostname} resolves to ${blocked.address}`);
  }
}

/**
 * `localhost` never reaches the resolver, and neither does the trailing-dot
 * form that bypasses a naive string comparison while resolving to exactly
 * the same place.
 */
function isLoopbackName(hostname: string): boolean {
  const name = hostname.toLowerCase().replace(/\.$/, '');
  return name === 'localhost' || name.endsWith('.localhost');
}

function stripBrackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
}

/**
 * Parses the opt-in. Only the affirmative spellings count, so
 * ALLOW_PRIVATE_TARGETS=false reads as false rather than as a non-empty
 * string — which is how a flag like this usually ends up inverted.
 */
export function readAllowPrivateTargets(value: string | undefined): boolean {
  const normalized = (value ?? '').trim().toLowerCase();
  return normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'on';
}
