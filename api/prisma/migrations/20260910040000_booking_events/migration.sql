-- CreateTable
CREATE TABLE "booking_events" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "occurred_at" TIMESTAMP(3) NOT NULL,
    "project" TEXT NOT NULL,
    "room_code" TEXT NOT NULL,
    "from_status" TEXT NOT NULL,
    "to_status" TEXT NOT NULL,
    "quota" TEXT,
    "price" DECIMAL(14,2),
    "agency_ref" TEXT,
    "agency_id" TEXT,
    "sale_name" TEXT,
    "booking_ref" TEXT,
    "payload" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'received',
    "note" TEXT,
    "processed_at" TIMESTAMP(3),
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "booking_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "booking_events_agency_id_idx" ON "booking_events"("agency_id");

-- CreateIndex
CREATE INDEX "booking_events_status_idx" ON "booking_events"("status");

-- CreateIndex
CREATE INDEX "booking_events_occurred_at_idx" ON "booking_events"("occurred_at");

-- AddForeignKey
ALTER TABLE "booking_events" ADD CONSTRAINT "booking_events_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE SET NULL ON UPDATE CASCADE;
