import { isBlockedIpv4, isBlockedIpv6, assertSafeToDial, readAllowPrivateTargets, Lookup } from './ssrf-guard';

const resolvesTo = (...addresses: { address: string; family: number }[]): Lookup => async () => addresses;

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

  it('rejects the trailing-dot and subdomain spellings of localhost', async () => {
    await expect(assertSafeToDial('localhost.')).rejects.toThrow('Blocked target address');
    await expect(assertSafeToDial('LOCALHOST')).rejects.toThrow('Blocked target address');
    await expect(assertSafeToDial('api.localhost')).rejects.toThrow('Blocked target address');
  });

  it('rejects a hostname that resolves to loopback', async () => {
    const lookup = resolvesTo({ address: '127.0.0.1', family: 4 });
    await expect(assertSafeToDial('rebound.example.com', { lookup })).rejects.toThrow(
      'resolves to 127.0.0.1',
    );
  });

  it('rejects a hostname that resolves to the cloud metadata endpoint', async () => {
    const lookup = resolvesTo({ address: '169.254.169.254', family: 4 });
    await expect(assertSafeToDial('metadata.example.com', { lookup })).rejects.toThrow('Blocked target address');
  });

  it('rejects a multi-homed hostname where only one address is internal', async () => {
    // The first address passes, so checking only the first would dial a
    // host whose other address is inside the network.
    const lookup = resolvesTo({ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 });
    await expect(assertSafeToDial('sneaky.example.com', { lookup })).rejects.toThrow('resolves to 10.0.0.5');
  });

  it('rejects a hostname that resolves to an internal IPv6 address', async () => {
    const lookup = resolvesTo({ address: 'fd00::1', family: 6 });
    await expect(assertSafeToDial('v6.example.com', { lookup })).rejects.toThrow('Blocked target address');
  });

  it('allows a hostname that resolves entirely to public addresses', async () => {
    const lookup = resolvesTo({ address: '93.184.216.34', family: 4 }, { address: '2606:4700::1111', family: 6 });
    await expect(assertSafeToDial('example.com', { lookup })).resolves.toBeUndefined();
  });

  it('allows a literal public IPv4 address', async () => {
    await expect(assertSafeToDial('93.184.216.34')).resolves.toBeUndefined();
  });

  it('rejects a bracketed IPv6 loopback, which is the form a URL hostname takes', async () => {
    await expect(assertSafeToDial('[::1]')).rejects.toThrow('Blocked target address');
  });

  describe('when private targets are allowed', () => {
    it('allows loopback so a local MCP server can be recorded', async () => {
      await expect(assertSafeToDial('127.0.0.1', { allowPrivate: true })).resolves.toBeUndefined();
      await expect(assertSafeToDial('localhost', { allowPrivate: true })).resolves.toBeUndefined();
      await expect(assertSafeToDial('[::1]', { allowPrivate: true })).resolves.toBeUndefined();
    });

    it('allows a private network address', async () => {
      await expect(assertSafeToDial('192.168.1.50', { allowPrivate: true })).resolves.toBeUndefined();
    });

    it('does not resolve the hostname at all', async () => {
      const lookup = jest.fn(async () => [{ address: '169.254.169.254', family: 4 }]);
      await expect(assertSafeToDial('anything.example.com', { allowPrivate: true, lookup })).resolves.toBeUndefined();
      expect(lookup).not.toHaveBeenCalled();
    });
  });
});

describe('readAllowPrivateTargets', () => {
  it('is off by default', () => {
    expect(readAllowPrivateTargets(undefined)).toBe(false);
    expect(readAllowPrivateTargets('')).toBe(false);
  });

  it('reads the affirmative spellings', () => {
    for (const value of ['true', 'TRUE', '1', 'yes', 'on', ' true ']) {
      expect(readAllowPrivateTargets(value)).toBe(true);
    }
  });

  it('does not read a negative spelling as truthy just because it is a non-empty string', () => {
    for (const value of ['false', 'FALSE', '0', 'no', 'off', 'nope']) {
      expect(readAllowPrivateTargets(value)).toBe(false);
    }
  });
});
