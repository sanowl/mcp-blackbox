import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ApiKeyGuard } from './api-key.guard';

function guardWith(configuredKey: string): ApiKeyGuard {
  const config = { get: () => configuredKey } as any;
  return new ApiKeyGuard(config);
}

function httpContext(request: Record<string, any>): ExecutionContext {
  return {
    getType: () => 'http',
    switchToHttp: () => ({ getRequest: () => ({ method: 'GET', headers: {}, query: {}, ...request }) }),
  } as unknown as ExecutionContext;
}

describe('ApiKeyGuard', () => {
  it('is open when no key is configured', () => {
    expect(guardWith('').canActivate(httpContext({ path: '/targets' }))).toBe(true);
  });

  it('rejects a request with no key', () => {
    expect(() => guardWith('s3cret').canActivate(httpContext({ path: '/targets' }))).toThrow(UnauthorizedException);
  });

  it('rejects a request with the wrong key', () => {
    const context = httpContext({ path: '/targets', headers: { authorization: 'Bearer nope' } });
    expect(() => guardWith('s3cret').canActivate(context)).toThrow(UnauthorizedException);
  });

  it('accepts a bearer token', () => {
    const context = httpContext({ path: '/targets', headers: { authorization: 'Bearer s3cret' } });
    expect(guardWith('s3cret').canActivate(context)).toBe(true);
  });

  it('accepts the x-api-key header', () => {
    const context = httpContext({ path: '/traces', headers: { 'x-api-key': 's3cret' } });
    expect(guardWith('s3cret').canActivate(context)).toBe(true);
  });

  it('accepts the query parameter', () => {
    const context = httpContext({ path: '/traces', query: { apiKey: 's3cret' } });
    expect(guardWith('s3cret').canActivate(context)).toBe(true);
  });

  it('leaves the proxy route open even when a key is configured', () => {
    expect(guardWith('s3cret').canActivate(httpContext({ path: '/t/abc-123' }))).toBe(true);
    expect(guardWith('s3cret').canActivate(httpContext({ path: '/t/abc-123/messages' }))).toBe(true);
  });

  it('lets a CORS preflight through', () => {
    const context = httpContext({ path: '/targets', method: 'OPTIONS' });
    expect(guardWith('s3cret').canActivate(context)).toBe(true);
  });

  it('leaves non-http contexts to their own transport', () => {
    const wsContext = { getType: () => 'ws' } as unknown as ExecutionContext;
    expect(guardWith('s3cret').canActivate(wsContext)).toBe(true);
  });
});
