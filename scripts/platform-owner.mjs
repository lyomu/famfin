// Explicit operator procedure. No default identity, password creation, email or data deletion.
import { createPrisma } from '../packages/db/dist/index.js';
const [command, email, ...reasonParts] = process.argv.slice(2);
if (!['grant', 'revoke'].includes(command) || !email || !reasonParts.length) {
  console.error(
    'Usage: node --env-file=.env scripts/platform-owner.mjs grant|revoke <verified-email> <reason>',
  );
  process.exit(1);
}
const reason = reasonParts.join(' ');
if (reason.length > 500 || !process.env.DATABASE_URL)
  throw new Error('A database URL and reason of at most 500 characters are required.');
const db = createPrisma(process.env.DATABASE_URL);
try {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(47203419)`;
    const user = await tx.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      select: { id: true, status: true, emailVerifiedAt: true },
    });
    if (!user) throw new Error('Select an existing account.');
    if (command === 'grant' && (!user.emailVerifiedAt || user.status !== 'active'))
      throw new Error('Grant requires an existing active, verified account.');
    const existing = await tx.platformOwner.findUnique({ where: { id: 1 } });
    if (command === 'grant') {
      if (existing && !existing.revokedAt && existing.userId !== user.id)
        throw new Error('Revoke the current founder grant explicitly before replacing it.');
      await tx.platformOwner.upsert({
        where: { id: 1 },
        create: { id: 1, userId: user.id },
        update: { userId: user.id, grantedAt: new Date(), revokedAt: null },
      });
    } else {
      if (!existing || existing.userId !== user.id || existing.revokedAt)
        throw new Error('No matching active founder grant.');
      await tx.platformOwner.update({ where: { id: 1 }, data: { revokedAt: new Date() } });
    }
    await tx.adminSession.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await tx.auditEvent.create({
      data: {
        action: `admin.operator.${command}`,
        outcome: 'success',
        targetType: 'platform_owner',
        targetId: user.id,
        metadata: { reason, channel: 'operator_cli' },
      },
    });
  });
  console.log(`Founder ${command} recorded. No password or customer data was changed.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Operator action failed.');
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
