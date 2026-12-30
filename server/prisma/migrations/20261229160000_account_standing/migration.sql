-- CreateEnum
CREATE TYPE "StandingReason" AS ENUM ('abusing_disputes', 'scamming', 'crime', 'safety_threat', 'copyright');

-- CreateTable
CREATE TABLE "Standing" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "pausedAt" TIMESTAMPTZ(3),
    "pausedById" UUID,
    "pauseReason" "StandingReason",
    "pauseWhy" TEXT,
    "side" TEXT,
    "sideSentAt" TIMESTAMPTZ(3),
    "closedAt" TIMESTAMPTZ(3),
    "closedById" UUID,
    "closeReason" "StandingReason",
    "closeWhy" TEXT,
    "numberMark" TEXT,
    "appeal" TEXT,
    "appealedAt" TIMESTAMPTZ(3),
    "appealAdminId" UUID,
    "appealDecidedAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),
    "endedById" UUID,

    CONSTRAINT "Standing_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Standing_numberMark_key" ON "Standing"("numberMark");

-- CreateIndex
CREATE INDEX "Standing_accountId_idx" ON "Standing"("accountId");

-- AddForeignKey
ALTER TABLE "Standing" ADD CONSTRAINT "Standing_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Standing" ADD CONSTRAINT "Standing_pausedById_fkey" FOREIGN KEY ("pausedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Standing" ADD CONSTRAINT "Standing_closedById_fkey" FOREIGN KEY ("closedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Standing" ADD CONSTRAINT "Standing_appealAdminId_fkey" FOREIGN KEY ("appealAdminId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Standing" ADD CONSTRAINT "Standing_endedById_fkey" FOREIGN KEY ("endedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Rules that the types above cannot hold.
-- One pause or closing at a time for an account, so a mistake can never give it a second appeal.
CREATE UNIQUE INDEX "Standing_one_at_a_time" ON "Standing"("accountId") WHERE "endedAt" IS NULL;
ALTER TABLE "Standing"
  ADD CONSTRAINT "Standing_is_paused_or_closed" CHECK ("pausedAt" IS NOT NULL OR "closedAt" IS NOT NULL),
  ADD CONSTRAINT "Standing_pause_is_whole" CHECK (
    num_nulls("pausedAt", "pausedById", "pauseReason", "pauseWhy") IN (0, 4)),
  ADD CONSTRAINT "Standing_closing_is_whole" CHECK (
    num_nulls("closedAt", "closedById", "closeReason", "closeWhy") IN (0, 4)),
  ADD CONSTRAINT "Standing_end_is_whole" CHECK (("endedAt" IS NULL) = ("endedById" IS NULL)),
  ADD CONSTRAINT "Standing_side_answers_a_pause" CHECK (
    ("side" IS NULL) = ("sideSentAt" IS NULL) AND ("side" IS NULL OR "pausedAt" IS NOT NULL)),
  ADD CONSTRAINT "Standing_appeal_answers_a_closing" CHECK (
    ("appeal" IS NULL) = ("appealedAt" IS NULL) AND ("appeal" IS NULL OR "closedAt" IS NOT NULL)),
  ADD CONSTRAINT "Standing_decision_answers_an_appeal" CHECK (
    ("appealAdminId" IS NULL) = ("appealDecidedAt" IS NULL)
    AND ("appealAdminId" IS NULL OR "appealedAt" IS NOT NULL)),
  ADD CONSTRAINT "Standing_appeal_has_new_admin" CHECK ("appealAdminId" <> "closedById"),
  ADD CONSTRAINT "Standing_nobody_decides_their_own" CHECK (
    "accountId" <> ALL (ARRAY["pausedById", "closedById", "appealAdminId", "endedById"])),
  -- Only a closed account's number is kept from starting a new one.
  ADD CONSTRAINT "Standing_mark_means_closed" CHECK (
    "numberMark" IS NULL OR ("closedAt" IS NOT NULL AND "endedAt" IS NULL));
