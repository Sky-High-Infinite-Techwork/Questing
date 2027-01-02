-- CreateEnum
CREATE TYPE "EndedBecause" AS ENUM ('expired', 'job_passed', 'account_closed');

-- AlterTable
ALTER TABLE "Quest" ADD COLUMN     "endedBecause" "EndedBecause",
ADD COLUMN     "expiresAt" TIMESTAMPTZ(3) NOT NULL DEFAULT (now() + '30 days'::interval);

-- A quest from before this column gets 30 days from when it was posted.
UPDATE "Quest" SET "expiresAt" = "createdAt" + interval '30 days';

-- CreateIndex
CREATE INDEX "Quest_status_expiresAt_idx" ON "Quest"("status", "expiresAt");
