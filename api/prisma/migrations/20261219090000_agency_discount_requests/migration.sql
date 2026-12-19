-- Agency quotation / discount requests from Booking (docs/AGENCY_QUOTATION_DISCOUNT_REQUIREMENTS.md AC-01..07)
-- Additive only: one new table + one new index on booking_events. Mirrored inline in PrismaService.applyPendingMigrations().

-- CreateTable
CREATE TABLE "agency_discount_requests" (
    "id" TEXT NOT NULL,
    "request_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "agency_id" TEXT,
    "agency_ref" TEXT,
    "agency_user_name" TEXT,
    "quotation_no" TEXT,
    "project" TEXT NOT NULL DEFAULT '',
    "room_code" TEXT NOT NULL DEFAULT '',
    "quota" TEXT,
    "standard_price" DECIMAL(14,2),
    "requested_discount" DECIMAL(14,2) NOT NULL,
    "customer_name" TEXT,
    "requested_at" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "approved_discount" DECIMAL(14,2),
    "decision_reason" TEXT,
    "decided_by_id" TEXT,
    "decided_by_name" TEXT,
    "decided_at" TIMESTAMP(3),
    "used_quotation_no" TEXT,
    "decision_event_id" TEXT,
    "delivery_status" TEXT NOT NULL DEFAULT 'none',
    "delivery_attempts" INTEGER NOT NULL DEFAULT 0,
    "delivery_next_at" TIMESTAMP(3),
    "delivery_error" TEXT,
    "delivered_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agency_discount_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agency_discount_requests_request_id_key" ON "agency_discount_requests"("request_id");

-- CreateIndex
CREATE UNIQUE INDEX "agency_discount_requests_decision_event_id_key" ON "agency_discount_requests"("decision_event_id");

-- CreateIndex
CREATE INDEX "agency_discount_requests_status_requested_at_idx" ON "agency_discount_requests"("status", "requested_at");

-- CreateIndex
CREATE INDEX "agency_discount_requests_agency_id_requested_at_idx" ON "agency_discount_requests"("agency_id", "requested_at");

-- CreateIndex
CREATE INDEX "agency_discount_requests_delivery_status_delivery_next_at_idx" ON "agency_discount_requests"("delivery_status", "delivery_next_at");

-- CreateIndex
CREATE INDEX "booking_events_type_occurred_at_idx" ON "booking_events"("type", "occurred_at");

-- AddForeignKey
ALTER TABLE "agency_discount_requests" ADD CONSTRAINT "agency_discount_requests_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
