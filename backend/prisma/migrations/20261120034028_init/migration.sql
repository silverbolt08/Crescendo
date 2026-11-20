-- CreateEnum
CREATE TYPE "trigger_type" AS ENUM ('BID_RECEIVED', 'ANY_RANK_CHANGE', 'L1_CHANGE');

-- CreateEnum
CREATE TYPE "auction_status" AS ENUM ('SCHEDULED', 'ACTIVE', 'CLOSED', 'FORCE_CLOSED');

-- CreateEnum
CREATE TYPE "activity_type" AS ENUM ('BID_SUBMITTED', 'TIME_EXTENDED', 'AUCTION_STARTED', 'AUCTION_CLOSED', 'AUCTION_FORCE_CLOSED');

-- CreateTable
CREATE TABLE "suppliers" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "suppliers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rfqs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "reference_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "pickup_date" DATE NOT NULL,
    "bid_start_at" TIMESTAMPTZ(3) NOT NULL,
    "bid_close_at" TIMESTAMPTZ(3) NOT NULL,
    "current_close_at" TIMESTAMPTZ(3) NOT NULL,
    "forced_close_at" TIMESTAMPTZ(3) NOT NULL,
    "trigger_window_min" INTEGER NOT NULL,
    "extension_min" INTEGER NOT NULL,
    "trigger_type" "trigger_type" NOT NULL,
    "status" "auction_status" NOT NULL DEFAULT 'SCHEDULED',
    "extension_count" INTEGER NOT NULL DEFAULT 0,
    "closed_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "rfqs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bids" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "rfq_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "carrier_name" TEXT NOT NULL,
    "freight_charges" DECIMAL(12,2) NOT NULL,
    "origin_charges" DECIMAL(12,2) NOT NULL,
    "destination_charges" DECIMAL(12,2) NOT NULL,
    "total_amount" DECIMAL(12,2) NOT NULL,
    "transit_time_days" INTEGER NOT NULL,
    "quote_valid_until" DATE NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bids_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_logs" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "rfq_id" UUID NOT NULL,
    "type" "activity_type" NOT NULL,
    "supplier_id" UUID,
    "bid_id" UUID,
    "old_close_at" TIMESTAMPTZ(3),
    "new_close_at" TIMESTAMPTZ(3),
    "reason" TEXT NOT NULL,
    "metadata" JSONB,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "suppliers_name_key" ON "suppliers"("name");

-- CreateIndex
CREATE UNIQUE INDEX "rfqs_reference_id_key" ON "rfqs"("reference_id");

-- CreateIndex
CREATE INDEX "rfqs_status_current_close_at_idx" ON "rfqs"("status", "current_close_at");

-- CreateIndex
CREATE INDEX "bids_rfq_id_supplier_id_created_at_idx" ON "bids"("rfq_id", "supplier_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "bids_rfq_id_total_amount_idx" ON "bids"("rfq_id", "total_amount");

-- CreateIndex
CREATE INDEX "activity_logs_rfq_id_created_at_idx" ON "activity_logs"("rfq_id", "created_at");

-- AddForeignKey
ALTER TABLE "bids" ADD CONSTRAINT "bids_rfq_id_fkey" FOREIGN KEY ("rfq_id") REFERENCES "rfqs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bids" ADD CONSTRAINT "bids_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_rfq_id_fkey" FOREIGN KEY ("rfq_id") REFERENCES "rfqs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "activity_logs" ADD CONSTRAINT "activity_logs_bid_id_fkey" FOREIGN KEY ("bid_id") REFERENCES "bids"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Business-rule constraints (see docs/SCHEMA.md)
ALTER TABLE "rfqs"
  ADD CONSTRAINT "rfqs_start_before_close"    CHECK ("bid_start_at" < "bid_close_at"),
  ADD CONSTRAINT "rfqs_close_before_forced"   CHECK ("bid_close_at" < "forced_close_at"),
  ADD CONSTRAINT "rfqs_current_within_bounds" CHECK ("current_close_at" >= "bid_close_at" AND "current_close_at" <= "forced_close_at"),
  ADD CONSTRAINT "rfqs_x_positive"            CHECK ("trigger_window_min" > 0),
  ADD CONSTRAINT "rfqs_y_positive"            CHECK ("extension_min" > 0),
  ADD CONSTRAINT "rfqs_extension_count_nonneg" CHECK ("extension_count" >= 0);

ALTER TABLE "bids"
  ADD CONSTRAINT "bids_charges_nonneg" CHECK ("freight_charges" >= 0 AND "origin_charges" >= 0 AND "destination_charges" >= 0),
  ADD CONSTRAINT "bids_total_positive" CHECK ("total_amount" > 0),
  ADD CONSTRAINT "bids_total_matches"  CHECK ("total_amount" = "freight_charges" + "origin_charges" + "destination_charges"),
  ADD CONSTRAINT "bids_transit_positive" CHECK ("transit_time_days" > 0);
