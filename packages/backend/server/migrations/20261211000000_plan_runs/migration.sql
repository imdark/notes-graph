-- AlterTable
ALTER TABLE "registry_jobs" ADD COLUMN "plan_run_id" VARCHAR,
ADD COLUMN "plan_step_id" VARCHAR,
ADD COLUMN "parent_job_id" VARCHAR;

-- CreateTable
CREATE TABLE "plan_runs" (
    "id" VARCHAR NOT NULL,
    "workspace_id" VARCHAR NOT NULL,
    "name" VARCHAR NOT NULL,
    "plan_doc_id" VARCHAR,
    "spec" JSONB NOT NULL,
    "goal" TEXT NOT NULL,
    "device_key" VARCHAR NOT NULL,
    "doc_id" VARCHAR,
    "block_id" VARCHAR,
    "status" VARCHAR NOT NULL DEFAULT 'running',
    "error" TEXT,
    "created_by" VARCHAR NOT NULL,
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "plan_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plan_step_runs" (
    "id" VARCHAR NOT NULL,
    "plan_run_id" VARCHAR NOT NULL,
    "step_id" VARCHAR NOT NULL,
    "kind" VARCHAR NOT NULL,
    "role" VARCHAR,
    "status" VARCHAR NOT NULL DEFAULT 'pending',
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "job_id" VARCHAR,
    "output" TEXT,
    "feedback" TEXT,
    "error" TEXT,
    "started_at" TIMESTAMPTZ(3),
    "finished_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "plan_step_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "registry_jobs_plan_run_id_idx" ON "registry_jobs"("plan_run_id");

-- CreateIndex
CREATE INDEX "plan_runs_workspace_id_status_created_at_idx" ON "plan_runs"("workspace_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "plan_step_runs_job_id_idx" ON "plan_step_runs"("job_id");

-- CreateIndex
CREATE UNIQUE INDEX "plan_step_runs_plan_run_id_step_id_key" ON "plan_step_runs"("plan_run_id", "step_id");

-- AddForeignKey
ALTER TABLE "plan_runs" ADD CONSTRAINT "plan_runs_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plan_step_runs" ADD CONSTRAINT "plan_step_runs_plan_run_id_fkey" FOREIGN KEY ("plan_run_id") REFERENCES "plan_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
