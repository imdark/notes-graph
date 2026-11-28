-- CreateTable
CREATE TABLE "user_push_log" (
    "id" VARCHAR NOT NULL,
    "user_id" VARCHAR NOT NULL,
    "story_key" VARCHAR NOT NULL,
    "severity" VARCHAR NOT NULL,
    "status" VARCHAR NOT NULL,
    "title" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_push_log_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_push_log_user_id_created_at_idx" ON "user_push_log"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "user_push_log_status_idx" ON "user_push_log"("status");

-- AddForeignKey
ALTER TABLE "user_push_log" ADD CONSTRAINT "user_push_log_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
