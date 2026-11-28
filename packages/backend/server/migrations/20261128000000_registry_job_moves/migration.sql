-- AlterTable
ALTER TABLE "registry_jobs" ADD COLUMN "checkpoint_key" VARCHAR,
ADD COLUMN "checkpoint_seq" INTEGER,
ADD COLUMN "checkpoint_at" TIMESTAMPTZ(3),
ADD COLUMN "move_to" VARCHAR,
ADD COLUMN "move_asked_at" TIMESTAMPTZ(3),
ADD COLUMN "moved_to" VARCHAR,
ADD COLUMN "moved_from" VARCHAR;

-- CreateIndex
CREATE INDEX "registry_jobs_workspace_id_move_to_idx" ON "registry_jobs"("workspace_id", "move_to");
