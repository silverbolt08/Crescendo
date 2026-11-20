# High-Level Design: British Auction in an RFQ System

## 1. Goal

A buyer creates an RFQ (Request for Quotation) that runs as a British (reverse) auction:

- Suppliers bid openly and keep undercutting each other.
- Activity close to the end extends the auction.
- A hard **forced close** time can never be crossed.

The system must make the auction's progress visible to everyone in real time: ranks, the current close time, extensions and the reason for each one.

## 2. Architecture

```mermaid
flowchart LR
    subgraph Client["Browser (React SPA - Vite)"]
        L[Auction Listing]
        C[Create RFQ]
        D[Auction Details + Bid Form]
    end

    subgraph API["Node.js API (Express + TypeScript)"]
        R[REST routes<br/>Zod validation]
        RS[rfqService]
        BS[bidService<br/>transactional bid placement]
        E[[auctionEngine<br/>pure domain rules]]
        J[closer job<br/>1s ticker]
        WS[Socket.IO gateway<br/>rooms: auctions, rfq:id]
    end

    DB[(PostgreSQL 16<br/>suppliers, rfqs, bids, activity_logs)]

    L & C & D -- "HTTP /api/*" --> R
    L & D <-- "WebSocket events" --> WS
    R --> RS & BS
    RS --> E
    BS --> E
    J --> E
    RS & BS & J -- "Prisma (SQL, row locks)" --> DB
    BS -- "after commit" --> WS
    J -- "after commit" --> WS
    RS -- "rfq:created" --> WS
```

| Component | Responsibility |
|---|---|
| **React SPA** | Listing, creating an RFQ, and the details page (ranked bids, quote breakdown, config, activity log, live countdown, bid form). TanStack Query caches server state, and socket events patch that cache. |
| **REST routes** | Request parsing and Zod validation, mapping errors to HTTP codes. Contains no business logic. |
| **auctionEngine** | Pure, side-effect-free functions: ranking, trigger window check, trigger evaluation, extension calculation with the forced-close cap, status derivation and bid admissibility. It is fully unit-tested. |
| **bidService** | Places a bid atomically inside one DB transaction, holding a row lock on the RFQ. |
| **rfqService** | Creates RFQs and builds the listing and details views. |
| **closer job** | Every second it moves `SCHEDULED → ACTIVE` and finalises auctions whose close has passed (`CLOSED` / `FORCE_CLOSED`), then logs and broadcasts. It is idempotent. |
| **Socket.IO gateway** | Pushes `rfq:created`, `bid:placed`, `auction:extended` and `auction:closed` to the `auctions` room (listing) and the `rfq:<id>` room (details). |
| **PostgreSQL** | Source of truth. CHECK constraints enforce the time rules even if the app has a bug. |

## 3. Domain rules

| Rule | Implementation |
|---|---|
| Forced close > bid close > bid start | Zod in the API, plus DB `CHECK` constraints |
| Bid total | `freight + origin + destination` charges |
| Ranking | Each supplier's **latest** bid, ascending by total. Ties go to the earlier submission. Labels are `L1, L2, …` |
| Supplier re-bids | Must be **strictly lower** than that supplier's previous total, because suppliers "continuously lower" their price |
| Bid accepted when | `bid_start_at ≤ now < current_close_at` (and therefore `< forced_close_at`) |
| Trigger window | `now ≥ current_close_at − X minutes` |
| Extension | `new_close = min(current_close_at + Y, forced_close_at)`. Nothing happens once `current_close_at = forced_close_at` |
| Never past forced close | Enforced by `min()` in the engine and by `CHECK (current_close_at <= forced_close_at)` |

### Extension triggers (one per RFQ)

| Trigger | Fires when (inside the trigger window) | PDF example |
|---|---|---|
| `BID_RECEIVED` | Any accepted bid | Bid at 5:55 PM with X = 10 → extend |
| `ANY_RANK_CHANGE` | The supplier→rank map differs before and after the bid (including a new supplier entering, which pushes others down) | B underbids A at 5:58 PM → extend |
| `L1_CHANGE` | The L1 supplier is different after the bid | C becomes the lowest at 5:59 PM → extend |

A supplier who lowers their own price but keeps the same rank does **not** trigger `ANY_RANK_CHANGE`.

## 4. Bid placement flow

```mermaid
sequenceDiagram
    autonumber
    participant S as Supplier (SPA)
    participant API as Express /api/rfqs/:id/bids
    participant BS as bidService
    participant E as auctionEngine
    participant DB as PostgreSQL
    participant WS as Socket.IO

    S->>API: POST bid (supplier, carrier, charges, transit, validity)
    API->>API: Zod validate body
    API->>BS: placeBid()
    BS->>DB: BEGIN
    BS->>DB: SELECT * FROM rfqs WHERE id=$1 FOR UPDATE
    Note over BS,DB: concurrent bids on the same RFQ<br/>queue here, one at a time
    BS->>DB: load current bids
    BS->>E: validateBidAllowed(rfq, now, prevTotal, newTotal)
    E-->>BS: ok / AUCTION_NOT_OPEN / BID_NOT_LOWER
    BS->>E: rankingBefore = computeRanking(bids)
    BS->>DB: INSERT bid + activity_log(BID_SUBMITTED)
    BS->>E: rankingAfter = computeRanking(bids + new)
    BS->>E: evaluateExtension(rfq, now, before, after)
    alt in window and trigger fires and close < forced
        E-->>BS: newClose = min(close + Y, forced), reason
        BS->>DB: UPDATE rfqs SET current_close_at, extension_count
        BS->>DB: INSERT activity_log(TIME_EXTENDED, old, new, reason)
    end
    BS->>DB: COMMIT
    BS->>WS: bid:placed (+ auction:extended)
    WS-->>S: all viewers update ranks / countdown
    API-->>S: 201 { bid, rank, extension }
```

## 5. Auction status lifecycle

```mermaid
stateDiagram-v2
    [*] --> SCHEDULED: RFQ created (now < bid_start_at)
    [*] --> ACTIVE: RFQ created (start already passed)
    SCHEDULED --> ACTIVE: now >= bid_start_at
    ACTIVE --> ACTIVE: bid in trigger window extends current_close_at
    ACTIVE --> CLOSED: close time reached, before forced close
    ACTIVE --> FORCE_CLOSED: close time reached, equal to forced close
    CLOSED --> [*]
    FORCE_CLOSED --> [*]
```

The status is **stored** by the closer job (so it can be filtered and the transition logged) and also **derived** on every read from the timestamps. Because of this, the UI is never stale by more than the time it takes to make a request, even between job ticks.

## 6. API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/suppliers` | Supplier list (used by the "act as supplier" switch) |
| `POST` | `/api/rfqs` | Create an RFQ with the auction config (X, Y, trigger type) |
| `GET` | `/api/rfqs` | Listing: name/ID, lowest bid, current close, forced close, status |
| `GET` | `/api/rfqs/:id` | Details: ranked bids with quote breakdown, config, activity log |
| `POST` | `/api/rfqs/:id/bids` | Place a bid |

Errors share one shape: `{ "error": { "code", "message", "details?" } }`.

- `400 VALIDATION_ERROR` for bad input (`details` lists each field path and message).
- `404 NOT_FOUND` for a missing resource.
- `409 AUCTION_NOT_STARTED` or `409 AUCTION_CLOSED` when the bid is outside the bidding window.
- `409 BID_NOT_LOWER` when a re-bid is not lower than the supplier's previous bid.
- `409 DUPLICATE` for a reference ID that is already used.

### Real-time events

| Event | Room(s) | Payload |
|---|---|---|
| `rfq:created` | `auctions` | listing row |
| `bid:placed` | `auctions`, `rfq:<id>` | listing row + new bid |
| `auction:extended` | `auctions`, `rfq:<id>` | old/new close, reason |
| `auction:started` | `auctions`, `rfq:<id>` | listing row |
| `auction:closed` | `auctions`, `rfq:<id>` | final status |

Every socket joins `auctions` on connect. A details page emits `rfq:subscribe` / `rfq:unsubscribe` with the RFQ ID to join or leave `rfq:<id>`. Every payload carries `serverTime`, so clients correct their countdown for clock skew.

## 7. Key design decisions

- **Concurrency:** `SELECT … FOR UPDATE` on the RFQ row serialises bids per auction. Other auctions are not blocked. The ranking, trigger check and extension are computed against a consistent snapshot, so two simultaneous bids can't both read the old close time and lose an extension.
- **Time:** all timestamps are `timestamptz` in UTC, and the server clock is authoritative (the client never decides whether a bid is on time). The UI renders local time.
- **Pure engine:** every rule from the spec lives in `auctionEngine.ts` with no I/O, so it can be tested exhaustively, including boundary times and the forced cap.
- **Audit trail:** `activity_logs` is append-only and records old and new close times plus a human-readable reason for every extension.

## 8. Assumptions and out of scope

- There is no authentication. The UI has an "act as supplier" selector, and the buyer and suppliers share the app.
- A single currency is used.
- The extension is added to the **current** close time (6:00 → 6:05 per the spec), not to the bid time.
- The trigger window is measured against the current (possibly extended) close.
- Out of scope: notifications, award/selection workflow, multi-lane RFQs, and editing or cancelling RFQs.

## 9. Scaling notes

- **Multiple API instances:** use the Socket.IO Redis adapter. Run the closer job under a Postgres advisory lock (or move it to a single worker) so only one instance finalises auctions.
- **High-volume auctions:** the per-RFQ row lock is the serialisation point, which is fine since bids per auction are low-frequency. The `(rfq_id, …)` indexes keep ranking reads cheap.
- **Closer at scale:** replace polling with a delayed-job queue (e.g. BullMQ) that schedules a close at `current_close_at` and reschedules it on each extension.
