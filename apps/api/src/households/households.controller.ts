import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { HouseholdScoped, Roles } from '../common/decorators.js';
import { ApiError } from '../common/errors.js';
import type { AppRequest } from '../common/request.js';
import {
  AcceptInvitationDto,
  CloseHouseholdDto,
  IdParam,
  InviteDto,
  PatchHouseholdDto,
  PatchMemberDto,
  TransferOwnershipDto,
} from './dto.js';
import { HouseholdsService } from './households.service.js';

function auth(req: AppRequest) {
  if (!req.auth) throw new ApiError(401, 'unauthenticated', 'Authentication required.');
  return req.auth;
}

/** Cross-household routes: authenticated only; no active-household requirement (D03/D04). */
@ApiTags('households')
@ApiBearerAuth()
@Controller('households')
export class HouseholdsController {
  constructor(@Inject(HouseholdsService) private readonly svc: HouseholdsService) {}

  @Get()
  @ApiOperation({ summary: 'Households the caller actively belongs to' })
  list(@Req() req: AppRequest) {
    const a = auth(req);
    return this.svc.listMine(a.userId, a.activeHouseholdId);
  }

  @Post(':id/switch')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Switch the session active household (membership validated server-side)',
  })
  switch(@Param() p: IdParam, @Req() req: AppRequest) {
    const a = auth(req);
    return this.svc.switchTo(a.userId, a.familyId, p.id, req.id);
  }
}

/** Active-household routes. Tenant, role and entitlement are resolved server-side per request. */
@ApiTags('household')
@ApiBearerAuth()
@Controller('household')
export class HouseholdController {
  constructor(@Inject(HouseholdsService) private readonly svc: HouseholdsService) {}

  @Get()
  @HouseholdScoped('read')
  get(@Req() req: AppRequest) {
    return this.svc.get(HouseholdsService.ctx(req));
  }

  @Patch()
  @HouseholdScoped('write')
  @Roles('owner', 'administrator')
  patch(@Body() dto: PatchHouseholdDto, @Req() req: AppRequest) {
    return this.svc.patch(HouseholdsService.ctx(req), dto);
  }

  @Get('members')
  @HouseholdScoped('read')
  members(@Req() req: AppRequest) {
    return this.svc.members(HouseholdsService.ctx(req));
  }

  @Get('members/:id/avatar')
  @Header('Cache-Control', 'private, no-store')
  @HouseholdScoped('read')
  memberAvatar(@Param() p: IdParam, @Req() req: AppRequest) {
    return this.svc.memberAvatar(HouseholdsService.ctx(req), p.id);
  }

  @Get('invitations')
  @HouseholdScoped('read')
  @Roles('owner', 'administrator')
  invitations(@Req() req: AppRequest) {
    return this.svc.invitations(HouseholdsService.ctx(req));
  }

  @Post('invite')
  @HttpCode(201)
  @HouseholdScoped('write')
  @Roles('owner', 'administrator')
  @ApiOperation({
    summary: 'Invite a non-owner member by email (token is emailed, never returned)',
  })
  invite(@Body() dto: InviteDto, @Req() req: AppRequest) {
    return this.svc.invite(HouseholdsService.ctx(req), dto);
  }

  /** Authenticated but not household-scoped: the invitee may not belong to any household yet. */
  @Post('invitations/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'Accept an invitation (bound to the caller verified email)' })
  accept(@Body() dto: AcceptInvitationDto, @Req() req: AppRequest) {
    const a = auth(req);
    return this.svc.acceptInvitation(a.userId, a.familyId, dto.token, req.id);
  }

  @Delete('invitations/:id')
  @HttpCode(204)
  @HouseholdScoped('write')
  @Roles('owner', 'administrator')
  async revoke(@Param() p: IdParam, @Req() req: AppRequest) {
    await this.svc.revokeInvitation(HouseholdsService.ctx(req), p.id);
  }

  @Patch('members/:id')
  @HouseholdScoped('write')
  @Roles('owner', 'administrator')
  patchMember(@Param() p: IdParam, @Body() dto: PatchMemberDto, @Req() req: AppRequest) {
    return this.svc.patchMember(HouseholdsService.ctx(req), p.id, dto);
  }

  @Delete('members/:id')
  @HttpCode(204)
  @HouseholdScoped('write')
  @Roles('owner', 'administrator')
  async removeMember(@Param() p: IdParam, @Req() req: AppRequest) {
    await this.svc.removeMember(HouseholdsService.ctx(req), p.id);
  }

  @Get('transfer-ownership')
  @HouseholdScoped('read')
  @ApiOperation({
    summary:
      'The current pending ownership transfer, if any. Visible to every active member so the ' +
      'named recipient can find and accept it; only the Owner may initiate or cancel one.',
  })
  pendingTransfer(@Req() req: AppRequest) {
    return this.svc.pendingTransfer(HouseholdsService.ctx(req));
  }

  @Post('transfer-ownership')
  @HttpCode(202)
  @HouseholdScoped('write')
  @Roles('owner')
  @ApiOperation({ summary: 'D10: propose transferring ownership to another active member' })
  initiateTransfer(@Body() dto: TransferOwnershipDto, @Req() req: AppRequest) {
    return this.svc.initiateTransfer(HouseholdsService.ctx(req), dto);
  }

  @Delete('transfer-ownership/:id')
  @HttpCode(204)
  @HouseholdScoped('write')
  @Roles('owner')
  async cancelTransfer(@Param() p: IdParam, @Req() req: AppRequest) {
    await this.svc.cancelTransfer(HouseholdsService.ctx(req), p.id);
  }

  /** Authenticated but not household-scoped: accepting may not have this household active yet. */
  @Post('transfer-ownership/:id/accept')
  @HttpCode(200)
  @ApiOperation({ summary: 'D10: the named recipient accepts a pending ownership transfer' })
  acceptTransfer(@Param() p: IdParam, @Req() req: AppRequest) {
    const a = auth(req);
    return this.svc.acceptTransfer(a.userId, p.id, req.id);
  }

  @Post('transfer-ownership/:id/decline')
  @HttpCode(204)
  @ApiOperation({ summary: 'D10: the named recipient declines a pending ownership transfer' })
  async declineTransfer(@Param() p: IdParam, @Req() req: AppRequest) {
    const a = auth(req);
    await this.svc.declineTransfer(a.userId, p.id, req.id);
  }

  @Post('close')
  @HttpCode(202)
  @HouseholdScoped('write')
  @Roles('owner')
  @ApiOperation({
    summary: 'D10: close the household (password reauth + typed name confirmation)',
  })
  async close(@Body() dto: CloseHouseholdDto, @Req() req: AppRequest) {
    await this.svc.close(HouseholdsService.ctx(req), dto);
    return { closed: true };
  }
}
