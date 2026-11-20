import { describe, expect, it } from 'vitest';
import {
  computeExtension,
  computeRanking,
  deriveStatus,
  evaluateExtension,
  evaluateTrigger,
  isInTriggerWindow,
  latestTotalFor,
  validateBidAllowed,
  type AuctionTiming,
  type BidLike,
  type TriggerType,
} from '../../src/domain/auctionEngine.js';

// Spec example: close 18:00, forced 18:30, X = 10, Y = 5.
const at = (hhmm: string, sec = 0) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(Date.UTC(2026, 0, 15, h, m, sec));
};

const rfq = (over: Partial<AuctionTiming> = {}): AuctionTiming => ({
  bidStartAt: at('17:00'),
  currentCloseAt: at('18:00'),
  forcedCloseAt: at('18:30'),
  triggerWindowMin: 10,
  extensionMin: 5,
  triggerType: 'BID_RECEIVED',
  ...over,
});

let seq = 0;
const bid = (supplier: string, total: number, time: Date): BidLike => ({
  id: `b${++seq}`,
  supplierId: supplier,
  supplierName: supplier,
  totalAmount: total,
  createdAt: time,
});

describe('computeRanking', () => {
  it('ranks suppliers by their latest bid, ascending', () => {
    const r = computeRanking([
      bid('A', 1000, at('17:10')),
      bid('B', 900, at('17:11')),
      bid('A', 800, at('17:12')), // A's latest
      bid('C', 950, at('17:13')),
    ]);
    expect(r.map((e) => [e.label, e.supplierId, e.bid.totalAmount])).toEqual([
      ['L1', 'A', 800],
      ['L2', 'B', 900],
      ['L3', 'C', 950],
    ]);
  });

  it('breaks ties by earlier submission', () => {
    const r = computeRanking([bid('B', 500, at('17:20')), bid('A', 500, at('17:10'))]);
    expect(r.map((e) => e.supplierId)).toEqual(['A', 'B']);
  });

  it('returns empty for no bids', () => {
    expect(computeRanking([])).toEqual([]);
  });

  it('latestTotalFor returns the supplier’s most recent total', () => {
    const bids = [bid('A', 1000, at('17:10')), bid('A', 900, at('17:20'))];
    expect(latestTotalFor(bids, 'A')).toBe(900);
    expect(latestTotalFor(bids, 'Z')).toBeNull();
  });
});

describe('deriveStatus', () => {
  it.each([
    ['16:59', 'SCHEDULED'],
    ['17:00', 'ACTIVE'],
    ['17:59', 'ACTIVE'],
    ['18:00', 'CLOSED'],
  ] as const)('at %s → %s', (time, status) => {
    expect(deriveStatus(rfq(), at(time))).toBe(status);
  });

  it('is FORCE_CLOSED when the close reached the forced time', () => {
    expect(deriveStatus(rfq({ currentCloseAt: at('18:30') }), at('18:30'))).toBe('FORCE_CLOSED');
  });
});

describe('validateBidAllowed', () => {
  it('accepts a first bid while active', () => {
    expect(validateBidAllowed(rfq(), at('17:30'), null, 1000)).toEqual({ ok: true });
  });
  it('rejects before start', () => {
    expect(validateBidAllowed(rfq(), at('16:00'), null, 1000)).toMatchObject({ code: 'AUCTION_NOT_STARTED' });
  });
  it('rejects exactly at close', () => {
    expect(validateBidAllowed(rfq(), at('18:00'), null, 1000)).toMatchObject({ code: 'AUCTION_CLOSED' });
  });
  it('accepts at the extended close minus 1s', () => {
    expect(validateBidAllowed(rfq({ currentCloseAt: at('18:05') }), at('18:04', 59), null, 1)).toEqual({ ok: true });
  });
  it('rejects a re-bid that is not lower', () => {
    expect(validateBidAllowed(rfq(), at('17:30'), 1000, 1000)).toMatchObject({ code: 'BID_NOT_LOWER' });
    expect(validateBidAllowed(rfq(), at('17:30'), 1000, 1200)).toMatchObject({ code: 'BID_NOT_LOWER' });
  });
  it('accepts a lower re-bid', () => {
    expect(validateBidAllowed(rfq(), at('17:30'), 1000, 999.99)).toEqual({ ok: true });
  });
});

describe('isInTriggerWindow (X = 10 → 17:50–18:00)', () => {
  it.each([
    ['17:49', 59, false],
    ['17:50', 0, true], // window boundary is inclusive
    ['17:55', 0, true],
    ['17:59', 59, true],
    ['18:00', 0, false], // closed
  ] as const)('%s:%s → %s', (time, sec, expected) => {
    expect(isInTriggerWindow(rfq(), at(time, sec))).toBe(expected);
  });
});

describe('evaluateTrigger', () => {
  const A1000 = bid('A', 1000, at('17:10'));
  const B1100 = bid('B', 1100, at('17:11'));
  const C1200 = bid('C', 1200, at('17:12'));
  const base = [A1000, B1100, C1200];
  const before = computeRanking(base);
  const afterWith = (b: BidLike) => computeRanking([...base, b]);

  const cases: Array<[string, TriggerType, BidLike, boolean]> = [
    ['BID_RECEIVED fires on any bid', 'BID_RECEIVED', bid('C', 1150, at('17:55')), true],
    ['ANY_RANK_CHANGE fires when B underbids A', 'ANY_RANK_CHANGE', bid('B', 900, at('17:58')), true],
    ['ANY_RANK_CHANGE fires when C passes B', 'ANY_RANK_CHANGE', bid('C', 1050, at('17:58')), true],
    ['ANY_RANK_CHANGE ignores a lower bid with the same rank', 'ANY_RANK_CHANGE', bid('C', 1150, at('17:58')), false],
    ['ANY_RANK_CHANGE fires when a new supplier enters (others shift)', 'ANY_RANK_CHANGE', bid('D', 500, at('17:58')), true],
    ['ANY_RANK_CHANGE fires when a new supplier enters last', 'ANY_RANK_CHANGE', bid('D', 5000, at('17:58')), true],
    ['L1_CHANGE fires when C becomes lowest', 'L1_CHANGE', bid('C', 999, at('17:59')), true],
    ['L1_CHANGE ignores a change below L1', 'L1_CHANGE', bid('C', 1050, at('17:59')), false],
    ['L1_CHANGE ignores L1 lowering their own price', 'L1_CHANGE', bid('A', 950, at('17:59')), false],
  ];

  it.each(cases)('%s', (_name, type, newBid, fires) => {
    expect(evaluateTrigger(type, before, afterWith(newBid), newBid).fires).toBe(fires);
  });

  it('L1_CHANGE treats the very first bid as a new L1', () => {
    const first = bid('A', 1000, at('17:55'));
    expect(evaluateTrigger('L1_CHANGE', [], computeRanking([first]), first).fires).toBe(true);
  });

  it('describes the rank change in the reason', () => {
    const b = bid('B', 900, at('17:58'));
    expect(evaluateTrigger('ANY_RANK_CHANGE', before, afterWith(b), b).reason).toContain('B L2→L1');
  });
});

describe('computeExtension', () => {
  it('adds Y to the current close (18:00 → 18:05)', () => {
    expect(computeExtension(rfq())).toEqual({ newCloseAt: at('18:05'), cappedAtForced: false });
  });
  it('caps at the forced close', () => {
    expect(computeExtension(rfq({ currentCloseAt: at('18:28') }))).toEqual({
      newCloseAt: at('18:30'),
      cappedAtForced: true,
    });
  });
  it('lands exactly on forced close without being marked capped', () => {
    expect(computeExtension(rfq({ currentCloseAt: at('18:25') }))).toEqual({
      newCloseAt: at('18:30'),
      cappedAtForced: false,
    });
  });
  it('returns null once at forced close', () => {
    expect(computeExtension(rfq({ currentCloseAt: at('18:30') }))).toBeNull();
  });
});

describe('evaluateExtension (end-to-end decision)', () => {
  const A = bid('A', 1000, at('17:10'));
  const decide = (r: AuctionTiming, newBid: BidLike, now: Date) =>
    evaluateExtension(r, now, computeRanking([A]), computeRanking([A, newBid]), newBid);

  it('does not extend outside the window', () => {
    const d = decide(rfq(), bid('B', 900, at('17:40')), at('17:40'));
    expect(d).toMatchObject({ extend: false, reason: 'Outside trigger window' });
  });

  it('extends on a bid in the window (spec example 6.3a)', () => {
    const d = decide(rfq(), bid('B', 900, at('17:55')), at('17:55'));
    expect(d).toMatchObject({ extend: true, oldCloseAt: at('18:00'), newCloseAt: at('18:05') });
  });

  it('does not extend when the trigger does not fire', () => {
    const d = decide(rfq({ triggerType: 'L1_CHANGE' }), bid('B', 1100, at('17:55')), at('17:55'));
    expect(d.extend).toBe(false);
  });

  it('chains extensions but never passes the forced close', () => {
    let state = rfq();
    const closes: string[] = [];
    for (let i = 0; i < 10; i++) {
      const now = new Date(state.currentCloseAt.getTime() - 60_000); // 1 min before close
      const d = decide(state, bid('B', 900 - i, now), now);
      if (!d.extend) {
        expect(d.blockedByForcedClose).toBe(true);
        break;
      }
      expect(d.newCloseAt.getTime()).toBeLessThanOrEqual(state.forcedCloseAt.getTime());
      state = { ...state, currentCloseAt: d.newCloseAt };
      closes.push(d.newCloseAt.toISOString().slice(11, 16));
    }
    expect(closes).toEqual(['18:05', '18:10', '18:15', '18:20', '18:25', '18:30']);
    expect(deriveStatus(state, at('18:30'))).toBe('FORCE_CLOSED');
  });

  it('reports a capped extension in the reason', () => {
    const d = decide(rfq({ currentCloseAt: at('18:28') }), bid('B', 900, at('18:27')), at('18:27'));
    expect(d).toMatchObject({ extend: true, cappedAtForced: true, newCloseAt: at('18:30') });
    if (d.extend) expect(d.reason).toContain('capped at forced close');
  });
});
