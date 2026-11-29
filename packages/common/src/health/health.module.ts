import { Controller, type DynamicModule, Get, Inject, Module, Optional, type Provider, Res } from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { Public } from '../auth/decorators.js';
import { errorMessage, withTimeout } from '../util/index.js';

/** Named readiness checks; each throws when its dependency is unhealthy. */
export type HealthChecks = Record<string, () => Promise<unknown>>;

export const HEALTH_CHECKS = Symbol('HL_HEALTH_CHECKS');
export const SERVICE_INFO = Symbol('HL_SERVICE_INFO');

export interface ServiceInfo {
  service: string;
  version: string;
}

@ApiTags('health')
@Controller('health')
class HealthController {
  private readonly startedAt = Date.now();

  constructor(
    @Inject(SERVICE_INFO) private readonly info: ServiceInfo,
    @Optional() @Inject(HEALTH_CHECKS) private readonly checks?: HealthChecks,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Liveness / readiness probe used by Docker, ALB target groups and ECS' })
  @ApiOkResponse({ description: 'Service and its dependencies are healthy (503 otherwise)' })
  async check(@Res({ passthrough: true }) res: Response): Promise<Record<string, unknown>> {
    const results: Record<string, { status: 'up' | 'down'; latencyMs: number; error?: string }> = {};
    let healthy = true;
    for (const [name, fn] of Object.entries(this.checks ?? {})) {
      const started = Date.now();
      try {
        await withTimeout(fn(), 2_500, `${name} check`);
        results[name] = { status: 'up', latencyMs: Date.now() - started };
      } catch (err) {
        healthy = false;
        results[name] = { status: 'down', latencyMs: Date.now() - started, error: errorMessage(err) };
      }
    }
    res.status(healthy ? 200 : 503);
    return {
      status: healthy ? 'ok' : 'error',
      service: this.info.service,
      version: this.info.version,
      uptimeSeconds: Math.round((Date.now() - this.startedAt) / 1000),
      checks: results,
    };
  }
}

@Module({})
export class HealthModule {
  /** `checks` is a provider for HEALTH_CHECKS (useFactory with injected dependencies). */
  static forRoot(info: ServiceInfo, checks?: Omit<Extract<Provider, { useFactory: unknown }>, 'provide'>): DynamicModule {
    const providers: Provider[] = [{ provide: SERVICE_INFO, useValue: info }];
    if (checks) providers.push({ ...checks, provide: HEALTH_CHECKS } as Provider);
    return { module: HealthModule, controllers: [HealthController], providers };
  }
}
