-- Capture links belong to a person from the catalogs instead of a typed name: a foreman is a worker
-- (foremen are on the payroll), a supervisor is a residente. Their sites are no longer stored; the
-- API reads them from the foreman's site and the supervisor's sites on every request.
--
-- Links written before this have neither person, so they cannot be carried over: they are removed
-- (their punches keep everything but the link, which goes to null). The production database was
-- emptied before this change, so there is nothing to lose there.
DELETE FROM "access_links";

DROP TABLE "access_link_sites";

ALTER TABLE "access_links"
  DROP COLUMN "holder_name",
  ADD COLUMN "worker_id" UUID,
  ADD COLUMN "supervisor_id" UUID;

ALTER TABLE "access_links"
  ADD CONSTRAINT "access_links_worker_id_fkey" FOREIGN KEY ("worker_id")
    REFERENCES "workers"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "access_links_supervisor_id_fkey" FOREIGN KEY ("supervisor_id")
    REFERENCES "supervisors"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  -- The role says which person the link belongs to, and only that one is set.
  ADD CONSTRAINT "access_links_holder_matches_role" CHECK (
    ("role" = 'foreman' AND "worker_id" IS NOT NULL AND "supervisor_id" IS NULL)
    OR ("role" = 'supervisor' AND "supervisor_id" IS NOT NULL AND "worker_id" IS NULL)
  );

CREATE INDEX "access_links_worker_id_idx" ON "access_links"("worker_id");
CREATE INDEX "access_links_supervisor_id_idx" ON "access_links"("supervisor_id");

-- One active link per person: a second one is a regenerate, not a create.
CREATE UNIQUE INDEX "access_links_one_active_per_worker" ON "access_links"("worker_id") WHERE "active";
CREATE UNIQUE INDEX "access_links_one_active_per_supervisor" ON "access_links"("supervisor_id") WHERE "active";
