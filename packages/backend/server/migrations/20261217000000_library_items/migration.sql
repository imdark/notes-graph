-- CreateTable
CREATE TABLE "library_items" (
    "id" VARCHAR NOT NULL,
    "workspace_id" VARCHAR NOT NULL,
    "kind" VARCHAR NOT NULL,
    "name" VARCHAR NOT NULL,
    "description" VARCHAR NOT NULL DEFAULT '',
    "source" JSONB NOT NULL,
    "content" TEXT NOT NULL,
    "files" JSONB NOT NULL DEFAULT '[]',
    "analysis" JSONB,
    "analysis_state" VARCHAR NOT NULL DEFAULT 'none',
    "analysis_job_id" VARCHAR,
    "analysis_error" VARCHAR,
    "analyzed_at" TIMESTAMPTZ(3),
    "approved_permissions" VARCHAR[] DEFAULT ARRAY[]::VARCHAR[],
    "created_by" VARCHAR NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "library_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "library_items_workspace_id_idx" ON "library_items"("workspace_id");

-- CreateIndex
CREATE UNIQUE INDEX "library_items_workspace_id_kind_name_key" ON "library_items"("workspace_id", "kind", "name");

-- AddForeignKey
ALTER TABLE "library_items" ADD CONSTRAINT "library_items_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;
