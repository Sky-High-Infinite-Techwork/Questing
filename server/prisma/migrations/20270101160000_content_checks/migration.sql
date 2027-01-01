-- CreateEnum
CREATE TYPE "ContentPlace" AS ENUM ('post', 'edit', 'extra_work', 'message', 'proof', 'fix', 'offer', 'profile', 'name', 'visit_note', 'dispute');

-- CreateEnum
CREATE TYPE "ContentAnswer" AS ENUM ('fine', 'no', 'not_sure');

-- CreateEnum
CREATE TYPE "ContentReason" AS ENUM ('illegal_or_unsafe', 'harassing_or_hateful', 'sexual', 'photo_not_allowed');

-- CreateTable
CREATE TABLE "ContentCheck" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "place" "ContentPlace" NOT NULL,
    "aboutId" UUID,
    "words" JSONB,
    "fileId" UUID,
    "wordMarks" TEXT[],
    "fileMark" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answer" "ContentAnswer",
    "answeredAt" TIMESTAMPTZ(3),
    "rulesVersion" INTEGER,
    "reason" "ContentReason",
    "callForHelp" BOOLEAN NOT NULL DEFAULT false,
    "urgent" BOOLEAN NOT NULL DEFAULT false,
    "askedAt" TIMESTAMPTZ(3),
    "askedLine" TEXT,
    "lookedAt" TIMESTAMPTZ(3),
    "lookedById" UUID,
    "letUp" BOOLEAN,
    "heldAt" TIMESTAMPTZ(3),
    "heldById" UUID,

    CONSTRAINT "ContentCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContentOpening" (
    "id" UUID NOT NULL,
    "checkId" UUID NOT NULL,
    "adminId" UUID NOT NULL,
    "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContentOpening_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ModerationCall" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "calledAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answered" BOOLEAN NOT NULL,
    "tokens" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "ModerationCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CheckAgreement" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "version" INTEGER,
    "answeredAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CheckAgreement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ContentCheck_fileId_key" ON "ContentCheck"("fileId");

-- CreateIndex
CREATE INDEX "ContentCheck_accountId_idx" ON "ContentCheck"("accountId");

-- CreateIndex
CREATE INDEX "ContentCheck_fileMark_idx" ON "ContentCheck"("fileMark");

-- CreateIndex
CREATE INDEX "ContentCheck_createdAt_idx" ON "ContentCheck"("createdAt");

-- CreateIndex
CREATE INDEX "ContentOpening_checkId_idx" ON "ContentOpening"("checkId");

-- CreateIndex
CREATE INDEX "ModerationCall_accountId_calledAt_idx" ON "ModerationCall"("accountId", "calledAt");

-- CreateIndex
CREATE INDEX "ModerationCall_calledAt_idx" ON "ModerationCall"("calledAt");

-- CreateIndex
CREATE INDEX "CheckAgreement_accountId_answeredAt_idx" ON "CheckAgreement"("accountId", "answeredAt");

-- AddForeignKey
ALTER TABLE "ContentCheck" ADD CONSTRAINT "ContentCheck_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentCheck" ADD CONSTRAINT "ContentCheck_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentCheck" ADD CONSTRAINT "ContentCheck_lookedById_fkey" FOREIGN KEY ("lookedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentCheck" ADD CONSTRAINT "ContentCheck_heldById_fkey" FOREIGN KEY ("heldById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentOpening" ADD CONSTRAINT "ContentOpening_checkId_fkey" FOREIGN KEY ("checkId") REFERENCES "ContentCheck"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContentOpening" ADD CONSTRAINT "ContentOpening_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ModerationCall" ADD CONSTRAINT "ModerationCall_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CheckAgreement" ADD CONSTRAINT "CheckAgreement_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules that the types above cannot hold.
ALTER TABLE "ContentCheck"
  ADD CONSTRAINT "ContentCheck_answer_is_whole" CHECK (
    num_nulls("answer", "answeredAt", "rulesVersion") IN (0, 3)),
  ADD CONSTRAINT "ContentCheck_no_has_a_reason" CHECK (
    "answer" IS DISTINCT FROM 'no' OR "reason" IS NOT NULL),
  ADD CONSTRAINT "ContentCheck_reason_needs_a_doubt" CHECK (
    "reason" IS NULL OR ("answer" IS NOT NULL AND "answer" <> 'fine')),
  -- Fine words are never kept, and a row is about words or about one photo.
  ADD CONSTRAINT "ContentCheck_fine_keeps_no_words" CHECK (
    "answer" IS DISTINCT FROM 'fine' OR "words" IS NULL),
  ADD CONSTRAINT "ContentCheck_words_or_photo" CHECK ("words" IS NULL OR "fileId" IS NULL),
  ADD CONSTRAINT "ContentCheck_asked_about_a_doubt" CHECK (
    "askedAt" IS NULL OR ("answer" IS NOT NULL AND "answer" <> 'fine')),
  ADD CONSTRAINT "ContentCheck_line_was_asked" CHECK ("askedLine" IS NULL OR "askedAt" IS NOT NULL),
  ADD CONSTRAINT "ContentCheck_look_is_whole" CHECK (
    num_nulls("lookedAt", "lookedById", "letUp") IN (0, 3)),
  ADD CONSTRAINT "ContentCheck_hold_is_whole" CHECK (("heldAt" IS NULL) = ("heldById" IS NULL)),
  ADD CONSTRAINT "ContentCheck_nobody_decides_their_own" CHECK (
    "accountId" <> ALL (ARRAY["lookedById", "heldById"]));
ALTER TABLE "CheckAgreement"
  ADD CONSTRAINT "CheckAgreement_version_counts_from_1" CHECK ("version" >= 1);
