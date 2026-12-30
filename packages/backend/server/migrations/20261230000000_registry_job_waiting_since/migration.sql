-- When a run began waiting for a runner. Runs already queued get a full wait from here.
ALTER TABLE "registry_jobs" ADD COLUMN "waiting_since" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
