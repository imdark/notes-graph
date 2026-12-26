-- CreateTable
CREATE TABLE "agent_skill_uses" (
    "id" VARCHAR NOT NULL,
    "workspace_id" VARCHAR NOT NULL,
    "skill" VARCHAR NOT NULL,
    "found" BOOLEAN NOT NULL,
    "args_len" INTEGER NOT NULL DEFAULT 0,
    "agent_id" VARCHAR,
    "agent_name" VARCHAR,
    "role" VARCHAR,
    "category" VARCHAR,
    "job_id" VARCHAR,
    "task_id" VARCHAR,
    "session_id" VARCHAR,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "agent_skill_uses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "agent_skill_uses_workspace_id_found_created_at_idx" ON "agent_skill_uses"("workspace_id", "found", "created_at");

-- CreateIndex
CREATE INDEX "agent_skill_uses_job_id_idx" ON "agent_skill_uses"("job_id");

-- AddForeignKey
ALTER TABLE "agent_skill_uses" ADD CONSTRAINT "agent_skill_uses_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
