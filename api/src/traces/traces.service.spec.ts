import { TracesService } from './traces.service';
import { PLACEHOLDER } from '../redaction/redact';

function serviceWith(env: Record<string, string> = {}) {
  const saved: any[] = [];
  const broadcast: any[] = [];

  const repo = {
    create: (entity: any) => entity,
    save: (entity: any) => {
      saved.push(entity);
      return Promise.resolve({ id: 'trace-1', ...entity });
    },
  } as any;

  const events = { broadcastTrace: (trace: any) => broadcast.push(trace) } as any;
  const config = { get: (key: string) => env[key] } as any;

  return { service: new TracesService(repo, events, config), saved, broadcast };
}

const baseInput = {
  targetId: 'target-1',
  status: 'ok' as const,
  httpStatus: 200,
  latencyMs: 12,
  errorDetail: null,
};

describe('TracesService.record', () => {
  it('redacts credentials in the request before storing', async () => {
    const { service, saved } = serviceWith();

    await service.record({
      ...baseInput,
      requestBody: { method: 'tools/call', params: { arguments: { password: 'hunter2', q: 'docs' } } },
      responseBody: null,
    });

    expect(saved[0].requestBody).toEqual({
      method: 'tools/call',
      params: { arguments: { password: PLACEHOLDER, q: 'docs' } },
    });
  });

  it('redacts credentials the target sent back', async () => {
    const { service, saved } = serviceWith();

    await service.record({
      ...baseInput,
      requestBody: null,
      responseBody: { result: { apiKey: 'sk-live-1', content: 'kept' } },
    });

    expect(saved[0].responseBody).toEqual({ result: { apiKey: PLACEHOLDER, content: 'kept' } });
  });

  it('broadcasts the redacted trace, not the original', async () => {
    const { service, broadcast } = serviceWith();

    await service.record({ ...baseInput, requestBody: { token: 'live-token' }, responseBody: null });

    expect(JSON.stringify(broadcast[0])).not.toContain('live-token');
    expect(broadcast[0].requestBody).toEqual({ token: PLACEHOLDER });
  });

  it('does not mutate the caller’s payload', async () => {
    const { service } = serviceWith();
    const requestBody = { token: 'original' };

    await service.record({ ...baseInput, requestBody, responseBody: null });

    expect(requestBody.token).toBe('original');
  });

  it('honours REDACT_KEYS', async () => {
    const { service, saved } = serviceWith({ REDACT_KEYS: 'customerRef' });

    await service.record({ ...baseInput, requestBody: { customerRef: 'c-1', keep: 'yes' }, responseBody: null });

    expect(saved[0].requestBody).toEqual({ customerRef: PLACEHOLDER, keep: 'yes' });
  });

  it('honours REDACT_PATHS', async () => {
    const { service, saved } = serviceWith({ REDACT_PATHS: 'params.arguments.query' });

    await service.record({
      ...baseInput,
      requestBody: { params: { arguments: { query: 'secret', limit: 5 } } },
      responseBody: null,
    });

    expect(saved[0].requestBody).toEqual({ params: { arguments: { query: PLACEHOLDER, limit: 5 } } });
  });

  it('still pins failures', async () => {
    const { service, saved } = serviceWith();

    await service.record({ ...baseInput, status: 'error', requestBody: null, responseBody: null });

    expect(saved[0].pinned).toBe(true);
  });

  it('leaves successful calls unpinned', async () => {
    const { service, saved } = serviceWith();

    await service.record({ ...baseInput, requestBody: null, responseBody: null });

    expect(saved[0].pinned).toBe(false);
  });
});
