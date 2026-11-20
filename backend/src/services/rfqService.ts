import type { Bid, Prisma, Rfq, Supplier } from '@prisma/client';
import { computeRanking, deriveStatus, type BidLike } from '../domain/auctionEngine.js';
import type { CreateRfqInput } from '../domain/schemas.js';
import { notFound } from '../lib/errors.js';
import { fromDateOnly, toDateOnly } from '../lib/format.js';
import { prisma } from '../lib/prisma.js';
import { publish } from '../realtime/broadcast.js';

type Db = Prisma.TransactionClient | typeof prisma;
type BidWithSupplier = Bid & { supplier: Pick<Supplier, 'id' | 'name'> };

/* ------------------------------------------------------------------ views */

export function toBidLike(b: BidWithSupplier): BidLike & { raw: BidWithSupplier } {
  return {
    id: b.id,
    supplierId: b.supplierId,
    supplierName: b.supplier.name,
    totalAmount: b.totalAmount.toNumber(),
    createdAt: b.createdAt,
    raw: b,
  };
}

export function bidView(b: BidWithSupplier) {
  return {
    id: b.id,
    supplierId: b.supplierId,
    supplierName: b.supplier.name,
    carrierName: b.carrierName,
    freightCharges: b.freightCharges.toNumber(),
    originCharges: b.originCharges.toNumber(),
    destinationCharges: b.destinationCharges.toNumber(),
    totalAmount: b.totalAmount.toNumber(),
    transitTimeDays: b.transitTimeDays,
    quoteValidUntil: toDateOnly(b.quoteValidUntil),
    createdAt: b.createdAt.toISOString(),
  };
}

export function listingRow(
  rfq: Rfq,
  extra: { lowestBid: { amount: number; supplierName: string } | null; bidCount: number },
  now = new Date(),
) {
  return {
    id: rfq.id,
    referenceId: rfq.referenceId,
    name: rfq.name,
    pickupDate: toDateOnly(rfq.pickupDate),
    bidStartAt: rfq.bidStartAt.toISOString(),
    bidCloseAt: rfq.bidCloseAt.toISOString(),
    currentCloseAt: rfq.currentCloseAt.toISOString(),
    forcedCloseAt: rfq.forcedCloseAt.toISOString(),
    triggerType: rfq.triggerType,
    triggerWindowMin: rfq.triggerWindowMin,
    extensionMin: rfq.extensionMin,
    extensionCount: rfq.extensionCount,
    // Derived from timestamps so it is exact even between closer-job ticks.
    status: deriveStatus(rfq, now),
    lowestBid: extra.lowestBid,
    bidCount: extra.bidCount,
  };
}
export type ListingRow = ReturnType<typeof listingRow>;

/** Listing row for one RFQ (used for socket payloads). */
export async function getListingRow(rfqId: string, db: Db = prisma, now = new Date()): Promise<ListingRow> {
  const rfq = await db.rfq.findUnique({ where: { id: rfqId } });
  if (!rfq) throw notFound('RFQ');
  const [l1, bidCount] = await Promise.all([
    db.bid.findFirst({
      where: { rfqId },
      orderBy: [{ totalAmount: 'asc' }, { createdAt: 'asc' }],
      include: { supplier: { select: { name: true } } },
    }),
    db.bid.count({ where: { rfqId } }),
  ]);
  return listingRow(rfq, {
    lowestBid: l1 ? { amount: l1.totalAmount.toNumber(), supplierName: l1.supplier.name } : null,
    bidCount,
  }, now);
}

/* --------------------------------------------------------------- commands */

function generateReferenceId() {
  const d = new Date();
  const ymd = d.toISOString().slice(0, 10).replace(/-/g, '');
  return `RFQ-${ymd}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
}

/**
 * Creates an RFQ. Business-rule validation (incl. "close in the future") happens in the
 * Zod schema at the API edge; the DB CHECK constraints are the last line of defence.
 */
export async function createRfq(input: Omit<CreateRfqInput, 'referenceId'> & { referenceId?: string }, now = new Date()) {
  const status = deriveStatus(
    { bidStartAt: input.bidStartAt, currentCloseAt: input.bidCloseAt, forcedCloseAt: input.forcedCloseAt },
    now,
  );
  const rfq = await prisma.rfq.create({
    data: {
      referenceId: input.referenceId ?? generateReferenceId(),
      name: input.name,
      pickupDate: fromDateOnly(input.pickupDate),
      bidStartAt: input.bidStartAt,
      bidCloseAt: input.bidCloseAt,
      currentCloseAt: input.bidCloseAt,
      forcedCloseAt: input.forcedCloseAt,
      triggerWindowMin: input.triggerWindowMin,
      extensionMin: input.extensionMin,
      triggerType: input.triggerType,
      status: status === 'SCHEDULED' ? 'SCHEDULED' : 'ACTIVE',
    },
  });
  const row = listingRow(rfq, { lowestBid: null, bidCount: 0 }, now);
  publish('rfq:created', { rfq: row });
  return row;
}

/* ---------------------------------------------------------------- queries */

export async function listRfqs() {
  const [rfqs, l1s, counts] = await Promise.all([
    prisma.rfq.findMany({ orderBy: [{ createdAt: 'desc' }] }),
    // One row per RFQ: its lowest bid. Suppliers can only lower their price, so the
    // overall minimum is always the L1 supplier's current bid.
    prisma.bid.findMany({
      distinct: ['rfqId'],
      orderBy: [{ rfqId: 'asc' }, { totalAmount: 'asc' }, { createdAt: 'asc' }],
      include: { supplier: { select: { name: true } } },
    }),
    prisma.bid.groupBy({ by: ['rfqId'], _count: { _all: true } }),
  ]);
  const l1ByRfq = new Map(l1s.map((b) => [b.rfqId, b]));
  const countByRfq = new Map(counts.map((c) => [c.rfqId, c._count._all]));
  const now = new Date();
  return rfqs.map((rfq) => {
    const l1 = l1ByRfq.get(rfq.id);
    return listingRow(
      rfq,
      {
        lowestBid: l1 ? { amount: l1.totalAmount.toNumber(), supplierName: l1.supplier.name } : null,
        bidCount: countByRfq.get(rfq.id) ?? 0,
      },
      now,
    );
  });
}

export async function getRfqDetails(id: string) {
  const rfq = await prisma.rfq.findUnique({
    where: { id },
    include: {
      bids: { include: { supplier: { select: { id: true, name: true } } } },
      logs: {
        // Newest first; an extension shares its bid's timestamp and should sit above it.
        orderBy: [{ createdAt: 'desc' }, { type: 'desc' }],
        include: { supplier: { select: { name: true } } },
      },
    },
  });
  if (!rfq) throw notFound('RFQ');

  const ranking = computeRanking(rfq.bids.map(toBidLike));
  const currentBidIds = new Map(ranking.map((r) => [r.bid.id, r.label]));
  const l1 = ranking[0];

  return {
    ...listingRow(rfq, {
      lowestBid: l1 ? { amount: l1.bid.totalAmount, supplierName: l1.supplierName } : null,
      bidCount: rfq.bids.length,
    }),
    // Current standing: one entry per supplier (their latest bid), L1 first.
    ranking: ranking.map((r) => ({ rank: r.rank, label: r.label, ...bidView(r.bid.raw) })),
    // Every bid ever submitted, sorted by price; superseded ones are flagged.
    bids: rfq.bids
      .map((b) => ({ ...bidView(b), currentRank: currentBidIds.get(b.id) ?? null }))
      .sort((a, b) => a.totalAmount - b.totalAmount || a.createdAt.localeCompare(b.createdAt)),
    activity: rfq.logs.map((l) => ({
      id: l.id,
      type: l.type,
      supplierName: l.supplier?.name ?? null,
      bidId: l.bidId,
      oldCloseAt: l.oldCloseAt?.toISOString() ?? null,
      newCloseAt: l.newCloseAt?.toISOString() ?? null,
      reason: l.reason,
      metadata: l.metadata,
      createdAt: l.createdAt.toISOString(),
    })),
    serverTime: new Date().toISOString(),
  };
}
