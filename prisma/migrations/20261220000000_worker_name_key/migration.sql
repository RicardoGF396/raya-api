-- A stable key for "the same person", so an import can recognise somebody who is already stored.
-- Added nullable, backfilled from the existing names, then made NOT NULL and unique.
ALTER TABLE "workers" ADD COLUMN "name_key" TEXT;

-- Mirrors normalizeText + workerKey in src/modules/imports/domain/normalize.ts: accents dropped,
-- punctuation removed, whitespace collapsed, upper case.
UPDATE "workers"
SET "name_key" = upper(
  btrim(
    regexp_replace(
      regexp_replace(
        translate(
          "full_name",
          'áàäâãéèëêíìïîóòöôõúùüûñçÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑÇ',
          'aaaaaeeeeiiiiooooouuuuncAAAAAEEEEIIIIOOOOOUUUUNC'
        ),
        '[.,]', '', 'g'
      ),
      '\s+', ' ', 'g'
    )
  )
);

ALTER TABLE "workers" ALTER COLUMN "name_key" SET NOT NULL;
CREATE UNIQUE INDEX "workers_name_key_key" ON "workers"("name_key");
