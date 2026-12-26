-- The model that made each vector, so rows another model made can be found
-- and embedded again. NULL on rows written before it was recorded.
-- The embedding tables exist only where pgvector is installed.
DO $$
    BEGIN
        IF EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'ai_context_embeddings') THEN
            -- AlterTable
            ALTER TABLE "ai_context_embeddings" ADD COLUMN IF NOT EXISTS "model" VARCHAR;
        END IF;

        IF EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'ai_workspace_embeddings') THEN
            -- AlterTable
            ALTER TABLE "ai_workspace_embeddings" ADD COLUMN IF NOT EXISTS "model" VARCHAR;
        END IF;

        IF EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'ai_workspace_file_embeddings') THEN
            -- AlterTable
            ALTER TABLE "ai_workspace_file_embeddings" ADD COLUMN IF NOT EXISTS "model" VARCHAR;
        END IF;

        IF EXISTS (SELECT 1 FROM pg_tables WHERE tablename = 'ai_workspace_blob_embeddings') THEN
            -- AlterTable
            ALTER TABLE "ai_workspace_blob_embeddings" ADD COLUMN IF NOT EXISTS "model" VARCHAR;
        END IF;
    END
$$;
