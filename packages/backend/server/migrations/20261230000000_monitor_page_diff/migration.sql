-- AlterTable
ALTER TABLE "monitors" ADD COLUMN     "baseline" JSONB;

-- AlterTable
ALTER TABLE "monitor_readings" ADD COLUMN     "diff" TEXT;
