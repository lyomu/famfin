import { Controller, Get, HttpCode, Inject, ServiceUnavailableException } from '@nestjs/common';
import { ApiOkResponse, ApiServiceUnavailableResponse, ApiTags } from '@nestjs/swagger';
import type { LiveResponse, ReadyResponse } from '@famfin/contracts';
import { Public } from '../common/decorators.js';
import { HealthService } from './health.service.js';

@ApiTags('health')
@Public()
@Controller('health')
export class HealthController {
  constructor(@Inject(HealthService) private readonly health: HealthService) {}

  /** Process liveness only. Never touches dependencies. */
  @Get('live')
  @HttpCode(200)
  @ApiOkResponse({ description: 'Process is running' })
  live(): LiveResponse {
    return { status: 'ok' };
  }

  /** Readiness: real PostgreSQL and Redis round trips. Returns 503 if any dependency is down. */
  @Get('ready')
  @ApiOkResponse({ description: 'All dependencies reachable' })
  @ApiServiceUnavailableResponse({ description: 'A dependency is unreachable' })
  async ready(): Promise<ReadyResponse> {
    const result = await this.health.ready();
    if (result.status !== 'ok') throw new ServiceUnavailableException(result);
    return result;
  }
}
