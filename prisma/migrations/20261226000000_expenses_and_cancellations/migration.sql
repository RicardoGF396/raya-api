-- Sprint 5: the expense folio sequence (BR-11), cancellations instead of deletes, late agreements.
CREATE SEQUENCE "expense_reference_seq" START 1;


-- AlterTable
ALTER TABLE "pay_items" ADD COLUMN     "cancel_reason" TEXT,
ADD COLUMN     "cancelled_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "expenses" ADD COLUMN     "cancel_reason" TEXT,
ADD COLUMN     "cancelled_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "agreements" ADD COLUMN     "cancel_reason" TEXT,
ADD COLUMN     "cancelled_at" TIMESTAMP(3),
ADD COLUMN     "is_late" BOOLEAN NOT NULL DEFAULT false;

