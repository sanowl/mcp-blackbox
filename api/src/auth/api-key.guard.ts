import { CanActivate, ExecutionContext, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { API_KEY_ENV, isUnguardedPath, matchesApiKey, presentedKey } from './api-key';

/**
 * Guards the management API when BLACKBOX_API_KEY is set. Unset means
 * open, which keeps the local/personal setup in the README working
 * unchanged — but the key is the only thing standing between a reachable
 * deployment and its trace store, which holds full request and response
 * bodies.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  private readonly logger = new Logger(ApiKeyGuard.name);
  private warned = false;

  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') return true;

    const configured = this.config.get<string>(API_KEY_ENV) ?? '';
    if (!configured) {
      this.warnOnce();
      return true;
    }

    const request = context.switchToHttp().getRequest<Request>();
    if (request.method === 'OPTIONS') return true;
    if (isUnguardedPath(request.path)) return true;

    const presented = presentedKey({
      authorization: request.headers.authorization,
      apiKeyHeader: header(request, 'x-api-key'),
      apiKeyQuery: typeof request.query?.apiKey === 'string' ? request.query.apiKey : undefined,
    });

    if (!matchesApiKey(presented, configured)) {
      throw new UnauthorizedException('A valid API key is required');
    }

    return true;
  }

  private warnOnce() {
    if (this.warned) return;
    this.warned = true;
    this.logger.warn(`${API_KEY_ENV} is not set — the management API is unauthenticated`);
  }
}

function header(request: Request, name: string): string | undefined {
  const value = request.headers[name];
  return typeof value === 'string' ? value : undefined;
}
