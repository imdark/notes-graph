-- AlterTable
ALTER TABLE "registry_jobs" ADD COLUMN "rating" VARCHAR,
ADD COLUMN "rating_note" TEXT,
ADD COLUMN "rated_at" TIMESTAMPTZ(3);
