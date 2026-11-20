import { Prisma } from '@prisma/client';
import {
  computeRanking,
  evaluateExtension,
  latestTotalFor,
  validateBidAllowed,
  type ExtensionDecision,
} from '../domain/auctionEngine.js';
import type { PlaceBidInput } from '../domain/schemas.js';
import { AppError, notFound } from '../lib/errors.js';
import { fromDateOnly } from '../lib/format.js';
import { prisma } from '../lib/prisma.js';
import { publish } from '../realtime/broadcast.js';
import { bidView, getListingRow, toBidLike } from './rfqService.js';

export interface PlaceBidOptions {
  /** Override the clock (seed data / tests). Defaults to the time the RFQ lock is acquired. */
  now?: Date;
}

/**
 * Places a bid atomically:
 *   lock RFQ row → validate → rank before/after → insert bid + log →
 *   evaluate trigger → extend (capped at forced close) + log → commit → broadcast.
 *
 * The `FOR UPDATE` lock serialises concurrent bids on the same RFQ so two bids
 * can never both read the old close time and lose an extension.
 */
export async function placeBid(rfqId: string, input: PlaceBidInput, opts: PlaceBidOptions = {}) {
  const result = await prisma.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM rfqs WHERE id = ${rfqId}::uuid FOR UPDATE`;
      if (locked.length === 0) throw notFound('RFQ');

      // Read the clock only after we hold the lock, so bid order == timestamp order.
      const now = opts.now ?? new Date();

      const [rfq, supplier, existing] = await Promise.all([
        tx.rfq.findUniqueOrThrow({ where: { id: rfqId } }),
        tx.supplier.findUnique({ where: { id: input.supplierId } }),
        tx.bid.findMany({ where: { rfqId }, include: { supplier: { select: { id: true, name: true } } } }),
      ]);
      if (!supplier) throw new AppError(400, 'VALIDATION_ERROR', 'Unknown supplier');

      const freight = new Prisma.Decimal(input.freightCharges).toDecimalPlaces(2);
      const origin = new Prisma.Decimal(input.originCharges).toDecimalPlaces(2);
      const destination = new Prisma.Decimal(input.destinationCharges).toDecimalPlaces(2);
      const total = freight.plus(origin).plus(destination);

      const existingLike = existing.map(toBidLike);
      const verdict = validateBidAllowed(rfq, now, latestTotalFor(existingLike, supplier.id), total.toNumber());
      if (!verdict.ok) throw new AppError(409, verdict.code, verdict.message);

      const before = computeRanking(existingLike);

      const bid = await tx.bid.create({
        data: {
          rfqId,
          supplierId: supplier.id,
          carrierName: input.carrierName,
          freightCharges: freight,
          originCharges: origin,
          destinationCharges: destination,
          totalAmount: total,
          transitTimeDays: input.transitTimeDays,
          quoteValidUntil: fromDateOnly(input.quoteValidUntil),
          createdAt: now,
        },
        include: { supplier: { select: { id: true, name: true } } },
      });

      const after = computeRanking([...existingLike, toBidLike(bid)]);
      const myRank = after.find((r) => r.supplierId === supplier.id)!;
      const decision: ExtensionDecision = evaluateExtension(rfq, now, before, after, { supplierName: supplier.name });

      await tx.activityLog.create({
        data: {
          rfqId,
          type: 'BID_SUBMITTED',
          supplierId: supplier.id,
          bidId: bid.id,
          reason:
            `${supplier.name} bid ${total.toFixed(2)} (${bid.carrierName}) → ${myRank.label}` +
            (decision.extend === false && decision.blockedByForcedClose
              ? '. No extension: forced close time reached'
              : ''),
          metadata: {
            totalAmount: total.toNumber(),
            rankAfter: myRank.rank,
            rankingBefore: before.map((r) => ({ supplier: r.supplierName, rank: r.rank })),
            rankingAfter: after.map((r) => ({ supplier: r.supplierName, rank: r.rank })),
          },
          createdAt: now,
        },
      });

      if (decision.extend) {
        await tx.rfq.update({
          where: { id: rfqId },
          data: { currentCloseAt: decision.newCloseAt, extensionCount: { increment: 1 } },
        });
        await tx.activityLog.create({
          data: {
            rfqId,
            type: 'TIME_EXTENDED',
            supplierId: supplier.id,
            bidId: bid.id,
            oldCloseAt: decision.oldCloseAt,
            newCloseAt: decision.newCloseAt,
            reason: decision.reason,
            metadata: { triggerType: rfq.triggerType, cappedAtForced: decision.cappedAtForced },
            createdAt: now,
          },
        });
      }

      const row = await getListingRow(rfqId, tx);
      return { bid, rank: myRank.label, decision, row };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, maxWait: 10_000, timeout: 15_000 },
  );

  // Broadcast only after commit.
  publish('bid:placed', { rfqId, rfq: result.row, bid: bidView(result.bid), rank: result.rank }, rfqId);
  if (result.decision.extend) {
    publish(
      'auction:extended',
      {
        rfqId,
        rfq: result.row,
        oldCloseAt: result.decision.oldCloseAt.toISOString(),
        newCloseAt: result.decision.newCloseAt.toISOString(),
        reason: result.decision.reason,
      },
      rfqId,
    );
  }

  return {
    bid: bidView(result.bid),
    rank: result.rank,
    extension: result.decision.extend
      ? {
          oldCloseAt: result.decision.oldCloseAt.toISOString(),
          newCloseAt: result.decision.newCloseAt.toISOString(),
          cappedAtForced: result.decision.cappedAtForced,
          reason: result.decision.reason,
        }
      : null,
    rfq: result.row,
  };
}
