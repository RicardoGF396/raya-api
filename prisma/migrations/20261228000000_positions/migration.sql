-- Puestos: the catalog the position picker offers. Pay lines keep the name as text and match an
-- entry by name_key, the same key the API computes: accents dropped, spaces collapsed, upper case.
CREATE TABLE "positions" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "name_key" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "positions_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "positions_name_key_key" ON "positions"("name_key");

-- Start from the puestos already in use. Spellings that differ only in accents, case or spacing
-- become one entry, named the way most pay lines write it.
WITH spelled AS (
    SELECT
        regexp_replace(btrim("position"), '\s+', ' ', 'g') AS name,
        upper(translate(regexp_replace(btrim("position"), '\s+', ' ', 'g'),
            'ÁÀÄÂÉÈËÊÍÌÏÎÓÒÖÔÚÙÜÛÑáàäâéèëêíìïîóòöôúùüûñ',
            'AAAAEEEEIIIIOOOOUUUUNaaaaeeeeiiiioooouuuun')) AS name_key,
        count(*) AS uses
    FROM "pay_lines"
    WHERE btrim("position") <> ''
    GROUP BY 1, 2
)
INSERT INTO "positions" ("id", "name", "name_key", "updated_at")
SELECT gen_random_uuid(), name, name_key, CURRENT_TIMESTAMP
FROM (
    SELECT DISTINCT ON (name_key) name, name_key
    FROM spelled
    ORDER BY name_key, uses DESC, name
) AS chosen;

-- As every table (sprint 0): RLS on and no policies, so only the API reads it.
ALTER TABLE "public"."positions" ENABLE ROW LEVEL SECURITY;
