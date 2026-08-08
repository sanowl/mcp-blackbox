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

/**
 * Resolves the hostname the same way the actual outbound request will,
 * and throws if that resolves to a blocked address. Called immediately
 * before dialing, not just at target registration — a hostname can
 * point somewhere safe when it's registered and somewhere internal by
 * the time a request is actually made.
 */
export async function assertSafeToDial(hostname: string): Promise<void> {
  if (hostname.includes(':') && !isIpv4Literal(hostname)) {
    if (isBlockedIpv6(hostname)) {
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

  if (hostname === 'localhost') {
    throw new Error('Blocked target address: localhost');
  }

  const { address, family } = await dns.lookup(hostname);
  if (isBlockedIp(address, family)) {
    throw new Error(`Blocked target address: ${hostname} resolves to ${address}`);
  }
}
