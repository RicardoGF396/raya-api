-- Sprint 0: RLS on for every table, with no policies at all.
-- Supabase's anon and authenticated keys therefore read nothing. Only the API gets in,
-- through its own private connection (the owner role bypasses RLS).

ALTER TABLE "public"."supervisors" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."sites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."workers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."pay_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."weekly_wages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."weeks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."attendance" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."access_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."access_link_sites" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."punches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."transfers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."pay_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."agreements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."adjustments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."week_closures" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."audit_log" ENABLE ROW LEVEL SECURITY;

-- Revoke the default grants Supabase hands to the public API roles.
-- Guarded, because those roles only exist on Supabase (CI runs plain Postgres).
DO $$
DECLARE
  role_name text;
BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', role_name);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', role_name);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', role_name);
    END IF;
  END LOOP;
END
$$;
