-- CreateTable
CREATE TABLE "registry_job_events" (
    "id" BIGSERIAL NOT NULL,
    "job_id" VARCHAR NOT NULL,
    "from_state" VARCHAR,
    "to_state" VARCHAR NOT NULL,
    "at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registry_job_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "registry_job_events_job_id_id_idx" ON "registry_job_events"("job_id", "id");

-- AddForeignKey
ALTER TABLE "registry_job_events" ADD CONSTRAINT "registry_job_events_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "registry_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A run's state is its status, except that a running run with a question open
-- to the person is 'waiting'. Steers, decisions and hand-offs to another role
-- wait on nobody (STEER_KIND, DECISION_KIND, HANDOFF_KIND in
-- models/registry-job.ts).
--
-- The job row is locked first, so two answers landing together are seen one
-- after the other and the last of them records the run going on. NO KEY
-- UPDATE, because the questions' foreign key already holds KEY SHARE on the
-- row, and two asks upgrading that to FOR UPDATE would deadlock.
CREATE OR REPLACE FUNCTION notesgraph_record_registry_job_state(target_job_id VARCHAR)
RETURNS VOID
LANGUAGE plpgsql
AS $$
DECLARE
  current_state VARCHAR;
  recorded_state VARCHAR;
BEGIN
  SELECT "status" INTO current_state
  FROM "registry_jobs"
  WHERE "id" = target_job_id
  FOR NO KEY UPDATE;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF current_state = 'running' AND EXISTS (
    SELECT 1 FROM "registry_job_questions"
    WHERE "job_id" = target_job_id
      AND "answered_at" IS NULL
      AND "kind" NOT IN ('steer', 'decision', 'handoff')
  ) THEN
    current_state := 'waiting';
  END IF;

  SELECT "to_state" INTO recorded_state
  FROM "registry_job_events"
  WHERE "job_id" = target_job_id
  ORDER BY "id" DESC
  LIMIT 1;

  IF recorded_state IS DISTINCT FROM current_state THEN
    INSERT INTO "registry_job_events" ("job_id", "from_state", "to_state", "at")
    VALUES (target_job_id, recorded_state, current_state, clock_timestamp());
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION notesgraph_registry_job_state_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM notesgraph_record_registry_job_state(NEW."id");
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION notesgraph_registry_job_question_changed()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  PERFORM notesgraph_record_registry_job_state(NEW."job_id");
  RETURN NULL;
END;
$$;

CREATE TRIGGER "registry_jobs_record_created"
AFTER INSERT ON "registry_jobs"
FOR EACH ROW
EXECUTE FUNCTION notesgraph_registry_job_state_changed();

-- Heartbeats and log appends leave the status alone and never get this far.
CREATE TRIGGER "registry_jobs_record_status"
AFTER UPDATE ON "registry_jobs"
FOR EACH ROW
WHEN (OLD."status" IS DISTINCT FROM NEW."status")
EXECUTE FUNCTION notesgraph_registry_job_state_changed();

CREATE TRIGGER "registry_job_questions_record_asked"
AFTER INSERT ON "registry_job_questions"
FOR EACH ROW
WHEN (NEW."answered_at" IS NULL AND NEW."kind" NOT IN ('steer', 'decision', 'handoff'))
EXECUTE FUNCTION notesgraph_registry_job_question_changed();

CREATE TRIGGER "registry_job_questions_record_answered"
AFTER UPDATE ON "registry_job_questions"
FOR EACH ROW
WHEN (OLD."answered_at" IS DISTINCT FROM NEW."answered_at" AND NEW."kind" NOT IN ('steer', 'decision', 'handoff'))
EXECUTE FUNCTION notesgraph_registry_job_question_changed();

-- Runs from before this table get one record: the state they are in now, and
-- as near as their row says when they entered it.
INSERT INTO "registry_job_events" ("job_id", "from_state", "to_state", "at")
SELECT
  j."id",
  NULL,
  CASE WHEN j."status" = 'running' AND q."asked_at" IS NOT NULL THEN 'waiting' ELSE j."status" END,
  CASE
    WHEN j."status" IN ('held', 'queued') THEN j."created_at"
    WHEN j."status" = 'running' THEN COALESCE(q."asked_at", j."started_at", j."created_at")
    ELSE COALESCE(j."finished_at", j."updated_at")
  END
FROM "registry_jobs" j
LEFT JOIN LATERAL (
  SELECT MIN("created_at") AS "asked_at"
  FROM "registry_job_questions"
  WHERE "job_id" = j."id"
    AND "answered_at" IS NULL
    AND "kind" NOT IN ('steer', 'decision', 'handoff')
) q ON TRUE
WHERE NOT EXISTS (
  SELECT 1 FROM "registry_job_events" e WHERE e."job_id" = j."id"
);
