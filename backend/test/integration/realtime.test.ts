import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Server } from 'socket.io';
import { io as connect, type Socket } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { runCloserTick } from '../../src/jobs/closer.js';
import { prisma } from '../../src/lib/prisma.js';
import { attachIo } from '../../src/realtime/broadcast.js';
import { initSocket } from '../../src/realtime/socket.js';
import { placeBid } from '../../src/services/bidService.js';
import { createRfq } from '../../src/services/rfqService.js';

let http: HttpServer;
let io: Server;
let url: string;
const clients: Socket[] = [];

const nextEvent = <T = any>(s: Socket, event: string) =>
  new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), 5000);
    s.once(event, (p: T) => {
      clearTimeout(t);
      resolve(p);
    });
  });

async function client() {
  const s = connect(url, { transports: ['websocket'], forceNew: true });
  clients.push(s);
  await nextEvent(s, 'connect');
  return s;
}

beforeAll(async () => {
  await prisma.activityLog.deleteMany();
  await prisma.bid.deleteMany();
  await prisma.rfq.deleteMany();
  await prisma.supplier.deleteMany();
  http = createServer(createApp());
  io = initSocket(http, '*');
  await new Promise<void>((r) => http.listen(0, r));
  url = `http://localhost:${(http.address() as AddressInfo).port}`;
});

afterAll(async () => {
  clients.forEach((c) => c.close());
  attachIo(null);
  io.close();
  await prisma.$disconnect();
});

describe('Socket.IO events', () => {
  it('pushes created / bid / extended / closed events to listing and detail viewers', async () => {
    const lister = await client();
    const viewer = await client();
    const supplier = await prisma.supplier.create({ data: { name: 'Realtime Co' } });

    const created = nextEvent(lister, 'rfq:created');
    const rfq = await createRfq({
      name: 'Live lane',
      pickupDate: '2030-01-01',
      bidStartAt: new Date(Date.now() - 60_000),
      bidCloseAt: new Date(Date.now() + 60_000),
      forcedCloseAt: new Date(Date.now() + 120_000),
      triggerWindowMin: 5,
      extensionMin: 10,
      triggerType: 'BID_RECEIVED',
    });
    expect((await created).rfq.id).toBe(rfq.id);

    viewer.emit('rfq:subscribe', rfq.id);
    await new Promise((r) => setTimeout(r, 100)); // let the join land

    const placed = nextEvent(viewer, 'bid:placed');
    const extended = nextEvent(viewer, 'auction:extended');
    const listPlaced = nextEvent(lister, 'bid:placed');
    await placeBid(rfq.id, {
      supplierId: supplier.id,
      carrierName: 'RT',
      freightCharges: 100,
      originCharges: 10,
      destinationCharges: 5,
      transitTimeDays: 2,
      quoteValidUntil: '2030-01-01',
    });
    const p = await placed;
    expect(p).toMatchObject({ rfqId: rfq.id, rank: 'L1', rfq: { lowestBid: { amount: 115 } } });
    expect(typeof p.serverTime).toBe('string');
    const e = await extended;
    expect(e.newCloseAt).toBe(rfq.forcedCloseAt); // capped at forced
    expect(e.reason).toContain('capped at forced close');
    expect((await listPlaced).rfq.id).toBe(rfq.id);

    const closed = nextEvent(viewer, 'auction:closed');
    await runCloserTick(new Date(Date.now() + 10 * 60_000));
    expect((await closed).status).toBe('FORCE_CLOSED');
  });
});
