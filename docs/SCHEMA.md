# Database Schema Design

PostgreSQL 16, managed with Prisma migrations ([`backend/prisma/schema.prisma`](../backend/prisma/schema.prisma)).

## ER diagram

```mermaid
erDiagram
    SUPPLIERS ||--o{ BIDS : places
    RFQS ||--o{ BIDS : receives
    RFQS ||--o{ ACTIVITY_LOGS : records
    SUPPLIERS |o--o{ ACTIVITY_LOGS : "acted in"
    BIDS |o--o| ACTIVITY_LOGS : "logged as"

    SUPPLIERS {
        uuid id PK
        text name UK
        timestamptz created_at
    }
    RFQS {
        uuid id PK
        text reference_id UK
        text name
        date pickup_date
        timestamptz bid_start_at
        timestamptz bid_close_at "original close"
        timestamptz current_close_at "after extensions"
        timestamptz forced_close_at
        int trigger_window_min "X"
        int extension_min "Y"
        trigger_type trigger_type
        auction_status status
        int extension_count
        timestamptz closed_at
        timestamptz created_at
        timestamptz updated_at
    }
    BIDS {
        uuid id PK
        uuid rfq_id FK
        uuid supplier_id FK
        text carrier_name
        numeric freight_charges
        numeric origin_charges
        numeric destination_charges
        numeric total_amount
        int transit_time_days
        date quote_valid_until
        timestamptz created_at
    }
    ACTIVITY_LOGS {
        uuid id PK
        uuid rfq_id FK
        activity_type type
        uuid supplier_id FK "nullable"
        uuid bid_id FK "nullable"
        timestamptz old_close_at "nullable"
        timestamptz new_close_at "nullable"
        text reason
        jsonb metadata
        timestamptz created_at
    }
```

## Enums

| Enum | Values |
|---|---|
| `trigger_type` | `BID_RECEIVED`, `ANY_RANK_CHANGE`, `L1_CHANGE` |
| `auction_status` | `SCHEDULED`, `ACTIVE`, `CLOSED`, `FORCE_CLOSED` |
| `activity_type` | `BID_SUBMITTED`, `TIME_EXTENDED`, `AUCTION_STARTED`, `AUCTION_CLOSED`, `AUCTION_FORCE_CLOSED` |

## Tables

### `suppliers`
| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK, `gen_random_uuid()` |
| `name` | `text` | no | unique |
| `created_at` | `timestamptz` | no | default `now()` |

### `rfqs`
| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK |
| `reference_id` | `text` | no | **unique**, human-facing RFQ ID (e.g. `RFQ-2026-001`) |
| `name` | `text` | no | |
| `pickup_date` | `date` | no | pickup / service date |
| `bid_start_at` | `timestamptz` | no | |
| `bid_close_at` | `timestamptz` | no | close time **as originally configured**, never mutated |
| `current_close_at` | `timestamptz` | no | live close time, starts equal to `bid_close_at` and moves on extensions |
| `forced_close_at` | `timestamptz` | no | hard stop |
| `trigger_window_min` | `int` | no | X |
| `extension_min` | `int` | no | Y |
| `trigger_type` | `trigger_type` | no | |
| `status` | `auction_status` | no | default `SCHEDULED` |
| `extension_count` | `int` | no | default 0 |
| `closed_at` | `timestamptz` | yes | set when finalised |
| `created_at`, `updated_at` | `timestamptz` | no | |

**CHECK constraints**
- `rfqs_start_before_close`: `bid_start_at < bid_close_at`
- `rfqs_close_before_forced`: `bid_close_at < forced_close_at` (validation rule 1)
- `rfqs_current_within_bounds`: `current_close_at >= bid_close_at AND current_close_at <= forced_close_at` (validation rule 2: never past the forced close)
- `rfqs_x_positive`: `trigger_window_min > 0`, and `rfqs_y_positive`: `extension_min > 0`

**Indexes:** `(status, current_close_at)` for the closer job's "active and due" scan.

### `bids`
| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK |
| `rfq_id` | `uuid` | no | FK → `rfqs.id`, cascade on delete |
| `supplier_id` | `uuid` | no | FK → `suppliers.id` |
| `carrier_name` | `text` | no | |
| `freight_charges` | `numeric(12,2)` | no | `>= 0` |
| `origin_charges` | `numeric(12,2)` | no | `>= 0` |
| `destination_charges` | `numeric(12,2)` | no | `>= 0` |
| `total_amount` | `numeric(12,2)` | no | sum of the three, `> 0`; stored so ranking and sorting are index-friendly |
| `transit_time_days` | `int` | no | `> 0` |
| `quote_valid_until` | `date` | no | validity of the quote |
| `created_at` | `timestamptz` | no | bid submission time (server clock) |

**Indexes**
- `(rfq_id, supplier_id, created_at DESC)`: fetches each supplier's latest bid (the ranking input) and their previous total for the "must be lower" check.
- `(rfq_id, total_amount)`: lowest bid for the listing page.

A history of all bids is kept (no updates in place). This gives the activity log and audit trail for free.

### `activity_logs`
| Column | Type | Null | Notes |
|---|---|---|---|
| `id` | `uuid` | no | PK |
| `rfq_id` | `uuid` | no | FK → `rfqs.id`, cascade |
| `type` | `activity_type` | no | |
| `supplier_id` | `uuid` | yes | FK → `suppliers.id`, for bid events |
| `bid_id` | `uuid` | yes | FK → `bids.id`, for bid events and the bid that triggered an extension |
| `old_close_at` | `timestamptz` | yes | for `TIME_EXTENDED` |
| `new_close_at` | `timestamptz` | yes | for `TIME_EXTENDED` |
| `reason` | `text` | no | human-readable, e.g. *"L1 changed from Acme to Blue Dart within last 10 min; extended by 5 min"* |
| `metadata` | `jsonb` | yes | structured details (trigger type, ranks before/after, `capped_at_forced`) |
| `created_at` | `timestamptz` | no | |

**Index:** `(rfq_id, created_at)` for the details page timeline.

## Design rationale

- **`bid_close_at` and `current_close_at` are separate columns.** The original schedule stays auditable, and "extended by N minutes in total" is simply `current_close_at − bid_close_at`.
- **The rules live in the DB as well as the app.** CHECK constraints make it impossible to persist an RFQ whose forced close is not after its close, or an extension past the forced close.
- **`NUMERIC(12,2)` for money** avoids floating-point rounding in comparisons such as "is the new bid lower?".
- **Append-only bids and logs** keep a complete, replayable history of the auction, which matters for fairness disputes.
- **UUID keys** are safe to expose in URLs. `reference_id` is the human identifier.
- **Status is stored and derived.** The stored status supports filtering and transition logging, and it is reconciled by the closer job. Reads also derive it from timestamps, so it is never stale.
