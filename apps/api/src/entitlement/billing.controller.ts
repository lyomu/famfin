import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { HouseholdScoped, Public, Roles, Throttle } from '../common/decorators.js';
import { ApiError } from '../common/errors.js';
import type { AppRequest } from '../common/request.js';
import { BillingService, OWNER_ROLES } from './billing.service.js';
import {
  BillingStatusResponse,
  CallbackResponse,
  CancelDto,
  InvoiceListResponse,
  InvoiceQuery,
  PaymentResponse,
  PaymentParam,
  PlanResponse,
  RenewalDto,
  SubscribeDto,
} from './billing.dto.js';

async function pendingConflict<T>(operation: Promise<T>): Promise<T> {
  try {
    return await operation;
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002')
      throw new ApiError(409, 'payment_pending', 'A payment is already pending.');
    throw error;
  }
}

@ApiTags('billing')
@Controller('billing')
export class BillingController {
  constructor(@Inject(BillingService) private readonly billing: BillingService) {}
  @Get('plans')
  @ApiBearerAuth()
  @HouseholdScoped('billing')
  @ApiOperation({ summary: 'Server subscription catalog' })
  @ApiOkResponse({ type: PlanResponse, isArray: true })
  plans() {
    return this.billing.plans();
  }
  @Get('status')
  @ApiBearerAuth()
  @HouseholdScoped('billing')
  @ApiOperation({ summary: 'Effective billing state for current household' })
  @ApiOkResponse({ type: BillingStatusResponse })
  status(@Req() req: AppRequest) {
    return this.billing.status(req.household!);
  }
  @Get('invoices')
  @ApiBearerAuth()
  @HouseholdScoped('billing')
  @Roles(...OWNER_ROLES)
  @ApiOkResponse({ type: InvoiceListResponse })
  invoices(@Req() req: AppRequest, @Query() q: InvoiceQuery) {
    return this.billing.invoices(req.household!, Number(q.page ?? 1), Number(q.limit ?? 25));
  }
  @Get('payments/:id')
  @ApiBearerAuth()
  @HouseholdScoped('billing')
  @Roles(...OWNER_ROLES)
  @ApiOkResponse({ type: PaymentResponse })
  payment(@Req() req: AppRequest, @Param() p: PaymentParam) {
    return this.billing.payment(req.household!, p.id);
  }
  @Post('subscribe')
  @ApiBearerAuth()
  @HttpCode(202)
  @HouseholdScoped('billing')
  @Roles(...OWNER_ROLES)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiAcceptedResponse({ type: PaymentResponse })
  subscribe(
    @Req() req: AppRequest,
    @Body() dto: SubscribeDto,
    @Headers('idempotency-key') key: string,
  ) {
    return pendingConflict(
      this.billing.subscribe(req.household!, req.auth!.userId, dto.planCode, dto.phone, key),
    );
  }
  @Post('retry')
  @ApiBearerAuth()
  @HttpCode(202)
  @HouseholdScoped('billing')
  @Roles(...OWNER_ROLES)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiAcceptedResponse({ type: PaymentResponse })
  retry(@Req() req: AppRequest, @Headers('idempotency-key') key: string) {
    return pendingConflict(this.billing.retry(req.household!, req.auth!.userId, key));
  }
  @Post('cancel')
  @ApiBearerAuth()
  @HouseholdScoped('billing')
  @Roles(...OWNER_ROLES)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: BillingStatusResponse })
  cancel(@Req() req: AppRequest, @Body() dto: CancelDto, @Headers('idempotency-key') key: string) {
    return this.billing.cancel(req.household!, req.auth!.userId, dto.cancelAtPeriodEnd, key);
  }
  @Patch('renewal')
  @ApiBearerAuth()
  @HouseholdScoped('billing')
  @Roles(...OWNER_ROLES)
  @ApiOkResponse({ type: BillingStatusResponse })
  renewal(@Req() req: AppRequest, @Body() dto: RenewalDto) {
    return this.billing.renewal(req.household!, req.auth!.userId, dto.optIn, dto.phone);
  }
  @Post('mpesa/callback')
  @Public()
  @Throttle('mpesa-callback')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: CallbackResponse })
  callback(@Body() body: unknown) {
    return this.billing.captureCallback(body);
  }
}
