import { NEVER_FORWARDED, readForwardHeaders } from './forward-headers';

describe('readForwardHeaders', () => {
  it('is empty when nothing is configured', () => {
    expect(readForwardHeaders(undefined)).toEqual([]);
    expect(readForwardHeaders('')).toEqual([]);
    expect(readForwardHeaders('   ')).toEqual([]);
  });

  it('reads a comma separated list, normalised to lower case', () => {
    expect(readForwardHeaders('X-Api-Key, X-Tenant')).toEqual(['x-api-key', 'x-tenant']);
  });

  it('drops duplicates however they were cased', () => {
    expect(readForwardHeaders('x-api-key,X-API-KEY')).toEqual(['x-api-key']);
  });

  it('refuses the headers that describe the connection rather than the request', () => {
    for (const name of NEVER_FORWARDED) {
      expect(readForwardHeaders(name)).toEqual([]);
    }
  });

  it('keeps the allowed names when a denied one is in the same list', () => {
    expect(readForwardHeaders('x-api-key,host,content-length')).toEqual(['x-api-key']);
  });

  it('refuses anything that is not a valid header name', () => {
    expect(readForwardHeaders('x api key')).toEqual([]);
    expect(readForwardHeaders('x-api-key: injected')).toEqual([]);
    expect(readForwardHeaders('x-bad\nx-worse')).toEqual([]);
    expect(readForwardHeaders('"quoted"')).toEqual([]);
  });
});
