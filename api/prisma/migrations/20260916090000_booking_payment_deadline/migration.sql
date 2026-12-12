ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "payment_deadline_at" TIMESTAMP(3);
