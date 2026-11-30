import { Inject, Injectable } from '@nestjs/common';
import type { MemberRole } from '@famfin/db';
import { CLOCK } from '../config/env.token.js';
import { AuditService } from '../common/audit.service.js';
import type { Clock } from '../common/clock.js';
import { CryptoService } from '../common/crypto.service.js';
import { ApiError } from '../common/errors.js';
import { OutboxService } from '../common/outbox.service.js';
import { PrismaService } from '../common/prisma.service.js';
import type { AppRequest } from '../common/request.js';
import { EntitlementService } from '../entitlement/entitlement.service.js';
import type { InviteDto, PatchHouseholdDto, PatchMemberDto } from './dto.js';

export const INVITE_TTL_DAYS = 7;

type Ctx = { userId: string; householdId: string; role: MemberRole; requestId?: string };

@Injectable()
export class HouseholdsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(CryptoService) private readonly crypto: CryptoService,
    @Inject(OutboxService) private readonly outbox: OutboxService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(EntitlementService) private readonly entitlement: EntitlementService,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  static ctx(req: AppRequest): Ctx {
    const auth = req.auth;
    const h = req.household;
    if (!auth || !h) throw new ApiError(401, 'unauthenticated', 'Authentication required.');
    return { userId: auth.userId, householdId: h.householdId, role: h.role, requestId: req.id };
  }

  async listMine(userId: string, activeHouseholdId: string | null) {
    const rows = await this.prisma.db.householdMember.findMany({
      where: { userId, status: 'active' },
      include: { household: { select: { id: true, name: true, currency: true } } },
      orderBy: { joinedAt: 'asc' },
    });
    return rows.map((m) => ({
      householdId: m.household.id,
      name: m.household.name,
      currency: m.household.currency,
      role: m.role,
      active: m.household.id === activeHouseholdId,
    }));
  }

  /** D03: switch only to a household where the caller has an active membership (404 otherwise). */
  async switchTo(userId: string, familyId: string, householdId: string, requestId?: string) {
    const member = await this.prisma.db.householdMember.findFirst({
      where: { userId, householdId, status: 'active' },
      select: { id: true },
    });
    if (!member) throw new ApiError(404, 'not_found', 'Household not found.');
    const updated = await this.prisma.db.refreshSession.updateMany({
      where: { familyId, userId, revokedAt: null, rotatedAt: null },
      data: { activeHouseholdId: householdId },
    });
    if (updated.count < 1)
      throw new ApiError(401, 'unauthenticated', 'Session is no longer valid.');
    await this.audit.record({
      action: 'household.switch',
      outcome: 'success',
      actorUserId: userId,
      householdId,
      requestId,
    });
    return { activeHouseholdId: householdId };
  }

  async get(ctx: Ctx) {
    const h = await this.prisma.db.household.findUniqueOrThrow({ where: { id: ctx.householdId } });
    return {
      id: h.id,
      name: h.name,
      currency: h.currency,
      role: ctx.role,
      entitlement: await this.entitlement.viewFor(h.id),
    };
  }

  async patch(ctx: Ctx, dto: PatchHouseholdDto) {
    if (dto.name === undefined) return this.get(ctx);
    await this.prisma.db.household.update({
      where: { id: ctx.householdId },
      data: { name: dto.name },
    });
    await this.audit.record({
      action: 'household.update',
      outcome: 'success',
      actorUserId: ctx.userId,
      householdId: ctx.householdId,
      targetType: 'household',
      targetId: ctx.householdId,
      requestId: ctx.requestId,
    });
    return this.get(ctx);
  }

  async members(ctx: Ctx) {
    const rows = await this.prisma.db.householdMember.findMany({
      where: { householdId: ctx.householdId, status: 'active' },
      include: { user: { select: { fullName: true, email: true } } },
      orderBy: { joinedAt: 'asc' },
    });
    const seeEmail = ctx.role === 'owner' || ctx.role === 'administrator';
    return rows.map((m) => ({
      id: m.id,
      name: m.user.fullName,
      ...(seeEmail ? { email: m.user.email } : {}),
      relationship: m.relationship,
      role: m.role,
      monthlyContribution: m.monthlyContribution.toFixed(2),
      joinedAt: m.joinedAt.toISOString(),
    }));
  }

  async invitations(ctx: Ctx) {
    const now = this.clock.now();
    const rows = await this.prisma.db.invitation.findMany({
      where: {
        householdId: ctx.householdId,
        acceptedAt: null,
        revokedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((i) => ({
      id: i.id,
      email: i.email,
      role: i.role,
      relationship: i.relationship,
      expiresAt: i.expiresAt.toISOString(),
    }));
  }

  async invite(ctx: Ctx, dto: InviteDto) {
    const now = this.clock.now();
    const existingMember = await this.prisma.db.householdMember.findFirst({
      where: { householdId: ctx.householdId, status: 'active', user: { email: dto.email } },
      select: { id: true },
    });
    if (existingMember) {
      throw new ApiError(409, 'already_member', 'That person is already a member.');
    }
    const household = await this.prisma.db.household.findUniqueOrThrow({
      where: { id: ctx.householdId },
      select: { name: true },
    });
    const inviter = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: ctx.userId },
      select: { fullName: true },
    });
    const token = this.crypto.randomToken(32);
    const expiresAt = new Date(now.getTime() + INVITE_TTL_DAYS * 86_400_000);

    const invitation = await this.prisma.db.$transaction(async (tx) => {
      // One live invitation per target + household: re-inviting replaces the previous link.
      await tx.invitation.updateMany({
        where: {
          householdId: ctx.householdId,
          email: dto.email,
          acceptedAt: null,
          revokedAt: null,
        },
        data: { revokedAt: now },
      });
      const inv = await tx.invitation.create({
        data: {
          householdId: ctx.householdId,
          invitedByUserId: ctx.userId,
          email: dto.email,
          role: dto.role,
          relationship: dto.relationship ?? null,
          tokenHash: this.crypto.tokenDigest('invite', token),
          expiresAt,
          createdAt: now,
        },
      });
      await this.outbox.enqueueEmail(tx, {
        template: 'member_invited',
        to: dto.email,
        householdId: ctx.householdId,
        variables: {
          invitationId: inv.id,
          inviterName: inviter.fullName,
          householdName: household.name,
          expiresInDays: INVITE_TTL_DAYS,
        },
        secret: { token },
        expiresAt,
        dedupeKey: `invite:${inv.id}`,
        now,
      });
      await this.audit.record(
        {
          action: 'household.invite',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'invitation',
          targetId: inv.id,
          requestId: ctx.requestId,
          metadata: { role: dto.role },
        },
        tx,
      );
      return inv;
    });
    return {
      id: invitation.id,
      email: invitation.email,
      role: invitation.role,
      expiresAt: invitation.expiresAt.toISOString(),
    };
  }

  async revokeInvitation(ctx: Ctx, id: string) {
    // Tenant-scoped lookup: another household's invitation is simply "not found".
    const res = await this.prisma.db.invitation.updateMany({
      where: { id, householdId: ctx.householdId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: this.clock.now() },
    });
    if (res.count !== 1) throw new ApiError(404, 'not_found', 'Invitation not found.');
    await this.audit.record({
      action: 'household.invitation_revoke',
      outcome: 'success',
      actorUserId: ctx.userId,
      householdId: ctx.householdId,
      targetType: 'invitation',
      targetId: id,
      requestId: ctx.requestId,
    });
  }

  /**
   * Accepting joins the EXISTING household; no household or trial is created (D02/D03).
   * The invitation is bound to the verified email of the authenticated user.
   */
  async acceptInvitation(userId: string, familyId: string, token: string, requestId?: string) {
    const now = this.clock.now();
    const user = await this.prisma.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { email: true },
    });
    const inv = await this.prisma.db.invitation.findUnique({
      where: { tokenHash: this.crypto.tokenDigest('invite', token) },
    });
    if (
      !inv ||
      inv.acceptedAt ||
      inv.revokedAt ||
      inv.expiresAt <= now ||
      inv.email !== user.email
    ) {
      throw new ApiError(422, 'invalid_invitation', 'This invitation is not valid.');
    }
    try {
      await this.prisma.db.$transaction(async (tx) => {
        const claimed = await tx.invitation.updateMany({
          where: { id: inv.id, acceptedAt: null, revokedAt: null },
          data: { acceptedAt: now, acceptedByUserId: userId },
        });
        if (claimed.count !== 1)
          throw new ApiError(422, 'invalid_invitation', 'This invitation is not valid.');
        await tx.householdMember.create({
          data: {
            householdId: inv.householdId,
            userId,
            role: inv.role,
            relationship: inv.relationship,
            joinedAt: now,
          },
        });
        await this.audit.record(
          {
            action: 'household.invitation_accept',
            outcome: 'success',
            actorUserId: userId,
            householdId: inv.householdId,
            targetType: 'invitation',
            targetId: inv.id,
            requestId,
            metadata: { role: inv.role },
          },
          tx,
        );
      });
    } catch (e) {
      if ((e as { code?: string }).code === 'P2002') {
        throw new ApiError(409, 'already_member', 'You are already a member of this household.');
      }
      throw e;
    }
    // First household for this session: make it active. Otherwise the user switches explicitly.
    await this.prisma.db.refreshSession.updateMany({
      where: { familyId, userId, revokedAt: null, rotatedAt: null, activeHouseholdId: null },
      data: { activeHouseholdId: inv.householdId },
    });
    return { householdId: inv.householdId, role: inv.role };
  }

  private async targetMember(ctx: Ctx, id: string) {
    // Tenant-scoped: members of other households are "not found", never "forbidden".
    const m = await this.prisma.db.householdMember.findFirst({
      where: { id, householdId: ctx.householdId, status: 'active' },
    });
    if (!m) throw new ApiError(404, 'not_found', 'Member not found.');
    if (m.role === 'owner') {
      throw new ApiError(403, 'owner_protected', 'The owner cannot be changed or removed here.');
    }
    return m;
  }

  async patchMember(ctx: Ctx, id: string, dto: PatchMemberDto) {
    const m = await this.targetMember(ctx, id);
    if (m.userId === ctx.userId && dto.role && dto.role !== m.role) {
      throw new ApiError(403, 'cannot_change_own_role', 'You cannot change your own role.');
    }
    const updated = await this.prisma.db.householdMember.update({
      where: { id: m.id },
      data: {
        ...(dto.role ? { role: dto.role } : {}),
        ...(dto.relationship !== undefined ? { relationship: dto.relationship } : {}),
        ...(dto.monthlyContribution !== undefined
          ? { monthlyContribution: dto.monthlyContribution }
          : {}),
      },
    });
    await this.audit.record({
      action: 'household.member_update',
      outcome: 'success',
      actorUserId: ctx.userId,
      householdId: ctx.householdId,
      targetType: 'member',
      targetId: m.id,
      requestId: ctx.requestId,
      metadata: { role: updated.role, roleChanged: dto.role !== undefined && dto.role !== m.role },
    });
    return {
      id: updated.id,
      role: updated.role,
      relationship: updated.relationship,
      monthlyContribution: updated.monthlyContribution.toFixed(2),
    };
  }

  async removeMember(ctx: Ctx, id: string) {
    const m = await this.targetMember(ctx, id);
    const now = this.clock.now();
    await this.prisma.db.$transaction(async (tx) => {
      await tx.householdMember.update({
        where: { id: m.id },
        data: { status: 'removed', removedAt: now },
      });
      // Immediate effect even with an unexpired access token: guards re-check membership per request,
      // and live sessions pointing at this household are cleared.
      await tx.refreshSession.updateMany({
        where: { userId: m.userId, activeHouseholdId: ctx.householdId, revokedAt: null },
        data: { activeHouseholdId: null },
      });
      await this.audit.record(
        {
          action: 'household.member_remove',
          outcome: 'success',
          actorUserId: ctx.userId,
          householdId: ctx.householdId,
          targetType: 'member',
          targetId: m.id,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }
}
