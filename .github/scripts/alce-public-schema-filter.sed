s/^\\(un)?restrict .*$/-- &/
s/^CREATE PUBLICATION "supabase_realtime/-- &/
s/^ALTER PUBLICATION "supabase_realtime_/-- &/
s/^CREATE EVENT TRIGGER /-- &/
s/^         WHEN TAG IN /-- &/
s/^   EXECUTE FUNCTION /-- &/
s/^ALTER EVENT TRIGGER /-- &/
s/^ALTER FOREIGN DATA WRAPPER (.+) OWNER TO /-- &/
s/^ALTER DEFAULT PRIVILEGES FOR ROLE "supabase_admin"/-- &/
s/^GRANT ALL ON FOREIGN DATA WRAPPER (.+) TO "postgres" WITH GRANT OPTION/-- &/
s/^CREATE POLICY "cron_job_/-- &/
s/^ALTER TABLE "cron"/-- &/
s/^SET transaction_timeout = 0;/-- &/
