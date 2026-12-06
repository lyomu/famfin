import { AdminController } from './admin/admin.controller.js';
import {
  AdminSupportController,
  AdminAnnouncementsController,
  SupportController,
  AnnouncementsController,
} from './communications/controllers.js';
import { SupportService } from './communications/support.service.js';
import { AnnouncementsService } from './communications/announcements.service.js';
import { AdminAuthService } from './admin/auth.service.js';
import { AdminOperationsService } from './admin/operations.service.js';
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
import { IdempotencyService } from './common/idempotency.service.js';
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
import { BillingService } from './entitlement/billing.service.js';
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
} from './finance/finance.controller.js';
import { FinanceService } from './finance/finance.service.js';
import { GoalsController } from './goals/goals.controller.js';
import { GoalsService } from './goals/goals.service.js';
import { DebtsController } from './debts/debts.controller.js';
import { DebtsService } from './debts/debts.service.js';
import { BillsController } from './bills/bills.controller.js';
import { BillsService } from './bills/bills.service.js';
import { ReportsController } from './reports/reports.controller.js';
import { ReportsService } from './reports/reports.service.js';
import { PreferencesController } from './notifications/preferences.controller.js';
import { NotificationService } from './notifications/notification.service.js';

export interface AppOverrides {
  clock?: Clock;
}

@Module({})
export class AppModule {
  static register(env: Env, overrides: AppOverrides = {}): DynamicModule {
    return {
      module: AppModule,
      controllers: [
        AdminSupportController,
        AdminAnnouncementsController,
        SupportController,
        AnnouncementsController,
        AdminController,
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
        PreferencesController,
        GoalsController,
        DebtsController,
        BillsController,
      ],
      providers: [
        SupportService,
        AnnouncementsService,
        AdminAuthService,
        AdminOperationsService,
        { provide: ENV, useValue: env },
        { provide: CLOCK, useValue: overrides.clock ?? systemClock },
        PrismaService,
        RedisService,
        RateLimitService,
        CryptoService,
        AuditService,
        IdempotencyService,
        OutboxService,
        NotificationService,
        TokenService,
        SessionService,
        OtpService,
        AuthService,
        EntitlementService,
        BillingService,
        HouseholdsService,
        HealthService,
        FinanceService,
        GoalsService,
        DebtsService,
        BillsService,
        ReportsService,
        { provide: APP_FILTER, useClass: AllExceptionsFilter },
        // Order matters: throttle → authenticate → tenant/role/entitlement. Deny by default.
        { provide: APP_GUARD, useClass: ThrottleGuard },
        { provide: APP_GUARD, useClass: AuthGuard },
        { provide: APP_GUARD, useClass: HouseholdGuard },
      ],
    };
  }
}
