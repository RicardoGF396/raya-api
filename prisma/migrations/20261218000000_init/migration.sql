-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "week_status" AS ENUM ('open', 'closed');

-- CreateEnum
CREATE TYPE "attendance_source" AS ENUM ('signature', 'manual', 'paper');

-- CreateEnum
CREATE TYPE "access_link_role" AS ENUM ('foreman', 'supervisor');

-- CreateEnum
CREATE TYPE "punch_type" AS ENUM ('in', 'out');

-- CreateEnum
CREATE TYPE "pay_item_type" AS ENUM ('transport_allowance', 'bonus', 'back_pay', 'shortage', 'extra');

-- CreateEnum
CREATE TYPE "expense_category" AS ENUM ('material', 'tool', 'water_truck', 'cleaning', 'fuel', 'freight', 'repair', 'other');

-- CreateEnum
CREATE TYPE "payment_method" AS ENUM ('cash_reimbursement', 'fuel_voucher', 'company_paid');

-- CreateEnum
CREATE TYPE "expense_status" AS ENUM ('pending', 'reviewed');

-- CreateEnum
CREATE TYPE "agreement_status" AS ENUM ('pending', 'approved', 'rejected');

-- CreateEnum
CREATE TYPE "audit_action" AS ENUM ('create', 'update', 'delete');

-- CreateTable
CREATE TABLE "supervisors" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supervisors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sites" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "supervisor_id" UUID,
    "signature_capture" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workers" (
    "id" UUID NOT NULL,
    "full_name" TEXT NOT NULL,
    "alias" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "contract_received" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "workers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_lines" (
    "id" UUID NOT NULL,
    "worker_id" UUID NOT NULL,
    "position" TEXT NOT NULL,
    "home_site_id" UUID,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pay_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "weekly_wages" (
    "id" UUID NOT NULL,
    "pay_line_id" UUID NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "effective_week_id" UUID NOT NULL,
    "authorized_by" TEXT NOT NULL,
    "authorized_at" TIMESTAMP(3) NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "weekly_wages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "weeks" (
    "id" UUID NOT NULL,
    "starts_on" DATE NOT NULL,
    "cutoff_at" TIMESTAMP(3) NOT NULL,
    "status" "week_status" NOT NULL DEFAULT 'open',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "weeks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance" (
    "id" UUID NOT NULL,
    "week_id" UUID NOT NULL,
    "pay_line_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "site_id" UUID NOT NULL,
    "value" DECIMAL(2,1) NOT NULL,
    "overtime_hours" DECIMAL(4,2),
    "overtime_cents" INTEGER NOT NULL DEFAULT 0,
    "source" "attendance_source" NOT NULL DEFAULT 'manual',
    "is_late" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_links" (
    "id" UUID NOT NULL,
    "holder_name" TEXT NOT NULL,
    "role" "access_link_role" NOT NULL,
    "token_hash" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "access_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "access_link_sites" (
    "access_link_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,

    CONSTRAINT "access_link_sites_pkey" PRIMARY KEY ("access_link_id","site_id")
);

-- CreateTable
CREATE TABLE "punches" (
    "id" UUID NOT NULL,
    "pay_line_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "type" "punch_type" NOT NULL,
    "server_time" TIMESTAMP(3) NOT NULL,
    "signature_path" TEXT NOT NULL,
    "access_link_id" UUID,
    "device" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "punches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transfers" (
    "id" UUID NOT NULL,
    "pay_line_id" UUID NOT NULL,
    "from_site_id" UUID,
    "to_site_id" UUID NOT NULL,
    "effective_date" DATE NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_items" (
    "id" UUID NOT NULL,
    "week_id" UUID NOT NULL,
    "pay_line_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "type" "pay_item_type" NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pay_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "week_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "reference_number" TEXT NOT NULL,
    "category" "expense_category" NOT NULL,
    "description" TEXT,
    "amount_cents" INTEGER NOT NULL,
    "paid_by" TEXT NOT NULL,
    "payment_method" "payment_method" NOT NULL,
    "status" "expense_status" NOT NULL DEFAULT 'pending',
    "is_late" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agreements" (
    "id" UUID NOT NULL,
    "week_id" UUID NOT NULL,
    "supervisor_id" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "beneficiary" TEXT,
    "status" "agreement_status" NOT NULL DEFAULT 'pending',
    "decided_by" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "agreements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "adjustments" (
    "id" UUID NOT NULL,
    "pay_line_id" UUID NOT NULL,
    "site_id" UUID,
    "source_week_id" UUID NOT NULL,
    "target_week_id" UUID NOT NULL,
    "days" DECIMAL(3,1),
    "amount_cents" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "week_closures" (
    "id" UUID NOT NULL,
    "week_id" UUID NOT NULL,
    "closed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_by" TEXT,
    "snapshot" JSONB NOT NULL,

    CONSTRAINT "week_closures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_log" (
    "id" UUID NOT NULL,
    "table_name" TEXT NOT NULL,
    "record_id" TEXT NOT NULL,
    "action" "audit_action" NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "reason" TEXT,
    "user_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "supervisors_name_key" ON "supervisors"("name");

-- CreateIndex
CREATE INDEX "supervisors_active_idx" ON "supervisors"("active");

-- CreateIndex
CREATE INDEX "sites_supervisor_id_idx" ON "sites"("supervisor_id");

-- CreateIndex
CREATE INDEX "sites_active_idx" ON "sites"("active");

-- CreateIndex
CREATE UNIQUE INDEX "sites_name_key" ON "sites"("name");

-- CreateIndex
CREATE INDEX "workers_active_idx" ON "workers"("active");

-- CreateIndex
CREATE INDEX "pay_lines_home_site_id_idx" ON "pay_lines"("home_site_id");

-- CreateIndex
CREATE INDEX "pay_lines_active_idx" ON "pay_lines"("active");

-- CreateIndex
CREATE UNIQUE INDEX "pay_lines_worker_id_position_key" ON "pay_lines"("worker_id", "position");

-- CreateIndex
CREATE INDEX "weekly_wages_pay_line_id_idx" ON "weekly_wages"("pay_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "weekly_wages_pay_line_id_effective_week_id_key" ON "weekly_wages"("pay_line_id", "effective_week_id");

-- CreateIndex
CREATE UNIQUE INDEX "weeks_starts_on_key" ON "weeks"("starts_on");

-- CreateIndex
CREATE INDEX "weeks_status_idx" ON "weeks"("status");

-- CreateIndex
CREATE INDEX "attendance_week_id_site_id_idx" ON "attendance"("week_id", "site_id");

-- CreateIndex
CREATE INDEX "attendance_date_idx" ON "attendance"("date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_pay_line_id_date_site_id_key" ON "attendance"("pay_line_id", "date", "site_id");

-- CreateIndex
CREATE UNIQUE INDEX "access_links_token_hash_key" ON "access_links"("token_hash");

-- CreateIndex
CREATE INDEX "access_links_active_idx" ON "access_links"("active");

-- CreateIndex
CREATE INDEX "access_link_sites_site_id_idx" ON "access_link_sites"("site_id");

-- CreateIndex
CREATE INDEX "punches_site_id_date_idx" ON "punches"("site_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "punches_pay_line_id_date_site_id_type_key" ON "punches"("pay_line_id", "date", "site_id", "type");

-- CreateIndex
CREATE INDEX "transfers_pay_line_id_effective_date_idx" ON "transfers"("pay_line_id", "effective_date");

-- CreateIndex
CREATE INDEX "pay_items_week_id_site_id_idx" ON "pay_items"("week_id", "site_id");

-- CreateIndex
CREATE INDEX "pay_items_pay_line_id_idx" ON "pay_items"("pay_line_id");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_reference_number_key" ON "expenses"("reference_number");

-- CreateIndex
CREATE INDEX "expenses_week_id_site_id_idx" ON "expenses"("week_id", "site_id");

-- CreateIndex
CREATE INDEX "expenses_status_idx" ON "expenses"("status");

-- CreateIndex
CREATE INDEX "agreements_week_id_supervisor_id_idx" ON "agreements"("week_id", "supervisor_id");

-- CreateIndex
CREATE INDEX "agreements_status_idx" ON "agreements"("status");

-- CreateIndex
CREATE INDEX "adjustments_target_week_id_idx" ON "adjustments"("target_week_id");

-- CreateIndex
CREATE UNIQUE INDEX "week_closures_week_id_key" ON "week_closures"("week_id");

-- CreateIndex
CREATE INDEX "audit_log_table_name_record_id_idx" ON "audit_log"("table_name", "record_id");

-- CreateIndex
CREATE INDEX "audit_log_created_at_idx" ON "audit_log"("created_at");

-- AddForeignKey
ALTER TABLE "sites" ADD CONSTRAINT "sites_supervisor_id_fkey" FOREIGN KEY ("supervisor_id") REFERENCES "supervisors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_lines" ADD CONSTRAINT "pay_lines_worker_id_fkey" FOREIGN KEY ("worker_id") REFERENCES "workers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_lines" ADD CONSTRAINT "pay_lines_home_site_id_fkey" FOREIGN KEY ("home_site_id") REFERENCES "sites"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weekly_wages" ADD CONSTRAINT "weekly_wages_pay_line_id_fkey" FOREIGN KEY ("pay_line_id") REFERENCES "pay_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "weekly_wages" ADD CONSTRAINT "weekly_wages_effective_week_id_fkey" FOREIGN KEY ("effective_week_id") REFERENCES "weeks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_week_id_fkey" FOREIGN KEY ("week_id") REFERENCES "weeks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_pay_line_id_fkey" FOREIGN KEY ("pay_line_id") REFERENCES "pay_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance" ADD CONSTRAINT "attendance_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_link_sites" ADD CONSTRAINT "access_link_sites_access_link_id_fkey" FOREIGN KEY ("access_link_id") REFERENCES "access_links"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "access_link_sites" ADD CONSTRAINT "access_link_sites_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "punches" ADD CONSTRAINT "punches_pay_line_id_fkey" FOREIGN KEY ("pay_line_id") REFERENCES "pay_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "punches" ADD CONSTRAINT "punches_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "punches" ADD CONSTRAINT "punches_access_link_id_fkey" FOREIGN KEY ("access_link_id") REFERENCES "access_links"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_pay_line_id_fkey" FOREIGN KEY ("pay_line_id") REFERENCES "pay_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_from_site_id_fkey" FOREIGN KEY ("from_site_id") REFERENCES "sites"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transfers" ADD CONSTRAINT "transfers_to_site_id_fkey" FOREIGN KEY ("to_site_id") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_items" ADD CONSTRAINT "pay_items_week_id_fkey" FOREIGN KEY ("week_id") REFERENCES "weeks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_items" ADD CONSTRAINT "pay_items_pay_line_id_fkey" FOREIGN KEY ("pay_line_id") REFERENCES "pay_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_items" ADD CONSTRAINT "pay_items_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_week_id_fkey" FOREIGN KEY ("week_id") REFERENCES "weeks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agreements" ADD CONSTRAINT "agreements_week_id_fkey" FOREIGN KEY ("week_id") REFERENCES "weeks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agreements" ADD CONSTRAINT "agreements_supervisor_id_fkey" FOREIGN KEY ("supervisor_id") REFERENCES "supervisors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adjustments" ADD CONSTRAINT "adjustments_pay_line_id_fkey" FOREIGN KEY ("pay_line_id") REFERENCES "pay_lines"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adjustments" ADD CONSTRAINT "adjustments_site_id_fkey" FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adjustments" ADD CONSTRAINT "adjustments_source_week_id_fkey" FOREIGN KEY ("source_week_id") REFERENCES "weeks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adjustments" ADD CONSTRAINT "adjustments_target_week_id_fkey" FOREIGN KEY ("target_week_id") REFERENCES "weeks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "week_closures" ADD CONSTRAINT "week_closures_week_id_fkey" FOREIGN KEY ("week_id") REFERENCES "weeks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

