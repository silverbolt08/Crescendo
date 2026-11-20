# British Auction RFQ System

An RFQ (Request for Quotation) platform with **British-auction bidding**:

- Suppliers bid openly and keep undercutting each other.
- Late activity automatically extends the auction.
- A hard **forced close** time can never be crossed.

| Deliverable | Where |
|---|---|
| HLD + architecture diagram | [`docs/HLD.md`](docs/HLD.md) |
| Database schema design | [`docs/SCHEMA.md`](docs/SCHEMA.md) · [`backend/prisma/schema.prisma`](backend/prisma/schema.prisma) |
| Backend code | [`backend/`](backend): Node.js, TypeScript, Express 5, Prisma, PostgreSQL, Socket.IO |
| Frontend code | [`frontend/`](frontend): React 19, Vite, TanStack Query, Tailwind CSS |

## Run it

### Option A: everything in Docker (one command)

```bash
docker compose up --build
```

- Open **http://localhost:8080**.
- The API is on http://localhost:4000.
- Postgres is on host port **5433**.
- Demo data is seeded on first boot.

### Option B: local dev (hot reload)

Requires Node 20+ and Docker.

```bash
docker compose up -d db          # Postgres only (host port 5433)

cd backend
cp .env.example .env
npm install
npx prisma migrate deploy
npm run db:seed                  # demo suppliers + 4 RFQs (wipes existing data)
npm run dev                      # API + WebSocket on :4000

cd ../frontend
npm install
npm run dev                      # http://localhost:5173 (proxies /api and /socket.io)
```

### Tests

```bash
cd backend
npm test            # 56 tests: engine unit tests + API/realtime integration tests
npm run test:unit   # pure engine tests only (no DB needed)
```

- Integration tests use a separate `rfq_test` database on the same Postgres container. It is created and migrated automatically, and the tests refuse to run against any database whose name doesn't end in `_test`.
- They include a concurrency test: 20 simultaneous bids near the close produce exactly the expected number of chained extensions and never pass the forced close.

## Demo walkthrough (about 5 minutes)

1. Open the app. The seeded data shows every state:
   - **Scheduled** (Kolkata → Hamburg).
   - **Active** (Mumbai → Dubai).
   - **Active and already inside its trigger window** (Delhi → Bengaluru, L1-change trigger).
   - **Force Closed** after two extensions (Chennai → Singapore).
2. Open **Delhi → Bengaluru**. Choose *Bidding as: Acme Freight* and bid a total below the current L1, e.g. freight 82000, origin 2500, destination 1500.
   - Because the L1 supplier changed inside the last X minutes, the close time extends by Y minutes.
   - An amber banner, the activity log entry and the countdown all update.
3. Open the same RFQ (or the listing) in a **second tab**. Bids, extensions and closes appear there instantly over WebSockets.
4. Go to **New RFQ** and click **⚡ Quick demo timings**. This sets the close to +3 min, forced close to +8 min, X = 2 and Y = 1.
   - Bid from two suppliers alternately inside the last 2 minutes.
   - Each rank change extends the close by 1 minute until it reaches the forced close.
   - Further bids are still accepted but no longer extend, and the auction ends as **Force Closed**.
5. Try the guard rails:
   - A supplier bidding the same or a higher price than their current bid gets `BID_NOT_LOWER`.
   - A forced close at or before the bid close is rejected by the form, the API and a DB CHECK constraint.

## How the rules are implemented

All auction rules live in one pure module, [`backend/src/domain/auctionEngine.ts`](backend/src/domain/auctionEngine.ts), with exhaustive unit tests.

| Rule | Behaviour |
|---|---|
| Ranking | Each supplier's latest bid, ascending by total (freight + origin + destination). Ties go to the earlier submission. Labels are L1, L2, … |
| Re-bids | A supplier may only **lower** their own price |
| Trigger window | `now ≥ currentClose − X` |
| `BID_RECEIVED` | Any bid in the window extends |
| `ANY_RANK_CHANGE` | Extends if any supplier's rank changes, including a new supplier entering |
| `L1_CHANGE` | Extends only if the lowest bidder changes |
| Extension | `newClose = min(currentClose + Y, forcedClose)` |
| Status | `SCHEDULED → ACTIVE → CLOSED`, or `FORCE_CLOSED` when the close reached the forced time |

Bid placement takes a `SELECT … FOR UPDATE` row lock on the RFQ inside a transaction, so concurrent bids are serialised and no extension is ever lost. A 1-second closer job finalises auctions and writes the closing log entry. Reads also derive the status from timestamps, so the UI flips at 00:00 exactly. See [`docs/HLD.md`](docs/HLD.md) for diagrams and design decisions.

## Assumptions

- There is no authentication. The details page has a **"Bidding as"** supplier selector, which stands in for supplier login.
- A single currency (INR) is used.
- The extension is added to the **current** close time (6:00 → 6:05), matching the spec example.
- The very first bid inside the window counts as an L1 change and a rank change.
- A bid inside the window when the close already equals the forced close is accepted, and the log notes that no extension was possible.

## Project layout

```
backend/
  prisma/schema.prisma, migrations/, seed.ts
  src/domain/auctionEngine.ts   pure rules
  src/domain/schemas.ts         Zod request validation
  src/services/bidService.ts    transactional bid placement
  src/services/rfqService.ts    create / listing / details views
  src/jobs/closer.ts            start / close / force-close reconciler
  src/realtime/                 Socket.IO rooms + broadcast
  src/routes/                   REST endpoints
  test/unit, test/integration
frontend/
  src/pages/                    AuctionList, CreateRfq, AuctionDetails
  src/components/               BidForm, BidsTable, ActivityLog, Countdown, ui
  src/lib/                      api client, socket hooks, server-clock sync
docs/                           HLD.md, SCHEMA.md
```
