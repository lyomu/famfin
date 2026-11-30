import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import type { Env } from '@famfin/config';
import { ENV } from '../config/env.token.js';

@Injectable()
export class RedisService implements OnModuleDestroy {
  readonly client: Redis;
  readonly prefix: string;
  constructor(@Inject(ENV) env: Env) {
    this.prefix = env.REDIS_KEY_PREFIX;
    this.client = new Redis(env.REDIS_URL, { maxRetriesPerRequest: 2 });
    this.client.on('error', () => undefined);
  }
  key(...parts: string[]): string {
    return this.prefix + parts.join(':');
  }
  async onModuleDestroy(): Promise<void> {
    this.client.disconnect();
  }
}
