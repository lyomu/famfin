import { Inject, Injectable } from '@nestjs/common';
import type { OnModuleDestroy } from '@nestjs/common';
import { createPrisma } from '@famfin/db';
import type { PrismaClient } from '@famfin/db';
import type { Env } from '@famfin/config';
import { ENV } from '../config/env.token.js';

@Injectable()
export class PrismaService implements OnModuleDestroy {
  readonly db: PrismaClient;
  constructor(@Inject(ENV) env: Env) {
    this.db = createPrisma(env.DATABASE_URL);
  }
  async onModuleDestroy(): Promise<void> {
    await this.db.$disconnect();
  }
}
