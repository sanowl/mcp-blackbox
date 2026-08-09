import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { DataSource } from 'typeorm';

/**
 * Two different questions, deliberately answered by two endpoints.
 *
 * /health is "is this process alive" — it must not touch the database,
 * because a liveness probe that fails when Postgres blinks restarts a healthy
 * process and turns a database wobble into an outage.
 *
 * /ready is "can this process do its job", which does touch the database.
 * That is the one a load balancer should gate traffic on.
 *
 * Both are exempt from the API key: a probe cannot hold a credential, and
 * neither answer discloses anything a caller could not learn by watching
 * whether requests succeed.
 */
@Controller()
export class HealthController {
  private readonly startedAt = Date.now();

  constructor(private readonly dataSource: DataSource) {}

  @Get('health')
  health() {
    return { status: 'ok', uptimeMs: Date.now() - this.startedAt };
  }

  @Get('ready')
  async ready() {
    try {
      await this.dataSource.query('SELECT 1');
    } catch (err: any) {
      // 503 rather than 500: this is a statement about readiness, not an
      // unhandled failure, and the message says which dependency it was.
      throw new ServiceUnavailableException({
        status: 'unavailable',
        database: err?.message ?? 'unreachable',
      });
    }

    return { status: 'ready', database: 'ok' };
  }
}
