import { Body, Controller, Param, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TargetsService } from '../targets/targets.service';
import { TracesService } from '../traces/traces.service';
import { forwardToTarget } from './forward-request';
import { classifyTrace } from './classify-trace';

@Controller('t')
export class ProxyController {
  constructor(
    private readonly targets: TargetsService,
    private readonly traces: TracesService,
    private readonly config: ConfigService,
  ) {}

  @Post(':targetId')
  async proxy(@Param('targetId') targetId: string, @Body() body: unknown) {
    const target = await this.targets.findOneOrFail(targetId);
    const timeoutMs = Number(this.config.get('PROXY_TIMEOUT_MS') ?? 10000);

    const result = await forwardToTarget(target.targetUrl, body, timeoutMs);
    const { status, errorDetail } = classifyTrace(result);

    await this.traces.record({
      targetId: target.id,
      requestBody: body,
      responseBody: result.responseBody,
      status,
      httpStatus: result.httpStatus,
      latencyMs: result.latencyMs,
      errorDetail,
    });

    if (status === 'error' && result.responseBody == null) {
      return { jsonrpc: '2.0', error: { code: -32000, message: errorDetail } };
    }
    return result.responseBody;
  }
}
