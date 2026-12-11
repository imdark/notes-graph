-- AlterTable
ALTER TABLE "registry_jobs" ADD COLUMN "work" JSONB;

-- AlterTable
ALTER TABLE "plan_step_runs" ADD COLUMN "branch" VARCHAR,
ADD COLUMN "discard" BOOLEAN NOT NULL DEFAULT false;
