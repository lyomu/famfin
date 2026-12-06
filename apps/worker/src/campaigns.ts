import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@famfin/db';

/** At most 100 recipient events per tick across all campaigns. Publication froze the audience;
 * new opt-ins never join old campaigns. The locked announcement serializes enqueue/cancel/sends. */
export async function sweepCampaigns(prisma: PrismaClient, now: Date, production = false) {
  if (production) return 0; // No production broadcast approval exists.
  return prisma.$transaction(
    async (tx) => {
      const campaigns = await tx.$queryRaw<{ id: string; expires_at: Date }[]>`
      SELECT a.id,a.expires_at FROM announcements a
      WHERE a.status='published' AND a.email_enabled=true AND a.starts_at<=${now} AND a.expires_at>${now}
      AND EXISTS(SELECT 1 FROM campaign_recipients r WHERE r.campaign_id=a.id AND r.queued_at IS NULL)
      ORDER BY a.starts_at,a.id LIMIT 1 FOR UPDATE SKIP LOCKED`;
      const campaign = campaigns[0];
      if (!campaign) return 0;
      const recipients = await tx.campaignRecipient.findMany({
        where: { campaignId: campaign.id, queuedAt: null },
        take: 100,
        orderBy: { userId: 'asc' },
      });
      for (const recipient of recipients) {
        const id = randomUUID();
        const inserted = await tx.outboxEvent.createMany({
          data: [
            {
              id,
              type: 'email.product_announcement',
              recipientUserId: recipient.userId,
              payload: { campaignId: campaign.id },
              dedupeKey: `campaign:${campaign.id}:${recipient.userId}`,
              availableAt: now,
              expiresAt: campaign.expires_at,
            },
          ],
          skipDuplicates: true,
        });
        if (inserted.count)
          await tx.notificationLog.create({
            data: {
              outboxEventId: id,
              template: 'product_announcement',
              recipientMasked: '[queued]',
              status: 'queued',
            },
          });
        await tx.campaignRecipient.update({
          where: { campaignId_userId: { campaignId: campaign.id, userId: recipient.userId } },
          data: { queuedAt: now },
        });
      }
      return recipients.length;
    },
    { timeout: 30_000 },
  );
}
