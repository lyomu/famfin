import { Inject, Injectable } from '@nestjs/common';
import type { Env } from '@famfin/config';
import { unsubscribeToken } from '@famfin/mail';
import { PrismaService } from '../common/prisma.service.js';
import { AuditService } from '../common/audit.service.js';
import { CryptoService } from '../common/crypto.service.js';
import { CLOCK, ENV } from '../config/env.token.js';
import type { Clock } from '../common/clock.js';
import { ApiError } from '../common/errors.js';
import { missing, pageLimit } from '../common/finance-operations.js';
import type { PageQuery } from '../common/finance-operations.js';
import type { AnnouncementDto, EditAnnouncementDto, PublishDto, UnsubscribeDto } from './dto.js';

@Injectable()
export class AnnouncementsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CryptoService) private readonly crypto: CryptoService,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ENV) private readonly env: Env,
  ) {}
  private dates(dto: AnnouncementDto) {
    if (![dto.startsAt, dto.expiresAt].every((v) => /(?:Z|[+-]\d{2}:\d{2})$/i.test(v)))
      throw new ApiError(422, 'invalid_schedule', 'Include a timezone in both dates.');
    const startsAt = new Date(dto.startsAt),
      expiresAt = new Date(dto.expiresAt);
    if (expiresAt <= startsAt || expiresAt <= this.clock.now())
      throw new ApiError(
        422,
        'invalid_schedule',
        'Expiry must follow the start and be in the future.',
      );
    return { startsAt, expiresAt };
  }
  async list(query: PageQuery, userId: string) {
    const { page, limit } = pageLimit(query.page, query.limit);
    const [items, total] = await Promise.all([
      this.prisma.db.announcement.findMany({
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: limit,
        skip: (page - 1) * limit,
      }),
      this.prisma.db.announcement.count(),
    ]);
    await this.audit.record({
      action: 'admin.announcement.list',
      outcome: 'success',
      actorUserId: userId,
    });
    return { items, total, page, limit };
  }
  async draft(userId: string, dto: AnnouncementDto, id?: string) {
    const dates = this.dates(dto);
    const data = { title: dto.title, body: dto.body, emailEnabled: dto.emailEnabled, ...dates };
    return this.prisma.db.$transaction(async (tx) => {
      let result;
      if (id) {
        const version = (dto as EditAnnouncementDto).version;
        const updated = await tx.announcement.updateMany({
          where: { id, status: 'draft', version },
          data: { ...data, version: { increment: 1 } },
        });
        if (!updated.count)
          throw new ApiError(
            409,
            'draft_changed',
            'This draft changed or was published. Reload it before editing.',
          );
        result = await tx.announcement.findUniqueOrThrow({ where: { id } });
      } else result = await tx.announcement.create({ data: { ...data, createdBy: userId } });
      await this.audit.record(
        {
          action: 'admin.announcement.draft',
          outcome: 'success',
          actorUserId: userId,
          targetType: 'announcement',
          targetId: result.id,
        },
        tx,
      );
      return result;
    });
  }
  async preview(userId: string, id: string) {
    const row = await this.prisma.db.announcement.findUnique({ where: { id } });
    if (!row) throw missing();
    if (row.status !== 'draft')
      throw new ApiError(409, 'not_draft', 'Only drafts may be published.');
    const expires = this.clock.now().getTime() + 600_000;
    const signature = this.crypto.tokenDigest(
      'announcement-preview',
      `${id}:${row.version}:${userId}:${expires}`,
    );
    const recipientCount = row.emailEnabled
      ? await this.prisma.db.user.count({
          where: {
            status: 'active',
            emailVerifiedAt: { not: null },
            notificationPreferences: { productUpdates: true },
          },
        })
      : 0;
    await this.audit.record({
      action: 'admin.announcement.preview',
      outcome: 'success',
      actorUserId: userId,
      targetType: 'announcement',
      targetId: id,
    });
    return {
      announcement: row,
      recipientCount,
      previewToken: `${row.version}:${expires}:${signature}`,
      emailAvailable: this.env.NODE_ENV !== 'production',
    };
  }
  async publish(userId: string, id: string, dto: PublishDto) {
    return this.prisma.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM announcements WHERE id=${id}::uuid FOR UPDATE`;
      const row = await tx.announcement.findUnique({ where: { id } });
      if (!row) throw missing();
      const [version, expiry, signature = ''] = dto.previewToken.split(':');
      const expires = Number(expiry);
      const expected = this.crypto.tokenDigest(
        'announcement-preview',
        `${id}:${row.version}:${userId}:${expires}`,
      );
      if (
        !dto.confirmed ||
        row.status !== 'draft' ||
        Number(version) !== row.version ||
        !Number.isSafeInteger(expires) ||
        expires <= this.clock.now().getTime() ||
        !this.crypto.safeEqual(signature, expected)
      )
        throw new ApiError(
          409,
          'preview_required',
          'Preview the current draft, then confirm publication.',
        );
      if (row.expiresAt <= this.clock.now())
        throw new ApiError(422, 'expired', 'Choose a future expiry.');
      if (row.emailEnabled && this.env.NODE_ENV === 'production')
        throw new ApiError(
          403,
          'broadcast_not_approved',
          'Production email broadcasts require separate approval.',
        );
      const now = this.clock.now();
      if (row.emailEnabled) {
        await tx.announcementCampaign.create({
          data: { id, title: row.title, body: row.body, createdAt: now },
        });
        // Freeze the audience in the publication transaction. Dispatch fan-out is bounded later.
        await tx.$executeRaw`INSERT INTO campaign_recipients (campaign_id,user_id)
          SELECT ${id}::uuid,u.id FROM users u JOIN notification_preferences p ON p.user_id=u.id
          WHERE u.status='active' AND u.email_verified_at IS NOT NULL AND p.product_updates=true`;
      }
      await tx.announcement.update({
        where: { id },
        data: { status: 'published', publishedAt: now },
      });
      await this.audit.record(
        {
          action: 'admin.announcement.publish',
          outcome: 'success',
          actorUserId: userId,
          targetType: 'announcement',
          targetId: id,
          metadata: { emailEnabled: row.emailEnabled },
        },
        tx,
      );
      return { id, status: 'published' };
    });
  }
  async stop(userId: string, id: string, status: 'canceled' | 'archived') {
    return this.prisma.db.$transaction(async (tx) => {
      // Dispatch holds a shared lock until the provider returns. A committed cancellation
      // therefore stops every send that has not already begun; queued jobs recheck this row.
      await tx.$queryRaw`SELECT id FROM announcements WHERE id=${id}::uuid FOR UPDATE`;
      const row = await tx.announcement.findUnique({ where: { id } });
      if (!row) throw missing();
      if (row.status === 'archived' || (status === 'canceled' && row.status !== 'published'))
        throw new ApiError(409, 'invalid_state', 'This announcement cannot make that transition.');
      await tx.announcement.update({ where: { id }, data: { status } });
      await this.audit.record(
        {
          action: `admin.announcement.${status}`,
          outcome: 'success',
          actorUserId: userId,
          targetType: 'announcement',
          targetId: id,
        },
        tx,
      );
      return { id, status };
    });
  }
  async notices(userId: string, query: PageQuery) {
    const { page, limit } = pageLimit(query.page, query.limit),
      now = this.clock.now();
    const where = {
      status: 'published',
      startsAt: { lte: now },
      expiresAt: { gt: now },
      dismissals: { none: { userId } },
    };
    const [items, total] = await Promise.all([
      this.prisma.db.announcement.findMany({
        where,
        orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
        take: limit,
        skip: (page - 1) * limit,
        select: { id: true, title: true, body: true, startsAt: true, expiresAt: true },
      }),
      this.prisma.db.announcement.count({ where }),
    ]);
    return { items, total, page, limit };
  }
  async dismiss(userId: string, id: string) {
    const row = await this.prisma.db.announcement.findFirst({
      where: {
        id,
        status: 'published',
        startsAt: { lte: this.clock.now() },
        expiresAt: { gt: this.clock.now() },
      },
    });
    if (!row) throw missing();
    await this.prisma.db.announcementDismissal.upsert({
      where: { announcementId_userId: { announcementId: id, userId } },
      create: { announcementId: id, userId },
      update: {},
    });
    return { id };
  }
  async unsubscribe(dto: UnsubscribeDto) {
    const expected = unsubscribeToken(this.env.REFRESH_TOKEN_PEPPER, dto.userId, dto.campaignId);
    if (!this.crypto.safeEqual(dto.token, expected))
      throw new ApiError(
        400,
        'invalid_link',
        'This unsubscribe link is invalid. Use your notification settings.',
      );
    const recipient = await this.prisma.db.campaignRecipient.findUnique({
      where: { campaignId_userId: { campaignId: dto.campaignId, userId: dto.userId } },
    });
    if (!recipient) throw missing();
    return this.prisma.db.$transaction(async (tx) => {
      await tx.notificationPreferences.upsert({
        where: { userId: dto.userId },
        create: { userId: dto.userId, productUpdates: false },
        update: { productUpdates: false },
      });
      await this.audit.record(
        {
          action: 'notifications.product_updates_unsubscribe',
          outcome: 'success',
          actorUserId: dto.userId,
        },
        tx,
      );
      return { productUpdates: false };
    });
  }
}
