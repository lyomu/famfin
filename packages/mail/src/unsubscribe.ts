import { createHmac } from 'node:crypto';
/** Scoped capability: can only disable product updates, never authenticate or change billing/security. */
export function unsubscribeToken(pepper: string, userId: string, campaignId: string) {
  return createHmac('sha256', pepper)
    .update(`product-unsubscribe:v1:${userId}:${campaignId}`)
    .digest('hex');
}
