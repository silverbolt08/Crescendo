import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { runCloserTick } from '../../src/jobs/closer.js';
import { prisma } from '../../src/lib/prisma.js';

const app = createApp();
const MIN = 60_000;
const iso = (offsetMin: number) => new Date(Date.now() + offsetMin * MIN).toISOString();
const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

let suppliers: { id: string; name: string }[] = [];

async function makeSuppliers(n: number) {
  suppliers = [];
  for (let i = 0; i < n; i++) {
    suppliers.push(await prisma.supplier.create({ data: { name: `Supplier ${String(i + 1).padStart(2, '0')}` } }));
  }
}

function rfqBody(over: Record<string, unknown> = {}) {
  return {
    name: 'Test lane',
    pickupDate: day(7),
    bidStartAt: iso(-10),
    bidCloseAt: iso(60),
    forcedCloseAt: iso(90),
    triggerWindowMin: 10,
    extensionMin: 5,
    triggerType: 'BID_RECEIVED',
    ...over,
  };
}

async function createRfq(over: Record<string, unknown> = {}) {
  const res = await request(app).post('/api/rfqs').send(rfqBody(over));
  expect(res.status).toBe(201);
  return res.body.data as { id: string; currentCloseAt: string; forcedCloseAt: string };
}

function bid(supplierIdx: number, freight: number, over: Record<string, unknown> = {}) {
  return {
    supplierId: suppliers[supplierIdx].id,
    carrierName: `Carrier ${supplierIdx}`,
    freightCharges: freight,
    originCharges: 100,
    destinationCharges: 50,
    transitTimeDays: 4,
    quoteValidUntil: day(30),
    ...over,
  };
}

const placeBid = (rfqId: string, body: ReturnType<typeof bid>) =>
  request(app).post(`/api/rfqs/${rfqId}/bids`).send(body);

beforeEach(async () => {
  await prisma.activityLog.deleteMany();
  await prisma.bid.deleteMany();
  await prisma.rfq.deleteMany();
  await prisma.supplier.deleteMany();
  await makeSuppliers(4);
});

afterAll(() => prisma.$disconnect());

describe('RFQ creation', () => {
  it('creates an RFQ and lists it', async () => {
    const rfq = await createRfq({ referenceId: 'RFQ-T-1' });
    const list = await request(app).get('/api/rfqs');
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({
      id: rfq.id,
      referenceId: 'RFQ-T-1',
      status: 'ACTIVE',
      lowestBid: null,
      bidCount: 0,
      triggerWindowMin: 10,
      extensionMin: 5,
    });
  });

  it('rejects forced close not later than bid close', async () => {
    const res = await request(app)
      .post('/api/rfqs')
      .send(rfqBody({ bidCloseAt: iso(60), forcedCloseAt: iso(60) }));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details).toContainEqual(expect.objectContaining({ path: 'forcedCloseAt' }));
  });

  it('rejects a close time in the past', async () => {
    const res = await request(app).post('/api/rfqs').send(rfqBody({ bidStartAt: iso(-30), bidCloseAt: iso(-1) }));
    expect(res.status).toBe(400);
  });

  it('rejects a duplicate reference id', async () => {
    await createRfq({ referenceId: 'DUP-1' });
    const res = await request(app).post('/api/rfqs').send(rfqBody({ referenceId: 'DUP-1' }));
    expect(res.status).toBe(409);
  });

  it('DB CHECK constraint backs up the forced-close rule', async () => {
    await expect(
      prisma.rfq.create({
        data: {
          referenceId: 'RAW-1',
          name: 'x',
          pickupDate: new Date(),
          bidStartAt: new Date(Date.now() - MIN),
          bidCloseAt: new Date(Date.now() + 10 * MIN),
          currentCloseAt: new Date(Date.now() + 10 * MIN),
          forcedCloseAt: new Date(Date.now() + 5 * MIN),
          triggerWindowMin: 1,
          extensionMin: 1,
          triggerType: 'BID_RECEIVED',
        },
      }),
    ).rejects.toThrow(/check constraint/i);
  });
});

describe('Bidding', () => {
  it('ranks suppliers and exposes quote details', async () => {
    const rfq = await createRfq();
    expect((await placeBid(rfq.id, bid(0, 1000))).status).toBe(201);
    expect((await placeBid(rfq.id, bid(1, 900))).body.data.rank).toBe('L1');
    expect((await placeBid(rfq.id, bid(2, 1100))).body.data.rank).toBe('L3');

    const d = (await request(app).get(`/api/rfqs/${rfq.id}`)).body.data;
    expect(d.ranking.map((r: { label: string; supplierName: string }) => [r.label, r.supplierName])).toEqual([
      ['L1', 'Supplier 02'],
      ['L2', 'Supplier 01'],
      ['L3', 'Supplier 03'],
    ]);
    expect(d.ranking[0]).toMatchObject({
      freightCharges: 900,
      originCharges: 100,
      destinationCharges: 50,
      totalAmount: 1050,
      transitTimeDays: 4,
      carrierName: 'Carrier 1',
    });
    expect(d.lowestBid).toEqual({ amount: 1050, supplierName: 'Supplier 02' });
    expect(d.activity.filter((a: { type: string }) => a.type === 'BID_SUBMITTED')).toHaveLength(3);
    // Outside the trigger window → no extension.
    expect(d.extensionCount).toBe(0);
    expect(d.currentCloseAt).toBe(rfq.currentCloseAt);
  });

  it('only allows a supplier to lower their own price', async () => {
    const rfq = await createRfq();
    await placeBid(rfq.id, bid(0, 1000));
    const same = await placeBid(rfq.id, bid(0, 1000));
    expect(same.status).toBe(409);
    expect(same.body.error.code).toBe('BID_NOT_LOWER');
    expect((await placeBid(rfq.id, bid(0, 999))).status).toBe(201);
  });

  it('rejects bids before start and for unknown RFQs', async () => {
    const rfq = await createRfq({ bidStartAt: iso(30), bidCloseAt: iso(60), forcedCloseAt: iso(90) });
    const res = await placeBid(rfq.id, bid(0, 1000));
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('AUCTION_NOT_STARTED');
    expect((await placeBid('00000000-0000-0000-0000-000000000000', bid(0, 1000))).status).toBe(404);
  });

  it('validates the bid body', async () => {
    const rfq = await createRfq();
    const res = await placeBid(rfq.id, bid(0, -5, { transitTimeDays: 0 }));
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(
      expect.arrayContaining(['freightCharges', 'transitTimeDays']),
    );
  });
});

describe('Extensions', () => {
  it('BID_RECEIVED: a bid inside the window extends by Y and logs the reason', async () => {
    const rfq = await createRfq({ bidCloseAt: iso(2), forcedCloseAt: iso(30), triggerWindowMin: 10, extensionMin: 5 });
    const res = await placeBid(rfq.id, bid(0, 1000));
    expect(res.status).toBe(201);
    const expected = new Date(new Date(rfq.currentCloseAt).getTime() + 5 * MIN).toISOString();
    expect(res.body.data.extension).toMatchObject({ oldCloseAt: rfq.currentCloseAt, newCloseAt: expected });

    const d = (await request(app).get(`/api/rfqs/${rfq.id}`)).body.data;
    expect(d.currentCloseAt).toBe(expected);
    expect(d.extensionCount).toBe(1);
    const ext = d.activity.find((a: { type: string }) => a.type === 'TIME_EXTENDED');
    expect(ext).toMatchObject({ oldCloseAt: rfq.currentCloseAt, newCloseAt: expected });
    expect(ext.reason).toMatch(/Bid received from Supplier 01 within last 10 min; extended by 5 min/);
  });

  it('L1_CHANGE: extends only when the lowest bidder changes', async () => {
    const rfq = await createRfq({ triggerType: 'L1_CHANGE', bidCloseAt: iso(2), forcedCloseAt: iso(30) });
    expect((await placeBid(rfq.id, bid(0, 1000))).body.data.extension).not.toBeNull(); // first L1
    expect((await placeBid(rfq.id, bid(1, 1200))).body.data.extension).toBeNull(); // L2 only
    expect((await placeBid(rfq.id, bid(1, 1100))).body.data.extension).toBeNull(); // still L2
    const flip = await placeBid(rfq.id, bid(2, 800)); // new L1
    expect(flip.body.data.extension.reason).toContain('changed from Supplier 01 to Supplier 03');
  });

  it('ANY_RANK_CHANGE: ignores a re-bid that keeps the same rank', async () => {
    // Wide window so earlier extensions don't push "now" outside it.
    const rfq = await createRfq({
      triggerType: 'ANY_RANK_CHANGE',
      bidCloseAt: iso(2),
      forcedCloseAt: iso(60),
      triggerWindowMin: 30,
      extensionMin: 1,
    });
    await placeBid(rfq.id, bid(0, 1000));
    await placeBid(rfq.id, bid(1, 1200));
    expect((await placeBid(rfq.id, bid(1, 1150))).body.data.extension).toBeNull();
    expect((await placeBid(rfq.id, bid(1, 900))).body.data.extension).not.toBeNull();
  });

  it('never extends past the forced close', async () => {
    const rfq = await createRfq({ bidCloseAt: iso(2), forcedCloseAt: iso(4), extensionMin: 5 });
    const res = await placeBid(rfq.id, bid(0, 1000));
    expect(res.body.data.extension).toMatchObject({ newCloseAt: rfq.forcedCloseAt, cappedAtForced: true });
    const again = await placeBid(rfq.id, bid(1, 900));
    expect(again.status).toBe(201);
    expect(again.body.data.extension).toBeNull();
    const d = (await request(app).get(`/api/rfqs/${rfq.id}`)).body.data;
    expect(d.currentCloseAt).toBe(rfq.forcedCloseAt);
  });

  it('serialises concurrent bids: no lost extensions, never past forced close', async () => {
    await prisma.supplier.deleteMany();
    await makeSuppliers(20);
    // Close in 2 min, forced in 5 min, Y = 1 → exactly 3 extensions possible.
    const rfq = await createRfq({ bidCloseAt: iso(2), forcedCloseAt: iso(5), triggerWindowMin: 10, extensionMin: 1 });
    const results = await Promise.all(suppliers.map((_, i) => placeBid(rfq.id, bid(i, 1000 + i))));
    expect(results.every((r) => r.status === 201)).toBe(true);

    const row = await prisma.rfq.findUniqueOrThrow({ where: { id: rfq.id } });
    expect(row.extensionCount).toBe(3);
    expect(row.currentCloseAt.toISOString()).toBe(rfq.forcedCloseAt);
    expect(await prisma.bid.count({ where: { rfqId: rfq.id } })).toBe(20);

    const exts = await prisma.activityLog.findMany({
      where: { rfqId: rfq.id, type: 'TIME_EXTENDED' },
      orderBy: { createdAt: 'asc' },
    });
    expect(exts).toHaveLength(3);
    // Each extension starts where the previous one ended (no two read the same old close).
    for (let i = 1; i < exts.length; i++) {
      expect(exts[i].oldCloseAt!.toISOString()).toBe(exts[i - 1].newCloseAt!.toISOString());
    }
  });
});

describe('Closer job', () => {
  it('closes at the current close time, and force-closes at the forced time', async () => {
    const normal = await createRfq({ referenceId: 'NORMAL', bidCloseAt: iso(30), forcedCloseAt: iso(60) });
    const forced = await createRfq({ referenceId: 'FORCED', bidCloseAt: iso(2), forcedCloseAt: iso(3), extensionMin: 5 });
    await placeBid(forced.id, bid(0, 1000)); // extends to forced close

    expect(await runCloserTick(new Date(Date.now() + 10 * MIN))).toBe(1); // only FORCED is due
    expect(await runCloserTick(new Date(Date.now() + 120 * MIN))).toBe(1); // now NORMAL
    expect(await runCloserTick(new Date(Date.now() + 120 * MIN))).toBe(0); // idempotent

    const rows = await prisma.rfq.findMany({ orderBy: { referenceId: 'asc' } });
    expect(rows.map((r) => [r.referenceId, r.status])).toEqual([
      ['FORCED', 'FORCE_CLOSED'],
      ['NORMAL', 'CLOSED'],
    ]);
    const logs = await prisma.activityLog.findMany({ where: { rfqId: normal.id } });
    expect(logs.map((l) => l.type)).toContain('AUCTION_CLOSED');
  });
});
