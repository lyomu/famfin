import { Controller, Get, Inject, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ApiError } from '../common/errors.js';
import { PrismaService } from '../common/prisma.service.js';
import type { AppRequest } from '../common/request.js';
import { EntitlementService } from './entitlement.service.js';

/**
 * Phase 1 exposes ONLY the read-only entitlement state (trial foundation). Plans, subscribe, retry,
 * cancel, invoices and the M-Pesa callback arrive in Phase 5. Deliberately not @HouseholdScoped:
 * expired/canceled households must still see their state (D04), so membership is checked here.
 */
@ApiTags('billing')
@ApiBearerAuth()
@Controller('billing')
export class BillingController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(EntitlementService) private readonly entitlement: EntitlementService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Effective entitlement of the active household (all roles)' })
  async status(@Req() req: AppRequest) {
    const a = req.auth;
    if (!a) throw new ApiError(401, 'unauthenticated', 'Authentication required.');
    if (!a.activeHouseholdId)
      throw new ApiError(403, 'no_active_household', 'Select a household first.');
    const member = await this.prisma.db.householdMember.findFirst({
      where: { userId: a.userId, householdId: a.activeHouseholdId, status: 'active' },
      select: { role: true },
    });
    if (!member) throw new ApiError(403, 'not_a_member', 'You are not a member of this household.');
    const view = await this.entitlement.viewFor(a.activeHouseholdId);
    return { role: member.role, canManageBilling: member.role === 'owner', entitlement: view };
  }
}
