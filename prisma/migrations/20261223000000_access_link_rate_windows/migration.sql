-- Sprint 3B: requests per capture link per minute, shared by every serverless instance.
CREATE TABLE "access_link_rate_windows" (
    "access_link_id" UUID NOT NULL,
    "window_start" TIMESTAMP(3) NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "access_link_rate_windows_pkey" PRIMARY KEY ("access_link_id","window_start")
);

ALTER TABLE "access_link_rate_windows" ADD CONSTRAINT "access_link_rate_windows_access_link_id_fkey"
    FOREIGN KEY ("access_link_id") REFERENCES "access_links"("id") ON DELETE CASCADE ON UPDATE CASCADE;
