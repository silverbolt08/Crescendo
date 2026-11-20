/**
 * Demo data. Bids go through the real bidService (with a back-dated clock) so ranks,
 * extensions and activity logs are produced by the same rules as live bidding.
 */
import 'dotenv/config';
import { runCloserTick } from '../src/jobs/closer.js';
import { prisma } from '../src/lib/prisma.js';
import { placeBid } from '../src/services/bidService.js';
import { createRfq } from '../src/services/rfqService.js';

const MIN = 60_000;
const ago = (m: number) => new Date(Date.now() - m * MIN);
const fromNow = (m: number) => new Date(Date.now() + m * MIN);
const day = (d: number) => new Date(Date.now() + d * 86_400_000).toISOString().slice(0, 10);

async function main() {
  // `--if-empty` (used by the Docker image on boot) never touches an existing dataset.
  if (process.argv.includes('--if-empty') && (await prisma.supplier.count()) > 0) {
    console.log('Database already has data; skipping seed.');
    return;
  }
  await prisma.activityLog.deleteMany();
  await prisma.bid.deleteMany();
  await prisma.rfq.deleteMany();
  await prisma.supplier.deleteMany();

  const names = ['Acme Freight', 'Blue Ocean Carriers', 'Swift Cargo', 'Northstar Logistics'];
  const s = await Promise.all(names.map((name) => prisma.supplier.create({ data: { name } })));
  const [acme, blue, swift, north] = s;

  const quote = (supplierId: string, carrierName: string, freight: number, origin: number, dest: number, transit = 5) => ({
    supplierId,
    carrierName,
    freightCharges: freight,
    originCharges: origin,
    destinationCharges: dest,
    transitTimeDays: transit,
    quoteValidUntil: day(30),
  });

  // 1) Active auction with comfortable time left.
  const active = await createRfq(
    {
      referenceId: 'RFQ-MUM-DXB-001',
      name: 'Mumbai → Dubai, 2×40ft containers',
      pickupDate: day(10),
      bidStartAt: ago(30),
      bidCloseAt: fromNow(60),
      forcedCloseAt: fromNow(90),
      triggerWindowMin: 10,
      extensionMin: 5,
      triggerType: 'BID_RECEIVED',
    },
    ago(31),
  );
  await placeBid(active.id, quote(acme.id, 'Acme Sea Line', 4200, 350, 300, 7), { now: ago(25) });
  await placeBid(active.id, quote(blue.id, 'Blue Ocean Express', 4000, 400, 350, 6), { now: ago(20) });
  await placeBid(active.id, quote(swift.id, 'Swift Maritime', 4100, 300, 300, 8), { now: ago(15) });
  await placeBid(active.id, quote(acme.id, 'Acme Sea Line', 3900, 350, 300, 7), { now: ago(5) });

  // 2) End-game: already inside the trigger window, L1-change trigger.
  const endgame = await createRfq(
    {
      referenceId: 'RFQ-DEL-BLR-002',
      name: 'Delhi → Bengaluru, FTL 32ft',
      pickupDate: day(5),
      bidStartAt: ago(20),
      bidCloseAt: fromNow(4),
      forcedCloseAt: fromNow(12),
      triggerWindowMin: 5,
      extensionMin: 2,
      triggerType: 'L1_CHANGE',
    },
    ago(21),
  );
  await placeBid(endgame.id, quote(north.id, 'Northstar Road', 85000, 2000, 1500, 3), { now: ago(15) });
  await placeBid(endgame.id, quote(swift.id, 'Swift Trucking', 83000, 2500, 1500, 3), { now: ago(10) });

  // 3) Finished auction that was extended up to its forced close (ANY_RANK_CHANGE).
  const closed = await createRfq(
    {
      referenceId: 'RFQ-CHE-SIN-003',
      name: 'Chennai → Singapore, air freight 1.2t',
      pickupDate: day(2),
      bidStartAt: ago(120),
      bidCloseAt: ago(60),
      forcedCloseAt: ago(52),
      triggerWindowMin: 10,
      extensionMin: 5,
      triggerType: 'ANY_RANK_CHANGE',
    },
    ago(121),
  );
  await placeBid(closed.id, quote(acme.id, 'Acme Air', 2400, 150, 120, 2), { now: ago(100) });
  await placeBid(closed.id, quote(blue.id, 'Blue Sky Cargo', 2350, 160, 120, 2), { now: ago(64) }); // rank change in window → 60→55
  await placeBid(closed.id, quote(acme.id, 'Acme Air', 2300, 150, 120, 2), { now: ago(57) }); // → 55→52 (capped)
  await placeBid(closed.id, quote(north.id, 'Northstar Air', 2600, 150, 120, 1), { now: ago(53) }); // at forced cap, no extension

  // 4) Scheduled auction that has not opened yet.
  await createRfq({
    referenceId: 'RFQ-KOL-HAM-004',
    name: 'Kolkata → Hamburg, 1×20ft reefer',
    pickupDate: day(20),
    bidStartAt: fromNow(120),
    bidCloseAt: fromNow(240),
    forcedCloseAt: fromNow(270),
    triggerWindowMin: 15,
    extensionMin: 10,
    triggerType: 'ANY_RANK_CHANGE',
  });

  await runCloserTick();
  console.log(`Seeded ${s.length} suppliers and 4 RFQs.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
