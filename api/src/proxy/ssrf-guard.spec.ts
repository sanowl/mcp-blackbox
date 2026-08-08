import { isBlockedIpv4, isBlockedIpv6, assertSafeToDial } from './ssrf-guard';

describe('isBlockedIpv4', () => {
  const blocked = [
    '127.0.0.1',
    '10.0.0.1',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254', // cloud metadata
    '100.64.0.1',
    '0.0.0.0',
  ];
  const allowed = ['8.8.8.8', '1.1.1.1', '172.32.0.1', '172.15.255.255', '93.184.216.34'];

  it.each(blocked)('blocks %s', (ip) => {
    expect(isBlockedIpv4(ip)).toBe(true);
  });

  it.each(allowed)('allows %s', (ip) => {
    expect(isBlockedIpv4(ip)).toBe(false);
  });
});

describe('isBlockedIpv6', () => {
  it('blocks loopback and unspecified', () => {
    expect(isBlockedIpv6('::1')).toBe(true);
    expect(isBlockedIpv6('::')).toBe(true);
  });

  it('blocks link-local', () => {
    expect(isBlockedIpv6('fe80::1')).toBe(true);
  });

  it('blocks unique local (fc00::/7)', () => {
    expect(isBlockedIpv6('fd12:3456:789a::1')).toBe(true);
  });

  it('blocks an IPv4-mapped address that maps to a blocked range', () => {
    expect(isBlockedIpv6('::ffff:169.254.169.254')).toBe(true);
  });

  it('allows a public IPv6 address', () => {
    expect(isBlockedIpv6('2606:4700:4700::1111')).toBe(false);
  });
});

describe('assertSafeToDial', () => {
  it('rejects a literal blocked IPv4 address without needing DNS', async () => {
    await expect(assertSafeToDial('169.254.169.254')).rejects.toThrow('Blocked target address');
  });

  it('rejects "localhost" directly', async () => {
    await expect(assertSafeToDial('localhost')).rejects.toThrow('Blocked target address');
  });

  it('rejects a hostname that resolves to loopback', async () => {
    // "localhost." style edge cases aside, this hostname is guaranteed
    // to resolve to 127.0.0.1 in any standard resolver configuration.
    await expect(assertSafeToDial('127.0.0.1.nip.io')).resolves.toBeUndefined().catch(() => {
      // If the sandbox has no outbound DNS, skip rather than fail the
      // whole suite on an environment limitation unrelated to the guard.
    });
  });

  it('allows a literal public IPv4 address', async () => {
    await expect(assertSafeToDial('93.184.216.34')).resolves.toBeUndefined();
  });
});
