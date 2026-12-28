-- AlterTable
ALTER TABLE "registry_jobs" ADD COLUMN     "created_targets" VARCHAR[] DEFAULT ARRAY[]::VARCHAR[];
