/**
 * Pure British-auction rules. No I/O, no clock access: callers pass `now`.
 * Every rule from the assignment lives here so it can be tested exhaustively.
 */

export type TriggerType = 'BID_RECEIVED' | 'ANY_RANK_CHANGE' | 'L1_CHANGE';
export type AuctionStatus = 'SCHEDULED' | 'ACTIVE' | 'CLOSED' | 'FORCE_CLOSED';

const MINUTE_MS = 60_000;

export interface AuctionTiming {
  bidStartAt: Date;
  currentCloseAt: Date;
  forcedCloseAt: Date;
  triggerWindowMin: number; // X
  extensionMin: number; // Y
  triggerType: TriggerType;
}

export interface BidLike {
  id: string;
  supplierId: string;
  supplierName: string;
  totalAmount: number;
  createdAt: Date;
}

export interface RankedEntry<B extends BidLike = BidLike> {
  rank: number;
  label: string; // "L1", "L2", ...
  supplierId: string;
  supplierName: string;
  bid: B;
}

/* ------------------------------------------------------------------ ranking */

/**
 * Ranks suppliers by their latest bid (ascending total).
 * Ties go to whoever submitted that price first.
 */
export function computeRanking<B extends BidLike>(bids: readonly B[]): RankedEntry<B>[] {
  const latest = new Map<string, B>();
  for (const bid of bids) {
    const prev = latest.get(bid.supplierId);
    if (!prev || bid.createdAt.getTime() >= prev.createdAt.getTime()) {
      latest.set(bid.supplierId, bid);
    }
  }
  return [...latest.values()]
    .sort(
      (a, b) =>
        a.totalAmount - b.totalAmount ||
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    )
    .map((bid, i) => ({
      rank: i + 1,
      label: `L${i + 1}`,
      supplierId: bid.supplierId,
      supplierName: bid.supplierName,
      bid,
    }));
}

/** The supplier's most recent total, or null if they have not bid yet. */
export function latestTotalFor(bids: readonly BidLike[], supplierId: string): number | null {
  let latest: BidLike | null = null;
  for (const b of bids) {
    if (b.supplierId === supplierId && (!latest || b.createdAt >= latest.createdAt)) latest = b;
  }
  return latest ? latest.totalAmount : null;
}

/* ------------------------------------------------------------------- status */

export function deriveStatus(
  rfq: Pick<AuctionTiming, 'bidStartAt' | 'currentCloseAt' | 'forcedCloseAt'>,
  now: Date,
): AuctionStatus {
  const t = now.getTime();
  if (t < rfq.bidStartAt.getTime()) return 'SCHEDULED';
  if (t < rfq.currentCloseAt.getTime()) return 'ACTIVE';
  return rfq.currentCloseAt.getTime() >= rfq.forcedCloseAt.getTime() ? 'FORCE_CLOSED' : 'CLOSED';
}

/* --------------------------------------------------------- bid admissibility */

export type BidRejection =
  | { ok: false; code: 'AUCTION_NOT_STARTED'; message: string }
  | { ok: false; code: 'AUCTION_CLOSED'; message: string }
  | { ok: false; code: 'BID_NOT_LOWER'; message: string };

export function validateBidAllowed(
  rfq: Pick<AuctionTiming, 'bidStartAt' | 'currentCloseAt' | 'forcedCloseAt'>,
  now: Date,
  supplierPreviousTotal: number | null,
  newTotal: number,
): { ok: true } | BidRejection {
  const status = deriveStatus(rfq, now);
  if (status === 'SCHEDULED') {
    return { ok: false, code: 'AUCTION_NOT_STARTED', message: 'Bidding has not started yet.' };
  }
  if (status !== 'ACTIVE') {
    return { ok: false, code: 'AUCTION_CLOSED', message: 'Bidding for this RFQ has closed.' };
  }
  if (supplierPreviousTotal !== null && newTotal >= supplierPreviousTotal) {
    return {
      ok: false,
      code: 'BID_NOT_LOWER',
      message: `New bid must be lower than your previous bid of ${supplierPreviousTotal.toFixed(2)}.`,
    };
  }
  return { ok: true };
}

/* --------------------------------------------------------- trigger handling */

/** True when `now` falls inside the last X minutes before the current close. */
export function isInTriggerWindow(
  rfq: Pick<AuctionTiming, 'currentCloseAt' | 'triggerWindowMin'>,
  now: Date,
): boolean {
  const close = rfq.currentCloseAt.getTime();
  const windowStart = close - rfq.triggerWindowMin * MINUTE_MS;
  const t = now.getTime();
  return t >= windowStart && t < close;
}

export interface TriggerResult {
  fires: boolean;
  reason: string;
}

/** Does this bid, given rankings before and after it, satisfy the RFQ's trigger type? */
export function evaluateTrigger(
  triggerType: TriggerType,
  before: readonly RankedEntry[],
  after: readonly RankedEntry[],
  bidder: { supplierName: string },
): TriggerResult {
  switch (triggerType) {
    case 'BID_RECEIVED':
      return { fires: true, reason: `Bid received from ${bidder.supplierName}` };

    case 'ANY_RANK_CHANGE': {
      const beforeRank = new Map(before.map((e) => [e.supplierId, e.rank]));
      const changes = after
        .filter((e) => beforeRank.get(e.supplierId) !== e.rank)
        .map((e) => {
          const prev = beforeRank.get(e.supplierId);
          return prev === undefined
            ? `${e.supplierName} entered at ${e.label}`
            : `${e.supplierName} L${prev}→${e.label}`;
        });
      return changes.length > 0
        ? { fires: true, reason: `Supplier ranking changed (${changes.join(', ')})` }
        : { fires: false, reason: 'No change in supplier ranking' };
    }

    case 'L1_CHANGE': {
      const prevL1 = before[0];
      const newL1 = after[0];
      if (newL1 && prevL1?.supplierId !== newL1.supplierId) {
        return {
          fires: true,
          reason: prevL1
            ? `Lowest bidder (L1) changed from ${prevL1.supplierName} to ${newL1.supplierName}`
            : `${newL1.supplierName} became the first lowest bidder (L1)`,
        };
      }
      return { fires: false, reason: 'Lowest bidder (L1) unchanged' };
    }
  }
}

/** New close time after one extension, capped at the forced close. Null if no room left. */
export function computeExtension(
  rfq: Pick<AuctionTiming, 'currentCloseAt' | 'forcedCloseAt' | 'extensionMin'>,
): { newCloseAt: Date; cappedAtForced: boolean } | null {
  const current = rfq.currentCloseAt.getTime();
  const forced = rfq.forcedCloseAt.getTime();
  if (current >= forced) return null;
  const desired = current + rfq.extensionMin * MINUTE_MS;
  return desired >= forced
    ? { newCloseAt: new Date(forced), cappedAtForced: desired > forced }
    : { newCloseAt: new Date(desired), cappedAtForced: false };
}

export type ExtensionDecision =
  | { extend: false; reason: string; blockedByForcedClose: boolean }
  | {
      extend: true;
      oldCloseAt: Date;
      newCloseAt: Date;
      cappedAtForced: boolean;
      reason: string;
    };

/**
 * Full decision for one accepted bid: in window? trigger fired? room before forced close?
 * Call with the RFQ state as it was before the bid.
 */
export function evaluateExtension(
  rfq: AuctionTiming,
  now: Date,
  before: readonly RankedEntry[],
  after: readonly RankedEntry[],
  bidder: { supplierName: string },
): ExtensionDecision {
  if (!isInTriggerWindow(rfq, now)) {
    return { extend: false, reason: 'Outside trigger window', blockedByForcedClose: false };
  }
  const trigger = evaluateTrigger(rfq.triggerType, before, after, bidder);
  if (!trigger.fires) {
    return { extend: false, reason: trigger.reason, blockedByForcedClose: false };
  }
  const ext = computeExtension(rfq);
  if (!ext) {
    return {
      extend: false,
      reason: `${trigger.reason}, but the auction is already at its forced close time`,
      blockedByForcedClose: true,
    };
  }
  const addedMin = Math.round((ext.newCloseAt.getTime() - rfq.currentCloseAt.getTime()) / MINUTE_MS * 100) / 100;
  const window = `within last ${rfq.triggerWindowMin} min`;
  const suffix = ext.cappedAtForced
    ? `extended by ${addedMin} min (capped at forced close)`
    : `extended by ${rfq.extensionMin} min`;
  return {
    extend: true,
    oldCloseAt: rfq.currentCloseAt,
    newCloseAt: ext.newCloseAt,
    cappedAtForced: ext.cappedAtForced,
    reason: `${trigger.reason} ${window}; ${suffix}`,
  };
}
