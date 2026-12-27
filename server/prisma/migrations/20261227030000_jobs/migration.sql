-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "eventKey" TEXT NOT NULL;

-- CreateTable
CREATE TABLE "Job" (
    "id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "runAt" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "scheduledAgain" BOOLEAN NOT NULL DEFAULT false,
    "leaseId" UUID,
    "leaseUntil" TIMESTAMPTZ(3),
    "stuckAt" TIMESTAMPTZ(3),

    CONSTRAINT "Job_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Job_runAt_idx" ON "Job"("runAt");

-- CreateIndex
CREATE UNIQUE INDEX "Job_kind_key_key" ON "Job"("kind", "key");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_accountId_eventKey_key" ON "Notification"("accountId", "eventKey");

-- Rules that the types above cannot hold.
ALTER TABLE "Job"
  ADD CONSTRAINT "Job_lease_is_whole" CHECK (("leaseId" IS NULL) = ("leaseUntil" IS NULL)),
  -- No run may be working on a job that has stopped.
  ADD CONSTRAINT "Job_stuck_has_no_lease" CHECK ("stuckAt" IS NULL OR "leaseId" IS NULL);
