import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import type { Env } from '@famfin/config';
import { AuthController } from './auth/auth.controller.js';
import { AuthService } from './auth/auth.service.js';
import { OtpService } from './auth/otp.service.js';
import { SessionService } from './auth/session.service.js';
import { TokenService } from './auth/token.service.js';
import { AuditService } from './common/audit.service.js';
import { systemClock } from './common/clock.js';
import type { Clock } from './common/clock.js';
import { CryptoService } from './common/crypto.service.js';
import { AllExceptionsFilter } from './common/errors.js';
import { AuthGuard, HouseholdGuard, ThrottleGuard } from './common/guards.js';
import { OutboxService } from './common/outbox.service.js';
import { PrismaService } from './common/prisma.service.js';
import { RateLimitService } from './common/rate-limit.service.js';
import { RedisService } from './common/redis.service.js';
import { CLOCK, ENV } from './config/env.token.js';
import { BillingController } from './entitlement/billing.controller.js';
import { EntitlementService } from './entitlement/entitlement.service.js';
import { HealthController } from './health/health.controller.js';
import { HealthService } from './health/health.service.js';
import { HouseholdController, HouseholdsController } from './households/households.controller.js';
import { HouseholdsService } from './households/households.service.js';
import { UsersController } from './users/users.controller.js';
import {
  CategoriesController,
  TransactionsController,
  BudgetsController,
  ReportsController,
} from './finance/finance.controller.js';
import { FinanceService } from './finance/finance.service.js';

export interface AppOverrides {
  clock?: Clock;
}

@Module({})
export class AppModule {
  static register(env: Env, overrides: AppOverrides = {}): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        HealthController,
        AuthController,
        UsersController,
        HouseholdsController,
        HouseholdController,
        BillingController,
        CategoriesController,
        TransactionsController,
        BudgetsController,
        ReportsController,
      ],
      providers: [
        { provide: ENV, useValue: env },
        { provide: CLOCK, useValue: overrides.clock ?? systemClock },
        PrismaService,
        RedisService,
        RateLimitService,
        CryptoService,
        AuditService,
        OutboxService,
        TokenService,
        SessionService,
        OtpService,
        AuthService,
        EntitlementService,
        HouseholdsService,
        HealthService,
        FinanceService,
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        // Order matters: throttle → authenticate → tenant/role/entitlement. Deny by default.
        { provide: APP_GUARD, useClass: ThrottleGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: HouseholdGuard },
      ],
    };
  }
}
