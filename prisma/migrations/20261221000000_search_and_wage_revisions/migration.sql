-- Sprint 2.
--
-- 1. Trigram matching, so "juan per" finds Juan Pérez. `name_key` is already accent-free and upper
--    case (sprint 1), so the index answers partial searches with no per-query normalization.
CREATE EXTENSION IF NOT EXISTS "pg_trgm";

CREATE INDEX "workers_name_key_idx" ON "workers" USING GIN ("name_key" gin_trgm_ops);

-- 2. A wage correction is a new revision, never an edit (BR-06). The wage in force for a week is
--    the highest revision; the earlier ones stay readable, with who authorized them and when.
ALTER TABLE "weekly_wages" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

DROP INDEX "weekly_wages_pay_line_id_effective_week_id_key";

CREATE UNIQUE INDEX "weekly_wages_pay_line_id_effective_week_id_revision_key"
  ON "weekly_wages"("pay_line_id", "effective_week_id", "revision");
