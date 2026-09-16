-- CreateEnum
CREATE TYPE "AgencyPromotionStatus" AS ENUM ('draft', 'pending_approval', 'upcoming', 'active', 'expired', 'cancelled');

-- CreateTable
CREATE TABLE "agency_promotions" (
    "id" TEXT NOT NULL,
    "promotion_number" TEXT NOT NULL,
    "agency_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "subtitle" TEXT,
    "promotion_type" TEXT NOT NULL,
    "custom_type" TEXT,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" "AgencyPromotionStatus" NOT NULL DEFAULT 'draft',
    "terms_mode" TEXT NOT NULL DEFAULT 'standard',
    "terms" TEXT,
    "internal_note" TEXT,
    "care_note" TEXT,
    "approval_note" TEXT,
    "contact_person" TEXT,
    "contact_phone" TEXT,
    "contact_email" TEXT,
    "agency_signer_name" TEXT,
    "offered_by_name" TEXT,
    "agency_signature_url" TEXT,
    "company_signature_url" TEXT,
    "template_id" TEXT,
    "created_by_id" TEXT NOT NULL,
    "updated_by_id" TEXT,
    "approved_by_id" TEXT,
    "approved_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agency_promotions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agency_promotion_offers" (
    "id" TEXT NOT NULL,
    "promotion_id" TEXT NOT NULL,
    "offer_type" TEXT NOT NULL,
    "offer_value" DECIMAL(14,2),
    "offer_unit" TEXT,
    "currency" TEXT DEFAULT 'THB',
    "description" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "agency_promotion_offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agency_promotion_projects" (
    "id" TEXT NOT NULL,
    "promotion_id" TEXT NOT NULL,
    "project_id" TEXT,
    "project_name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "agency_promotion_projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_templates" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "subtitle" TEXT,
    "promotion_type" TEXT NOT NULL,
    "offers" JSONB NOT NULL DEFAULT '[]',
    "project_ids" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "terms" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promotion_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promotion_terms_templates" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promotion_terms_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agency_promotion_audit_logs" (
    "id" TEXT NOT NULL,
    "promotion_id" TEXT NOT NULL,
    "user_id" TEXT,
    "user_name" TEXT,
    "action" TEXT NOT NULL,
    "field_name" TEXT,
    "old_value" TEXT,
    "new_value" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agency_promotion_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agency_promotion_sequences" (
    "id" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "last_seq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "agency_promotion_sequences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agency_promotions_promotion_number_key" ON "agency_promotions"("promotion_number");

-- CreateIndex
CREATE INDEX "agency_promotions_agency_id_idx" ON "agency_promotions"("agency_id");

-- CreateIndex
CREATE INDEX "agency_promotions_status_start_date_end_date_idx" ON "agency_promotions"("status", "start_date", "end_date");

-- CreateIndex
CREATE INDEX "agency_promotions_created_by_id_idx" ON "agency_promotions"("created_by_id");

-- CreateIndex
CREATE INDEX "agency_promotions_end_date_idx" ON "agency_promotions"("end_date");

-- CreateIndex
CREATE INDEX "agency_promotion_offers_promotion_id_idx" ON "agency_promotion_offers"("promotion_id");

-- CreateIndex
CREATE INDEX "agency_promotion_projects_promotion_id_idx" ON "agency_promotion_projects"("promotion_id");

-- CreateIndex
CREATE INDEX "agency_promotion_projects_project_id_idx" ON "agency_promotion_projects"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "agency_promotion_projects_promotion_id_project_name_key" ON "agency_promotion_projects"("promotion_id", "project_name");

-- CreateIndex
CREATE INDEX "agency_promotion_audit_logs_promotion_id_created_at_idx" ON "agency_promotion_audit_logs"("promotion_id", "created_at");

-- AddForeignKey
ALTER TABLE "agency_promotions" ADD CONSTRAINT "agency_promotions_agency_id_fkey" FOREIGN KEY ("agency_id") REFERENCES "agencies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_promotions" ADD CONSTRAINT "agency_promotions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_promotions" ADD CONSTRAINT "agency_promotions_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_promotion_offers" ADD CONSTRAINT "agency_promotion_offers_promotion_id_fkey" FOREIGN KEY ("promotion_id") REFERENCES "agency_promotions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_promotion_projects" ADD CONSTRAINT "agency_promotion_projects_promotion_id_fkey" FOREIGN KEY ("promotion_id") REFERENCES "agency_promotions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agency_promotion_audit_logs" ADD CONSTRAINT "agency_promotion_audit_logs_promotion_id_fkey" FOREIGN KEY ("promotion_id") REFERENCES "agency_promotions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

