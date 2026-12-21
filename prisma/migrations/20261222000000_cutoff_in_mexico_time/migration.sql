-- BR-07: the cutoff is Friday at noon in central Mexico, not noon UTC.
--
-- Weeks opened before this fix carry Friday 12:00 UTC, which is 06:00 in Mexico. Only rows still
-- holding exactly that value are corrected, so a cutoff someone set by hand is left alone.
--
-- `cutoff_at` is TIMESTAMP without a zone and holds UTC (Prisma's convention), hence the two
-- conversions: local noon -> an instant (timestamptz) -> that instant's UTC wall clock.
UPDATE "weeks"
SET "cutoff_at" = (("starts_on" + 4) + TIME '12:00') AT TIME ZONE 'America/Mexico_City' AT TIME ZONE 'UTC'
WHERE "cutoff_at" = ("starts_on" + 4) + TIME '12:00';
