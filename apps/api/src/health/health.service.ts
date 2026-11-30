import { Inject, Injectable } from '@nestjs/common';
import { probePostgres, probeRedis } from '@famfin/config';
import type { Env } from '@famfin/config';
import type { ReadyResponse } from '@famfin/contracts';
import { ENV } from '../config/env.token.js';

@Injectable()
export class HealthService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  async ready(): Promise<ReadyResponse> {
    const [postgres, redis] = await Promise.all([
      probePostgres(this.env.DATABASE_URL),
      probeRedis(this.env.REDIS_URL),
    ]);
    return {
      status: postgres.ok && redis.ok ? 'ok' : 'unavailable',
      dependencies: { postgres, redis },
    };
  }
}
