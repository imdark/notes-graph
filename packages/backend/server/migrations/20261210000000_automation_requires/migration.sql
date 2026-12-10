-- AlterTable
ALTER TABLE "automations" ADD COLUMN "requires" JSONB NOT NULL DEFAULT '[]';
