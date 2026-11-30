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
import { ContributeDto, CreateGoalDto, GoalQuery, PatchGoalDto, ReverseDto } from './dto.js';
import { GoalsService } from './goals.service.js';
import { ContributionList, ContributionResponse, GoalList, GoalResponse } from './responses.js';

@ApiTags('goals')
@ApiBearerAuth()
@Controller('goals')
export class GoalsController {
  constructor(@Inject(GoalsService) private readonly svc: GoalsService) {}
  @Get()
  @HouseholdScoped('read')
  @ApiOperation({ summary: 'List household goals' })
  @ApiOkResponse({ type: GoalList })
  @Errors()
  list(@Req() req: AppRequest, @Query() q: GoalQuery) {
    return this.svc.list(HouseholdsService.ctx(req), q);
  }
  @Post()
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiOperation({ summary: 'Create a savings goal' })
  @ApiCreatedResponse({ type: GoalResponse })
  @Errors([422, 'exceeds_target'])
  create(@Req() req: AppRequest, @Body() dto: CreateGoalDto) {
    return this.svc.create(HouseholdsService.ctx(req), dto);
  }
  @Get(':id')
  @HouseholdScoped('read')
  @ApiOkResponse({ type: GoalResponse })
  @Errors([404, 'not_found'])
  get(@Req() req: AppRequest, @Param() p: IdParam) {
    return this.svc.get(HouseholdsService.ctx(req), p.id);
  }
  @Patch(':id')
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiOkResponse({ type: GoalResponse })
  @Errors([404, 'not_found'], [422, 'target_below_saved'])
  patch(@Req() req: AppRequest, @Param() p: IdParam, @Body() dto: PatchGoalDto) {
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
  @Get(':id/contributions')
  @HouseholdScoped('read')
  @ApiOkResponse({ type: ContributionList })
  @Errors([404, 'not_found'])
  contributions(@Req() req: AppRequest, @Param() p: IdParam, @Query() q: PageQuery) {
    return this.svc.contributions(HouseholdsService.ctx(req), p.id, q.page, q.limit);
  }
  @Post(':id/contribute')
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiCreatedResponse({ type: ContributionResponse })
  @Errors([404, 'not_found'], [422, 'exceeds_target / archived / idempotency_key_reused'])
  async contribute(
    @Req() req: AppRequest,
    @Param() p: IdParam,
    @Body() dto: ContributeDto,
    @Headers('idempotency-key') key: string,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.svc.contribute(HouseholdsService.ctx(req), p.id, dto, key);
    res.status(result.replayed ? 200 : 201);
    return result.item;
  }
  @Post(':id/contributions/:entryId/reverse')
  @HttpCode(200)
  @HouseholdScoped('write')
  @Roles(...SHARED_WRITE_ROLES)
  @ApiHeader({ name: 'Idempotency-Key', required: true })
  @ApiOkResponse({ type: ContributionResponse })
  @Errors([404, 'not_found'], [409, 'already_reversed'], [422, 'idempotency_key_reused'])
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
