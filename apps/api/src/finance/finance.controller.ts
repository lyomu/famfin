import {
  applyDecorators,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { HouseholdScoped, Roles } from '../common/decorators.js';
import type { AppRequest } from '../common/request.js';
import { HouseholdsService } from '../households/households.service.js';
import {
  BudgetQuery,
  CategoryQuery,
  CreateBudgetDto,
  CreateCategoryDto,
  CreateTransactionDto,
  IdParam,
  PatchBudgetDto,
  PatchCategoryDto,
  PatchTransactionDto,
  SummaryQuery,
  TransactionQuery,
} from './dto.js';
import { FinanceService } from './finance.service.js';
import {
  BudgetListResponse,
  BudgetResponse,
  CategoryListResponse,
  CategoryResponse,
  ErrorResponse,
  SummaryResponse,
  TransactionListResponse,
  TransactionResponse,
} from './responses.js';

/** Errors every household-scoped route can return (guards + validation). */
const Errors = (...extra: [number, string][]) =>
  applyDecorators(
    ApiResponse({ status: 400, description: 'validation_failed', type: ErrorResponse }),
    ApiResponse({ status: 401, description: 'unauthenticated', type: ErrorResponse }),
    ApiResponse({
      status: 402,
      description: 'subscription_restricted (past_due writes; expired/canceled everything)',
      type: ErrorResponse,
    }),
    ApiResponse({
      status: 403,
      description: 'forbidden / not_a_member / no_active_household',
      type: ErrorResponse,
    }),
    ...extra.map(([status, description]) =>
      ApiResponse({ status, description, type: ErrorResponse }),
    ),
  );

@ApiTags('categories')
@ApiBearerAuth()
@Controller('categories')
export class CategoriesController {
  constructor(@Inject(FinanceService) private readonly svc: FinanceService) {}
  @Get()
  @HouseholdScoped('read')
  @ApiOperation({ summary: 'List household categories (archived hidden unless requested)' })
  @ApiOkResponse({ type: CategoryListResponse })
  @Errors()
  list(@Req() req: AppRequest, @Query() q: CategoryQuery) {
    return this.svc.categories(HouseholdsService.ctx(req), q.type, q.includeArchived === 'true');
  }
  @Post()
  @HouseholdScoped('write')
  @Roles('owner', 'administrator')
  @ApiOperation({ summary: 'Create category (owner/administrator)' })
  @ApiCreatedResponse({ type: CategoryResponse })
  @Errors([409, 'conflict: duplicate normalized name for this type'])
  create(@Req() req: AppRequest, @Body() dto: CreateCategoryDto) {
    return this.svc.createCategory(HouseholdsService.ctx(req), dto);
  }
  @Patch(':id')
  @HouseholdScoped('write')
  @Roles('owner', 'administrator')
  @ApiOperation({ summary: 'Rename, archive or restore a category (type is immutable)' })
  @ApiOkResponse({ type: CategoryResponse })
  @Errors([404, 'not_found'], [409, 'conflict: duplicate normalized name for this type'])
  patch(@Req() req: AppRequest, @Param() p: IdParam, @Body() dto: PatchCategoryDto) {
    return this.svc.patchCategory(HouseholdsService.ctx(req), p.id, dto);
  }
}

@ApiTags('transactions')
@ApiBearerAuth()
@Controller('transactions')
export class TransactionsController {
  constructor(@Inject(FinanceService) private readonly svc: FinanceService) {}
  @Get()
  @HouseholdScoped('read')
  @ApiOperation({ summary: 'Search non-deleted household transactions (inclusive date range)' })
  @ApiOkResponse({ type: TransactionListResponse })
  @Errors()
  list(@Req() req: AppRequest, @Query() q: TransactionQuery) {
    return this.svc.transactions(HouseholdsService.ctx(req), q);
  }
  @Post()
  @HouseholdScoped('write')
  @Roles('owner', 'administrator', 'contributor')
  @ApiOperation({ summary: 'Create a transaction (idempotent per key for 24 h)' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      '16-64 characters of [A-Za-z0-9_-]. Same key + same body replays the original (200).',
  })
  @ApiCreatedResponse({ type: TransactionResponse })
  @ApiOkResponse({
    type: TransactionResponse,
    description: 'Replay of an earlier identical request',
  })
  @Errors([422, 'invalid_category | idempotency_key_reused'])
  async create(
    @Req() req: AppRequest,
    @Body() dto: CreateTransactionDto,
    @Headers('idempotency-key') key: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.svc.createTransaction(HouseholdsService.ctx(req), dto, key);
    res.status(result.replayed ? 200 : 201);
    return result.item;
  }
  @Get(':id')
  @HouseholdScoped('read')
  @ApiOperation({ summary: 'Get a transaction' })
  @ApiOkResponse({ type: TransactionResponse })
  @Errors([404, 'not_found (also for other households and deleted records)'])
  get(@Req() req: AppRequest, @Param() p: IdParam) {
    return this.svc.transaction(HouseholdsService.ctx(req), p.id);
  }
  @Patch(':id')
  @HouseholdScoped('write')
  @Roles('owner', 'administrator', 'contributor')
  @ApiOperation({ summary: 'Edit an unlinked transaction (contributors: own entries only)' })
  @ApiOkResponse({ type: TransactionResponse })
  @Errors([404, 'not_found'], [422, 'immutable_type | linked_record | invalid_category'])
  patch(@Req() req: AppRequest, @Param() p: IdParam, @Body() dto: PatchTransactionDto) {
    return this.svc.patchTransaction(HouseholdsService.ctx(req), p.id, dto);
  }
  @Delete(':id')
  @HttpCode(204)
  @HouseholdScoped('write')
  @Roles('owner', 'administrator', 'contributor')
  @ApiOperation({ summary: 'Soft-delete an unlinked transaction (contributors: own entries only)' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @Errors([404, 'not_found'], [422, 'linked_record'])
  remove(@Req() req: AppRequest, @Param() p: IdParam) {
    return this.svc.deleteTransaction(HouseholdsService.ctx(req), p.id);
  }
}

@ApiTags('budgets')
@ApiBearerAuth()
@Controller('budgets')
export class BudgetsController {
  constructor(@Inject(FinanceService) private readonly svc: FinanceService) {}
  @Get()
  @HouseholdScoped('read')
  @ApiOperation({
    summary: 'Monthly budgets with server-calculated usage (default: current Nairobi month)',
  })
  @ApiOkResponse({ type: BudgetListResponse })
  @Errors()
  list(@Req() req: AppRequest, @Query() q: BudgetQuery) {
    return this.svc.budgets(HouseholdsService.ctx(req), q.periodMonth);
  }
  @Post()
  @HouseholdScoped('write')
  @Roles('owner', 'administrator')
  @ApiOperation({ summary: 'Allocate one expense category for a month (owner/administrator)' })
  @ApiCreatedResponse({ type: BudgetResponse })
  @Errors(
    [409, 'conflict: a budget already exists for this category and month'],
    [422, 'invalid_category'],
  )
  create(@Req() req: AppRequest, @Body() dto: CreateBudgetDto) {
    return this.svc.createBudget(HouseholdsService.ctx(req), dto);
  }
  @Get(':id')
  @HouseholdScoped('read')
  @ApiOperation({ summary: 'Get a monthly allocation and its usage' })
  @ApiOkResponse({ type: BudgetResponse })
  @Errors([404, 'not_found'])
  get(@Req() req: AppRequest, @Param() p: IdParam) {
    return this.svc.budget(HouseholdsService.ctx(req), p.id);
  }
  @Patch(':id')
  @HouseholdScoped('write')
  @Roles('owner', 'administrator')
  @ApiOperation({ summary: 'Change the allocation amount' })
  @ApiOkResponse({ type: BudgetResponse })
  @Errors([404, 'not_found'])
  patch(@Req() req: AppRequest, @Param() p: IdParam, @Body() dto: PatchBudgetDto) {
    return this.svc.patchBudget(HouseholdsService.ctx(req), p.id, dto);
  }
  @Delete(':id')
  @HttpCode(204)
  @HouseholdScoped('write')
  @Roles('owner', 'administrator')
  @ApiOperation({ summary: 'Remove a monthly allocation (audited hard delete)' })
  @ApiNoContentResponse({ description: 'Deleted' })
  @Errors([404, 'not_found'])
  remove(@Req() req: AppRequest, @Param() p: IdParam) {
    return this.svc.deleteBudget(HouseholdsService.ctx(req), p.id);
  }
}

@ApiTags('reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(@Inject(FinanceService) private readonly svc: FinanceService) {}
  @Get('summary')
  @HouseholdScoped('read')
  @ApiOperation({
    summary: 'Dashboard totals and six months of cash flow (period=month|all, or from+to)',
  })
  @ApiOkResponse({ type: SummaryResponse })
  @Errors()
  summary(@Req() req: AppRequest, @Query() q: SummaryQuery) {
    return this.svc.summary(HouseholdsService.ctx(req), q);
  }
}
