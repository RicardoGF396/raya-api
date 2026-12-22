-- Attendance by site: who checked a site's week and when. A review is current only while nothing
-- in that site's week has changed after it; the API compares, nothing here has to be cleared.
CREATE TABLE "site_week_reviews" (
    "week_id" UUID NOT NULL,
    "site_id" UUID NOT NULL,
    "reviewed_at" TIMESTAMP(3) NOT NULL,
    "reviewed_by" UUID,

    CONSTRAINT "site_week_reviews_pkey" PRIMARY KEY ("week_id","site_id")
);

ALTER TABLE "site_week_reviews" ADD CONSTRAINT "site_week_reviews_week_id_fkey"
    FOREIGN KEY ("week_id") REFERENCES "weeks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "site_week_reviews" ADD CONSTRAINT "site_week_reviews_site_id_fkey"
    FOREIGN KEY ("site_id") REFERENCES "sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- As every table (sprint 0): RLS on and no policies, so only the API reads it.
ALTER TABLE "public"."site_week_reviews" ENABLE ROW LEVEL SECURITY;
