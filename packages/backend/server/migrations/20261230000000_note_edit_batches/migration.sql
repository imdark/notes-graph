-- CreateTable
CREATE TABLE "note_edit_batches" (
    "id" VARCHAR NOT NULL,
    "workspace_id" VARCHAR NOT NULL,
    "title" VARCHAR NOT NULL,
    "reason" TEXT,
    "key" VARCHAR,
    "agent" VARCHAR,
    "run_id" VARCHAR,
    "status" VARCHAR NOT NULL DEFAULT 'proposed',
    "created_by" VARCHAR NOT NULL,
    "answered_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "note_edit_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "note_edits" (
    "id" VARCHAR NOT NULL,
    "batch_id" VARCHAR NOT NULL,
    "position" INTEGER NOT NULL,
    "doc_id" VARCHAR NOT NULL,
    "doc_title" VARCHAR NOT NULL,
    "identity" VARCHAR NOT NULL,
    "change" JSONB NOT NULL,
    "before" JSONB NOT NULL,
    "after" JSONB,
    "status" VARCHAR NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "applied_at" TIMESTAMPTZ(3),
    "undone_at" TIMESTAMPTZ(3),

    CONSTRAINT "note_edits_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "note_edit_batches_workspace_id_created_by_created_at_idx" ON "note_edit_batches"("workspace_id", "created_by", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "note_edits_batch_id_position_key" ON "note_edits"("batch_id", "position");

-- AddForeignKey
ALTER TABLE "note_edit_batches" ADD CONSTRAINT "note_edit_batches_workspace_id_fkey" FOREIGN KEY ("workspace_id") REFERENCES "workspaces"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "note_edits" ADD CONSTRAINT "note_edits_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "note_edit_batches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
