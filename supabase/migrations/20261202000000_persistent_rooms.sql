-- Preserve room links and queues across days and idle periods.
-- Existing cleanup jobs are removed, and the old RPC becomes a safe no-op.
DO $$
DECLARE job_record RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    FOR job_record IN
      SELECT jobid FROM cron.job
      WHERE jobname = 'cleanup-stale-rooms'
         OR command ILIKE '%cleanup_stale_rooms%'
    LOOP
      PERFORM cron.unschedule(job_record.jobid);
    END LOOP;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.cleanup_stale_rooms()
RETURNS INTEGER
LANGUAGE sql
AS $$ SELECT 0; $$;

DROP POLICY IF EXISTS "Anyone can delete rooms" ON public.rooms;
