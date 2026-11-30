import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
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
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { HouseholdScoped, Roles } from '../common/decorators.js';
import { PageQuery, SHARED_WRITE_ROLES } from '../common/finance-operations.js';
import type { AppRequest } from '../common/request.js';
import { Errors } from '../common/swagger.js';
import { IdParam } from '../finance/dto.js';
import { HouseholdsService } from '../households/households.service.js';
import { CreateDebtDto, DebtQuery, PatchDebtDto, RepayDto, ReverseDto } from './dto.js';
import { DebtsService } from './debts.service.js';
import { DebtList, DebtResponse, RepaymentList, RepaymentResponse } from './responses.js';
@ApiTags('debts')
@ApiBearerAuth()
@Controller('debts')
export class DebtsController {
  constructor(@Inject(DebtsService) private readonly svc: DebtsService) {}
  @Get()
  @HouseholdScoped('read')
  @ApiOperation({ summary: 'List household debts' })
  @ApiOkResponse({ type: DebtList })
  @Errors()
  list(@Req() req: AppRequest, @Query() q: DebtQuery) {
    return this.svc.list(HouseholdsService.ctx(req), q);
  }
  @Post()
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiCreatedResponse({ type: DebtResponse })
  @Errors([422, 'invalid_balance'])
  create(@Req() req: AppRequest, @Body() dto: CreateDebtDto) {
    return this.svc.create(HouseholdsService.ctx(req), dto);
  }
  @Get(':id')
  @HouseholdScoped('read')
  @ApiOkResponse({ type: DebtResponse })
  @Errors([404, 'not_found'])
  get(@Req() req: AppRequest, @Param() p: IdParam) {
    return this.svc.get(HouseholdsService.ctx(req), p.id);
  }
  @Patch(':id')
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiOkResponse({ type: DebtResponse })
  @Errors([404, 'not_found'], [422, 'has_history / invalid_balance'])
  patch(@Req() req: AppRequest, @Param() p: IdParam, @Body() dto: PatchDebtDto) {
    return this.svc.patch(HouseholdsService.ctx(req), p.id, dto);
  }
  @Delete(':id')
  @HttpCode(204)
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiNoContentResponse()
  @Errors([404, 'not_found'], [409, 'has_history'])
  remove(@Req() req: AppRequest, @Param() p: IdParam) {
    return this.svc.remove(HouseholdsService.ctx(req), p.id);
  }
  @Get(':id/repayments')
  @HouseholdScoped('read')
  @ApiOkResponse({ type: RepaymentList })
  @Errors([404, 'not_found'])
  repayments(@Req() req: AppRequest, @Param() p: IdParam, @Query() q: PageQuery) {
    return this.svc.repayments(HouseholdsService.ctx(req), p.id, q.page, q.limit);
  }
  @Post(':id/repay')
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: RepaymentResponse })
  @Errors(
    [404, 'not_found'],
    [422, 'exceeds_balance / archived / invalid_category / idempotency_key_reused'],
  )
  async repay(
    @Req() req: AppRequest,
    @Param() p: IdParam,
    @Body() dto: RepayDto,
    @Headers('idempotency-key') key: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.svc.repay(HouseholdsService.ctx(req), p.id, dto, key);
    res.status(result.replayed ? 200 : 201);
    return result.item;
  }
  @Post(':id/repayments/:entryId/reverse')
  @HttpCode(200)
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: RepaymentResponse })
  @Errors(
    [404, 'not_found'],
    [409, 'already_reversed / linked_record_conflict'],
    [422, 'idempotency_key_reused'],
  )
  async reverse(
    @Req() req: AppRequest,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('entryId', ParseUUIDPipe) entryId: string,
    @Body() dto: ReverseDto,
    @Headers('idempotency-key') key: string,
  ) {
    return (await this.svc.reverse(HouseholdsService.ctx(req), id, entryId, dto, key)).item;
  }
}
