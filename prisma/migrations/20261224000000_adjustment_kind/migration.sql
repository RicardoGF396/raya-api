-- Sprint 4: why an adjustment exists, and one discount per missed Saturday (BR-08).

-- CreateEnum
CREATE TYPE "adjustment_kind" AS ENUM ('saturday_absence', 'correction');

-- AlterTable
ALTER TABLE "adjustments" ADD COLUMN     "absence_date" DATE,
ADD COLUMN     "kind" "adjustment_kind" NOT NULL DEFAULT 'correction';

-- CreateIndex
CREATE INDEX "adjustments_source_week_id_idx" ON "adjustments"("source_week_id");

-- CreateIndex
CREATE UNIQUE INDEX "adjustments_pay_line_id_absence_date_key" ON "adjustments"("pay_line_id", "absence_date");

