import {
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
  ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { HouseholdScoped, Roles } from '../common/decorators.js';
import { PageQuery, SHARED_WRITE_ROLES } from '../common/finance-operations.js';
import type { AppRequest } from '../common/request.js';
import { Errors } from '../common/swagger.js';
import { IdParam } from '../finance/dto.js';
import { HouseholdsService } from '../households/households.service.js';
import { BillsService } from './bills.service.js';
import { BillQuery, CreateBillDto, PatchBillDto, PayBillDto, ReverseDto } from './dto.js';
import { BillList, BillResponse, PayResult, PaymentList } from './responses.js';
@ApiTags('bills')
@ApiBearerAuth()
@Controller('bills')
export class BillsController {
  constructor(@Inject(BillsService) private readonly svc: BillsService) {}
  @Get()
  @HouseholdScoped('read')
  @ApiOperation({ summary: 'List bills with Nairobi-derived status' })
  @ApiOkResponse({ type: BillList })
  @Errors()
  list(@Req() req: AppRequest, @Query() q: BillQuery) {
    return this.svc.list(HouseholdsService.ctx(req), q);
  }
  @Post()
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiCreatedResponse({ type: BillResponse })
  @Errors([422, 'invalid_category'])
  create(@Req() req: AppRequest, @Body() dto: CreateBillDto) {
    return this.svc.create(HouseholdsService.ctx(req), dto);
  }
  @Get(':id')
  @HouseholdScoped('read')
  @ApiOkResponse({ type: BillResponse })
  @Errors([404, 'not_found'])
  get(@Req() req: AppRequest, @Param() p: IdParam) {
    return this.svc.get(HouseholdsService.ctx(req), p.id);
  }
  @Patch(':id')
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiOkResponse({ type: BillResponse })
  @Errors([404, 'not_found'], [422, 'paid_bill / invalid_category'])
  patch(@Req() req: AppRequest, @Param() p: IdParam, @Body() dto: PatchBillDto) {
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
  @Get(':id/payments')
  @HouseholdScoped('read')
  @ApiOkResponse({ type: PaymentList })
  @Errors([404, 'not_found'])
  payments(@Req() req: AppRequest, @Param() p: IdParam, @Query() q: PageQuery) {
    return this.svc.payments(HouseholdsService.ctx(req), p.id, q.page, q.limit);
  }
  @Patch(':id/pay')
  @HttpCode(200)
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: PayResult })
  @Errors(
    [404, 'not_found'],
    [409, 'already_paid'],
    [422, 'archived / invalid_category / idempotency_key_reused'],
  )
  async pay(
    @Req() req: AppRequest,
    @Param() p: IdParam,
    @Body() dto: PayBillDto,
    @Headers('idempotency-key') key: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.svc.pay(HouseholdsService.ctx(req), p.id, dto, key);
    res.status(200);
    return result.item;
  }
  @Post(':id/reverse-payment')
  @HttpCode(200)
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: BillResponse })
  @Errors(
    [404, 'not_found'],
    [409, 'not_paid / linked_record_conflict'],
    [422, 'idempotency_key_reused'],
  )
  async reverse(
    @Req() req: AppRequest,
    @Param() p: IdParam,
    @Body() dto: ReverseDto,
    @Headers('idempotency-key') key: string,
  ) {
    return (await this.svc.reverse(HouseholdsService.ctx(req), p.id, dto, key)).item;
  }
}
