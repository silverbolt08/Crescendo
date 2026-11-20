import { deriveStatus } from '../domain/auctionEngine.js';
import { prisma } from '../lib/prisma.js';
import { publish } from '../realtime/broadcast.js';
import { getListingRow } from '../services/rfqService.js';

/**
 * Reconciles stored status with time:
 *   SCHEDULED → ACTIVE once bidding opens,
 *   ACTIVE    → CLOSED / FORCE_CLOSED once the (possibly extended) close passes.
 * Each transition re-checks under a row lock, so a bid that extends the auction at
 * the last moment always wins over the closer. Safe to run repeatedly.
 */
export async function runCloserTick(now = new Date()) {
  const due = await prisma.rfq.findMany({
    where: {
      OR: [
        { status: 'SCHEDULED', bidStartAt: { lte: now } },
        { status: { in: ['SCHEDULED', 'ACTIVE'] }, currentCloseAt: { lte: now } },
      ],
    },
    select: { id: true },
  });

  const events: Array<{ event: string; rfqId: string }> = [];
  for (const { id } of due) {
    const event = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM rfqs WHERE id = ${id}::uuid FOR UPDATE`;
      const rfq = await tx.rfq.findUniqueOrThrow({ where: { id } });
      const derived = deriveStatus(rfq, now);
      if (derived === rfq.status) return null;

      if (derived === 'ACTIVE') {
        await tx.rfq.update({ where: { id }, data: { status: 'ACTIVE' } });
        await tx.activityLog.create({
          data: { rfqId: id, type: 'AUCTION_STARTED', reason: 'Bidding opened', createdAt: rfq.bidStartAt },
        });
        return 'auction:started';
      }
      if (derived === 'CLOSED' || derived === 'FORCE_CLOSED') {
        const forced = derived === 'FORCE_CLOSED';
        if (rfq.status === 'SCHEDULED') {
          await tx.activityLog.create({
            data: { rfqId: id, type: 'AUCTION_STARTED', reason: 'Bidding opened', createdAt: rfq.bidStartAt },
          });
        }
        await tx.rfq.update({ where: { id }, data: { status: derived, closedAt: rfq.currentCloseAt } });
        await tx.activityLog.create({
          data: {
            rfqId: id,
            type: forced ? 'AUCTION_FORCE_CLOSED' : 'AUCTION_CLOSED',
            reason: forced
              ? 'Auction force-closed: forced bid close time reached'
              : rfq.extensionCount > 0
                ? `Auction closed after ${rfq.extensionCount} extension(s)`
                : 'Auction closed at scheduled close time',
            createdAt: rfq.currentCloseAt,
          },
        });
        return 'auction:closed';
      }
      return null;
    });
    if (event) events.push({ event, rfqId: id });
  }

  for (const { event, rfqId } of events) {
    const row = await getListingRow(rfqId, prisma, now);
    publish(event, { rfqId, rfq: row, status: row.status }, rfqId);
  }
  return events.length;
}

export function startCloser(intervalMs = 1000) {
  let running = false;
  const timer = setInterval(async () => {
    if (running) return; // never overlap ticks
    running = true;
    try {
      await runCloserTick();
    } catch (err) {
      console.error('[closer] tick failed', err);
    } finally {
      running = false;
    }
  }, intervalMs);
  return () => clearInterval(timer);
}
