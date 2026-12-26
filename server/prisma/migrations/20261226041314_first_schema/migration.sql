-- CreateEnum
CREATE TYPE "Palette" AS ENUM ('harbor', 'sage');

-- CreateEnum
CREATE TYPE "ColorMode" AS ENUM ('light', 'dark');

-- CreateEnum
CREATE TYPE "CheckStatus" AS ENUM ('running', 'passed', 'adverse_action');

-- CreateEnum
CREATE TYPE "QuestKind" AS ENUM ('paid', 'help');

-- CreateEnum
CREATE TYPE "QuestStatus" AS ENUM ('open', 'private', 'booked', 'on_the_way', 'working', 'proof_sent', 'fix_asked', 'dispute', 'done', 'canceled');

-- CreateEnum
CREATE TYPE "PayUnit" AS ENUM ('job', 'hour');

-- CreateEnum
CREATE TYPE "HiringMode" AS ENUM ('apply', 'first_come');

-- CreateEnum
CREATE TYPE "Audience" AS ENUM ('everyone', 'favorites_first', 'regulars');

-- CreateEnum
CREATE TYPE "MaterialsPlan" AS ENUM ('none', 'poster_supplies', 'worker_buys');

-- CreateEnum
CREATE TYPE "ToolSource" AS ENUM ('worker_brings', 'poster_has');

-- CreateEnum
CREATE TYPE "RepeatRule" AS ENUM ('weekly', 'every_two_weeks', 'monthly');

-- CreateEnum
CREATE TYPE "OfferStatus" AS ENUM ('waiting', 'hired', 'declined', 'withdrawn');

-- CreateEnum
CREATE TYPE "ProofKind" AS ENUM ('before_photo', 'after_photo', 'video', 'note');

-- CreateEnum
CREATE TYPE "MaterialsKind" AS ENUM ('receipt', 'own_materials');

-- CreateEnum
CREATE TYPE "MaterialsStatus" AS ENUM ('waiting', 'approved', 'countered', 'declined');

-- CreateEnum
CREATE TYPE "ExtraWorkStatus" AS ENUM ('pending', 'accepted', 'denied', 'posted_as_new');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('hold_placed', 'hold_failed', 'hold_released', 'waiting_on_confirm', 'paused_for_dispute', 'paid', 'split', 'refunded');

-- CreateEnum
CREATE TYPE "RatingMeasure" AS ENUM ('quality_of_work', 'on_time', 'communication', 'professionalism', 'friendliness', 'clear_instructions', 'pays_promptly', 'accurate_posting', 'respectful');

-- CreateEnum
CREATE TYPE "ScoreMarkKind" AS ENUM ('strike', 'no_show');

-- CreateEnum
CREATE TYPE "VisitAnswer" AS ENUM ('waiting', 'yes', 'pass', 'blocked');

-- CreateEnum
CREATE TYPE "ReportReason" AS ENUM ('work_not_right', 'no_show', 'payment_problem', 'unsafe', 'harassment', 'not_as_described', 'other');

-- CreateEnum
CREATE TYPE "DisputeStatus" AS ENUM ('reported', 'fix_requested', 'fix_refused', 'open', 'decided', 'appealed', 'finished');

-- CreateEnum
CREATE TYPE "DisputeOutcome" AS ENUM ('pay_worker', 'split', 'refund_poster', 'close_case');

-- CreateEnum
CREATE TYPE "StrikeChoice" AS ENUM ('worker', 'poster', 'both', 'neither');

-- CreateEnum
CREATE TYPE "AdminEntryKind" AS ENUM ('team_note', 'action');

-- CreateEnum
CREATE TYPE "SafetyAlertKind" AS ENUM ('silent_panic', 'workplace_accident', 'trip_share');

-- CreateEnum
CREATE TYPE "ExportKind" AS ENUM ('proven_work', 'full_data');

-- CreateEnum
CREATE TYPE "ExportStatus" AS ENUM ('queued', 'ready', 'sent', 'failed');

-- CreateEnum
CREATE TYPE "RecordingConsent" AS ENUM ('one_party', 'all_party');

-- CreateTable
CREATE TABLE "Account" (
    "id" UUID NOT NULL,
    "isAdmin" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deletedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Account_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Profile" (
    "accountId" UUID NOT NULL,
    "firstName" TEXT NOT NULL,
    "lastName" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "email" TEXT,
    "headline" TEXT,
    "bio" TEXT,
    "town" TEXT,
    "travelRadiusMiles" INTEGER,
    "findsWork" BOOLEAN NOT NULL DEFAULT false,
    "postsQuests" BOOLEAN NOT NULL DEFAULT false,
    "jobTypes" TEXT[],
    "tools" TEXT[],
    "idVerifiedAt" TIMESTAMPTZ(3),
    "idProvider" TEXT,
    "idProviderRef" TEXT,
    "emergencyName" TEXT,
    "emergencyPhone" TEXT,
    "emergencyRelationship" TEXT,
    "palette" "Palette" NOT NULL DEFAULT 'harbor',
    "colorMode" "ColorMode" NOT NULL DEFAULT 'light',
    "largerText" BOOLEAN NOT NULL DEFAULT false,
    "notifyNearby" BOOLEAN NOT NULL DEFAULT true,
    "notifyMessages" BOOLEAN NOT NULL DEFAULT true,
    "notifyPayouts" BOOLEAN NOT NULL DEFAULT true,
    "notifyFavorites" BOOLEAN NOT NULL DEFAULT true,
    "stripeCustomerId" TEXT,
    "stripeConnectedAccountId" TEXT,
    "instantPayouts" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Profile_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "LoginCode" (
    "id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoginCode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Session" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "pushToken" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BackgroundCheck" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "status" "CheckStatus" NOT NULL DEFAULT 'running',
    "provider" TEXT NOT NULL,
    "reportRef" TEXT NOT NULL,
    "consentAt" TIMESTAMPTZ(3) NOT NULL,
    "feeCents" INTEGER NOT NULL,
    "completedAt" TIMESTAMPTZ(3),

    CONSTRAINT "BackgroundCheck_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "WaitlistEntry" (
    "id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "town" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "WaitlistEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Quest" (
    "id" UUID NOT NULL,
    "posterId" UUID NOT NULL,
    "postKey" UUID NOT NULL,
    "kind" "QuestKind" NOT NULL,
    "status" "QuestStatus" NOT NULL DEFAULT 'open',
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "jobType" TEXT NOT NULL,
    "payCents" INTEGER,
    "payUnit" "PayUnit",
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,
    "place" TEXT NOT NULL,
    "town" TEXT NOT NULL,
    "state" CHAR(2) NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "hiringMode" "HiringMode" NOT NULL,
    "claimingAllowed" BOOLEAN NOT NULL DEFAULT false,
    "claimRangeMinutes" INTEGER,
    "audience" "Audience" NOT NULL DEFAULT 'everyone',
    "favoritesHeadStartHours" INTEGER,
    "regularResponseHours" INTEGER,
    "directedToId" UUID,
    "repeatId" UUID,
    "asksPhotos" BOOLEAN NOT NULL DEFAULT false,
    "asksVideo" BOOLEAN NOT NULL DEFAULT false,
    "asksNote" BOOLEAN NOT NULL DEFAULT false,
    "counterOffersAllowed" BOOLEAN NOT NULL DEFAULT false,
    "idVerifiedOnly" BOOLEAN NOT NULL DEFAULT false,
    "backgroundCheckRequired" BOOLEAN NOT NULL DEFAULT false,
    "materials" "MaterialsPlan" NOT NULL DEFAULT 'none',
    "workerMaterialsAllowed" BOOLEAN NOT NULL DEFAULT false,
    "dontShowcase" BOOLEAN NOT NULL DEFAULT false,
    "hiredWorkerId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMPTZ(3),
    "canceledAt" TIMESTAMPTZ(3),
    "canceledById" UUID,

    CONSTRAINT "Quest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuestTool" (
    "questId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "source" "ToolSource" NOT NULL,

    CONSTRAINT "QuestTool_pkey" PRIMARY KEY ("questId","name")
);

-- CreateTable
CREATE TABLE "SavedQuest" (
    "accountId" UUID NOT NULL,
    "questId" UUID NOT NULL,
    "savedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedQuest_pkey" PRIMARY KEY ("accountId","questId")
);

-- CreateTable
CREATE TABLE "Offer" (
    "id" UUID NOT NULL,
    "questId" UUID NOT NULL,
    "workerId" UUID NOT NULL,
    "amountCents" INTEGER,
    "note" TEXT,
    "isCounter" BOOLEAN NOT NULL DEFAULT false,
    "status" "OfferStatus" NOT NULL DEFAULT 'waiting',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Offer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Claim" (
    "questId" UUID NOT NULL,
    "workerId" UUID NOT NULL,
    "onMyWayAt" TIMESTAMPTZ(3),
    "etaAt" TIMESTAMPTZ(3),
    "claimedAt" TIMESTAMPTZ(3),
    "arrivedAt" TIMESTAMPTZ(3),
    "gpsCheckPassed" BOOLEAN,
    "releasedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Claim_pkey" PRIMARY KEY ("questId","workerId")
);

-- CreateTable
CREATE TABLE "Shift" (
    "id" UUID NOT NULL,
    "questId" UUID NOT NULL,
    "workerId" UUID NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "endedAt" TIMESTAMPTZ(3),
    "paused" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Shift_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StoredFile" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "questId" UUID,
    "storageKey" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StoredFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Proof" (
    "id" UUID NOT NULL,
    "questId" UUID NOT NULL,
    "kind" "ProofKind" NOT NULL,
    "fileId" UUID,
    "note" TEXT,
    "takenAt" TIMESTAMPTZ(3) NOT NULL,
    "locationChecked" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Proof_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialsItem" (
    "id" UUID NOT NULL,
    "questId" UUID NOT NULL,
    "kind" "MaterialsKind" NOT NULL,
    "name" TEXT NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "counterCents" INTEGER,
    "status" "MaterialsStatus" NOT NULL DEFAULT 'waiting',
    "photoFileId" UUID NOT NULL,
    "receiptFileId" UUID,

    CONSTRAINT "MaterialsItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExtraWork" (
    "id" UUID NOT NULL,
    "questId" UUID NOT NULL,
    "workerId" UUID NOT NULL,
    "description" TEXT NOT NULL,
    "addedPayCents" INTEGER NOT NULL,
    "status" "ExtraWorkStatus" NOT NULL DEFAULT 'pending',
    "newQuestId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExtraWork_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Chat" (
    "id" UUID NOT NULL,
    "posterId" UUID NOT NULL,
    "workerId" UUID NOT NULL,
    "questId" UUID,
    "repeatId" UUID,
    "archivedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Chat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" UUID NOT NULL,
    "chatId" UUID NOT NULL,
    "senderId" UUID,
    "text" TEXT NOT NULL,
    "sentAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" UUID NOT NULL,
    "questId" UUID NOT NULL,
    "status" "PaymentStatus" NOT NULL,
    "laborCents" INTEGER NOT NULL,
    "materialsCents" INTEGER NOT NULL DEFAULT 0,
    "tipCents" INTEGER NOT NULL DEFAULT 0,
    "feeCents" INTEGER NOT NULL DEFAULT 0,
    "instantPayoutFeeCents" INTEGER NOT NULL DEFAULT 0,
    "stripePaymentId" TEXT,
    "stripeTipPaymentId" TEXT,
    "holdPlacedAt" TIMESTAMPTZ(3),
    "holdExpiresAt" TIMESTAMPTZ(3),
    "holdCapturedAt" TIMESTAMPTZ(3),
    "paidAt" TIMESTAMPTZ(3),

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Rating" (
    "id" UUID NOT NULL,
    "questId" UUID NOT NULL,
    "fromId" UUID NOT NULL,
    "toId" UUID NOT NULL,
    "words" TEXT,
    "submittedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "shownAt" TIMESTAMPTZ(3),

    CONSTRAINT "Rating_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RatingScore" (
    "ratingId" UUID NOT NULL,
    "measure" "RatingMeasure" NOT NULL,
    "score" SMALLINT NOT NULL,

    CONSTRAINT "RatingScore_pkey" PRIMARY KEY ("ratingId","measure")
);

-- CreateTable
CREATE TABLE "PublicScore" (
    "accountId" UUID NOT NULL,
    "overall" DECIMAL(3,2),
    "workerScore" DECIMAL(3,2),
    "posterScore" DECIMAL(3,2),

    CONSTRAINT "PublicScore_pkey" PRIMARY KEY ("accountId")
);

-- CreateTable
CREATE TABLE "ScoreMark" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "kind" "ScoreMarkKind" NOT NULL,
    "reason" TEXT NOT NULL,
    "disputeId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ScoreMark_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PortfolioItem" (
    "id" UUID NOT NULL,
    "workerId" UUID NOT NULL,
    "questId" UUID NOT NULL,
    "fileId" UUID NOT NULL,
    "jobTitle" TEXT NOT NULL,
    "town" TEXT NOT NULL,
    "score" DECIMAL(3,2),
    "showcase" BOOLEAN NOT NULL DEFAULT true,
    "posterDontShowcase" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "PortfolioItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QuestRepeat" (
    "id" UUID NOT NULL,
    "posterId" UUID NOT NULL,
    "rule" "RepeatRule" NOT NULL,
    "endedAt" TIMESTAMPTZ(3),

    CONSTRAINT "QuestRepeat_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Regular" (
    "id" UUID NOT NULL,
    "repeatId" UUID NOT NULL,
    "workerId" UUID NOT NULL,
    "position" SMALLINT NOT NULL,
    "endedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Regular_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RegularVisit" (
    "id" UUID NOT NULL,
    "regularId" UUID NOT NULL,
    "date" DATE NOT NULL,
    "questId" UUID,
    "answer" "VisitAnswer" NOT NULL DEFAULT 'waiting',
    "passNote" VARCHAR(160),
    "skippedAt" TIMESTAMPTZ(3),

    CONSTRAINT "RegularVisit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Favorite" (
    "accountId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Favorite_pkey" PRIMARY KEY ("accountId","personId")
);

-- CreateTable
CREATE TABLE "BlockedPerson" (
    "blockerId" UUID NOT NULL,
    "blockedId" UUID NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BlockedPerson_pkey" PRIMARY KEY ("blockerId","blockedId")
);

-- CreateTable
CREATE TABLE "SharedHistory" (
    "firstId" UUID NOT NULL,
    "secondId" UUID NOT NULL,
    "jobsDone" INTEGER NOT NULL,
    "lastJobAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "SharedHistory_pkey" PRIMARY KEY ("firstId","secondId")
);

-- CreateTable
CREATE TABLE "Report" (
    "id" UUID NOT NULL,
    "fromId" UUID NOT NULL,
    "questId" UUID,
    "personId" UUID,
    "disputeId" UUID,
    "reason" "ReportReason" NOT NULL,
    "whatHappened" TEXT NOT NULL,
    "note" TEXT,
    "wish" TEXT,
    "photoFileId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Report_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Dispute" (
    "id" UUID NOT NULL,
    "questId" UUID NOT NULL,
    "status" "DisputeStatus" NOT NULL,
    "openedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fixReason" TEXT,
    "fixNote" TEXT,
    "outcome" "DisputeOutcome",
    "splitWorkerCents" INTEGER,
    "strike" "StrikeChoice",
    "strikeReason" TEXT,
    "decisionReason" TEXT,
    "decidedAt" TIMESTAMPTZ(3),
    "decidingAdminId" UUID,
    "appealedAt" TIMESTAMPTZ(3),
    "appealedById" UUID,
    "appealReason" TEXT,
    "appealFileId" UUID,
    "appealAdminId" UUID,
    "finishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "Dispute_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DisputeEvidence" (
    "id" UUID NOT NULL,
    "disputeId" UUID NOT NULL,
    "authorId" UUID NOT NULL,
    "note" TEXT,
    "fileId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DisputeEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DisputeAdminEntry" (
    "id" UUID NOT NULL,
    "disputeId" UUID NOT NULL,
    "adminId" UUID NOT NULL,
    "kind" "AdminEntryKind" NOT NULL,
    "text" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DisputeAdminEntry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Notification" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "questId" UUID,
    "kind" TEXT NOT NULL,
    "newestLine" TEXT NOT NULL,
    "readAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Notification_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SafetyAlert" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "questId" UUID,
    "kind" "SafetyAlertKind" NOT NULL,
    "contactNotifiedAt" TIMESTAMPTZ(3),
    "posterNotifiedAt" TIMESTAMPTZ(3),
    "checkInMinutes" INTEGER,
    "checkInDueAt" TIMESTAMPTZ(3),
    "missedCheckInAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMPTZ(3),

    CONSTRAINT "SafetyAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OfflineArea" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "south" DOUBLE PRECISION NOT NULL,
    "west" DOUBLE PRECISION NOT NULL,
    "north" DOUBLE PRECISION NOT NULL,
    "east" DOUBLE PRECISION NOT NULL,
    "downloadedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OfflineArea_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DataExport" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "kind" "ExportKind" NOT NULL,
    "status" "ExportStatus" NOT NULL DEFAULT 'queued',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMPTZ(3),

    CONSTRAINT "DataExport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "StateRule" (
    "state" CHAR(2) NOT NULL,
    "recordingConsent" "RecordingConsent" NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "StateRule_pkey" PRIMARY KEY ("state")
);

-- CreateTable
CREATE TABLE "ProviderSwitch" (
    "slot" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ProviderSwitch_pkey" PRIMARY KEY ("slot")
);

-- CreateIndex
CREATE UNIQUE INDEX "Profile_phone_key" ON "Profile"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "Profile_stripeCustomerId_key" ON "Profile"("stripeCustomerId");

-- CreateIndex
CREATE UNIQUE INDEX "Profile_stripeConnectedAccountId_key" ON "Profile"("stripeConnectedAccountId");

-- CreateIndex
CREATE INDEX "LoginCode_phone_createdAt_idx" ON "LoginCode"("phone", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");

-- CreateIndex
CREATE INDEX "Session_accountId_idx" ON "Session"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "BackgroundCheck_reportRef_key" ON "BackgroundCheck"("reportRef");

-- CreateIndex
CREATE INDEX "BackgroundCheck_accountId_idx" ON "BackgroundCheck"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "WaitlistEntry_phone_key" ON "WaitlistEntry"("phone");

-- CreateIndex
CREATE INDEX "Quest_status_latitude_longitude_idx" ON "Quest"("status", "latitude", "longitude");

-- CreateIndex
CREATE INDEX "Quest_hiredWorkerId_status_idx" ON "Quest"("hiredWorkerId", "status");

-- CreateIndex
CREATE INDEX "Quest_repeatId_startsAt_idx" ON "Quest"("repeatId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "Quest_posterId_postKey_key" ON "Quest"("posterId", "postKey");

-- CreateIndex
CREATE INDEX "SavedQuest_questId_idx" ON "SavedQuest"("questId");

-- CreateIndex
CREATE INDEX "Offer_workerId_status_idx" ON "Offer"("workerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Offer_questId_workerId_key" ON "Offer"("questId", "workerId");

-- CreateIndex
CREATE INDEX "Claim_workerId_idx" ON "Claim"("workerId");

-- CreateIndex
CREATE INDEX "Shift_questId_startedAt_idx" ON "Shift"("questId", "startedAt");

-- CreateIndex
CREATE INDEX "Shift_workerId_idx" ON "Shift"("workerId");

-- CreateIndex
CREATE UNIQUE INDEX "StoredFile_storageKey_key" ON "StoredFile"("storageKey");

-- CreateIndex
CREATE INDEX "StoredFile_ownerId_idx" ON "StoredFile"("ownerId");

-- CreateIndex
CREATE INDEX "StoredFile_questId_idx" ON "StoredFile"("questId");

-- CreateIndex
CREATE UNIQUE INDEX "Proof_fileId_key" ON "Proof"("fileId");

-- CreateIndex
CREATE INDEX "Proof_questId_idx" ON "Proof"("questId");

-- CreateIndex
CREATE UNIQUE INDEX "MaterialsItem_photoFileId_key" ON "MaterialsItem"("photoFileId");

-- CreateIndex
CREATE UNIQUE INDEX "MaterialsItem_receiptFileId_key" ON "MaterialsItem"("receiptFileId");

-- CreateIndex
CREATE INDEX "MaterialsItem_questId_idx" ON "MaterialsItem"("questId");

-- CreateIndex
CREATE UNIQUE INDEX "ExtraWork_newQuestId_key" ON "ExtraWork"("newQuestId");

-- CreateIndex
CREATE INDEX "ExtraWork_questId_idx" ON "ExtraWork"("questId");

-- CreateIndex
CREATE INDEX "Chat_posterId_idx" ON "Chat"("posterId");

-- CreateIndex
CREATE INDEX "Chat_workerId_idx" ON "Chat"("workerId");

-- CreateIndex
CREATE UNIQUE INDEX "Chat_questId_workerId_key" ON "Chat"("questId", "workerId");

-- CreateIndex
CREATE UNIQUE INDEX "Chat_repeatId_workerId_key" ON "Chat"("repeatId", "workerId");

-- CreateIndex
CREATE INDEX "ChatMessage_chatId_sentAt_idx" ON "ChatMessage"("chatId", "sentAt");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_questId_key" ON "Payment"("questId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_stripePaymentId_key" ON "Payment"("stripePaymentId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_stripeTipPaymentId_key" ON "Payment"("stripeTipPaymentId");

-- CreateIndex
CREATE INDEX "Payment_status_holdExpiresAt_idx" ON "Payment"("status", "holdExpiresAt");

-- CreateIndex
CREATE INDEX "Rating_toId_idx" ON "Rating"("toId");

-- CreateIndex
CREATE UNIQUE INDEX "Rating_questId_fromId_key" ON "Rating"("questId", "fromId");

-- CreateIndex
CREATE INDEX "ScoreMark_accountId_idx" ON "ScoreMark"("accountId");

-- CreateIndex
CREATE UNIQUE INDEX "PortfolioItem_fileId_key" ON "PortfolioItem"("fileId");

-- CreateIndex
CREATE INDEX "PortfolioItem_workerId_idx" ON "PortfolioItem"("workerId");

-- CreateIndex
CREATE INDEX "PortfolioItem_questId_idx" ON "PortfolioItem"("questId");

-- CreateIndex
CREATE INDEX "QuestRepeat_posterId_idx" ON "QuestRepeat"("posterId");

-- CreateIndex
CREATE INDEX "Regular_workerId_idx" ON "Regular"("workerId");

-- CreateIndex
CREATE UNIQUE INDEX "Regular_repeatId_workerId_key" ON "Regular"("repeatId", "workerId");

-- CreateIndex
CREATE INDEX "RegularVisit_questId_idx" ON "RegularVisit"("questId");

-- CreateIndex
CREATE UNIQUE INDEX "RegularVisit_regularId_date_key" ON "RegularVisit"("regularId", "date");

-- CreateIndex
CREATE INDEX "Favorite_personId_idx" ON "Favorite"("personId");

-- CreateIndex
CREATE INDEX "BlockedPerson_blockedId_idx" ON "BlockedPerson"("blockedId");

-- CreateIndex
CREATE INDEX "SharedHistory_secondId_idx" ON "SharedHistory"("secondId");

-- CreateIndex
CREATE UNIQUE INDEX "Report_photoFileId_key" ON "Report"("photoFileId");

-- CreateIndex
CREATE INDEX "Report_fromId_idx" ON "Report"("fromId");

-- CreateIndex
CREATE INDEX "Report_questId_idx" ON "Report"("questId");

-- CreateIndex
CREATE INDEX "Report_personId_idx" ON "Report"("personId");

-- CreateIndex
CREATE INDEX "Report_disputeId_idx" ON "Report"("disputeId");

-- CreateIndex
CREATE UNIQUE INDEX "Dispute_appealFileId_key" ON "Dispute"("appealFileId");

-- CreateIndex
CREATE INDEX "Dispute_questId_idx" ON "Dispute"("questId");

-- CreateIndex
CREATE INDEX "Dispute_status_openedAt_idx" ON "Dispute"("status", "openedAt");

-- CreateIndex
CREATE UNIQUE INDEX "DisputeEvidence_fileId_key" ON "DisputeEvidence"("fileId");

-- CreateIndex
CREATE INDEX "DisputeEvidence_disputeId_createdAt_idx" ON "DisputeEvidence"("disputeId", "createdAt");

-- CreateIndex
CREATE INDEX "DisputeAdminEntry_disputeId_createdAt_idx" ON "DisputeAdminEntry"("disputeId", "createdAt");

-- CreateIndex
CREATE INDEX "Notification_accountId_createdAt_idx" ON "Notification"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "SafetyAlert_accountId_idx" ON "SafetyAlert"("accountId");

-- CreateIndex
CREATE INDEX "SafetyAlert_closedAt_checkInDueAt_idx" ON "SafetyAlert"("closedAt", "checkInDueAt");

-- CreateIndex
CREATE INDEX "OfflineArea_accountId_idx" ON "OfflineArea"("accountId");

-- CreateIndex
CREATE INDEX "DataExport_accountId_idx" ON "DataExport"("accountId");

-- AddForeignKey
ALTER TABLE "Profile" ADD CONSTRAINT "Profile_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Session" ADD CONSTRAINT "Session_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BackgroundCheck" ADD CONSTRAINT "BackgroundCheck_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quest" ADD CONSTRAINT "Quest_posterId_fkey" FOREIGN KEY ("posterId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quest" ADD CONSTRAINT "Quest_directedToId_fkey" FOREIGN KEY ("directedToId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quest" ADD CONSTRAINT "Quest_repeatId_fkey" FOREIGN KEY ("repeatId") REFERENCES "QuestRepeat"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quest" ADD CONSTRAINT "Quest_hiredWorkerId_fkey" FOREIGN KEY ("hiredWorkerId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Quest" ADD CONSTRAINT "Quest_canceledById_fkey" FOREIGN KEY ("canceledById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestTool" ADD CONSTRAINT "QuestTool_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedQuest" ADD CONSTRAINT "SavedQuest_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SavedQuest" ADD CONSTRAINT "SavedQuest_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Offer" ADD CONSTRAINT "Offer_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Claim" ADD CONSTRAINT "Claim_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shift" ADD CONSTRAINT "Shift_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "StoredFile" ADD CONSTRAINT "StoredFile_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proof" ADD CONSTRAINT "Proof_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Proof" ADD CONSTRAINT "Proof_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialsItem" ADD CONSTRAINT "MaterialsItem_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialsItem" ADD CONSTRAINT "MaterialsItem_photoFileId_fkey" FOREIGN KEY ("photoFileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialsItem" ADD CONSTRAINT "MaterialsItem_receiptFileId_fkey" FOREIGN KEY ("receiptFileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtraWork" ADD CONSTRAINT "ExtraWork_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtraWork" ADD CONSTRAINT "ExtraWork_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExtraWork" ADD CONSTRAINT "ExtraWork_newQuestId_fkey" FOREIGN KEY ("newQuestId") REFERENCES "Quest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Chat" ADD CONSTRAINT "Chat_posterId_fkey" FOREIGN KEY ("posterId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Chat" ADD CONSTRAINT "Chat_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Chat" ADD CONSTRAINT "Chat_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Chat" ADD CONSTRAINT "Chat_repeatId_fkey" FOREIGN KEY ("repeatId") REFERENCES "QuestRepeat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "Chat"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Rating" ADD CONSTRAINT "Rating_toId_fkey" FOREIGN KEY ("toId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RatingScore" ADD CONSTRAINT "RatingScore_ratingId_fkey" FOREIGN KEY ("ratingId") REFERENCES "Rating"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PublicScore" ADD CONSTRAINT "PublicScore_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreMark" ADD CONSTRAINT "ScoreMark_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScoreMark" ADD CONSTRAINT "ScoreMark_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "Dispute"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortfolioItem" ADD CONSTRAINT "PortfolioItem_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortfolioItem" ADD CONSTRAINT "PortfolioItem_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortfolioItem" ADD CONSTRAINT "PortfolioItem_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QuestRepeat" ADD CONSTRAINT "QuestRepeat_posterId_fkey" FOREIGN KEY ("posterId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Regular" ADD CONSTRAINT "Regular_repeatId_fkey" FOREIGN KEY ("repeatId") REFERENCES "QuestRepeat"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Regular" ADD CONSTRAINT "Regular_workerId_fkey" FOREIGN KEY ("workerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegularVisit" ADD CONSTRAINT "RegularVisit_regularId_fkey" FOREIGN KEY ("regularId") REFERENCES "Regular"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RegularVisit" ADD CONSTRAINT "RegularVisit_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BlockedPerson" ADD CONSTRAINT "BlockedPerson_blockerId_fkey" FOREIGN KEY ("blockerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BlockedPerson" ADD CONSTRAINT "BlockedPerson_blockedId_fkey" FOREIGN KEY ("blockedId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SharedHistory" ADD CONSTRAINT "SharedHistory_firstId_fkey" FOREIGN KEY ("firstId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SharedHistory" ADD CONSTRAINT "SharedHistory_secondId_fkey" FOREIGN KEY ("secondId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_fromId_fkey" FOREIGN KEY ("fromId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_personId_fkey" FOREIGN KEY ("personId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "Dispute"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Report" ADD CONSTRAINT "Report_photoFileId_fkey" FOREIGN KEY ("photoFileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_decidingAdminId_fkey" FOREIGN KEY ("decidingAdminId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_appealedById_fkey" FOREIGN KEY ("appealedById") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_appealFileId_fkey" FOREIGN KEY ("appealFileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Dispute" ADD CONSTRAINT "Dispute_appealAdminId_fkey" FOREIGN KEY ("appealAdminId") REFERENCES "Account"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeEvidence" ADD CONSTRAINT "DisputeEvidence_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "Dispute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeEvidence" ADD CONSTRAINT "DisputeEvidence_authorId_fkey" FOREIGN KEY ("authorId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeEvidence" ADD CONSTRAINT "DisputeEvidence_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "StoredFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeAdminEntry" ADD CONSTRAINT "DisputeAdminEntry_disputeId_fkey" FOREIGN KEY ("disputeId") REFERENCES "Dispute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DisputeAdminEntry" ADD CONSTRAINT "DisputeAdminEntry_adminId_fkey" FOREIGN KEY ("adminId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Notification" ADD CONSTRAINT "Notification_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SafetyAlert" ADD CONSTRAINT "SafetyAlert_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SafetyAlert" ADD CONSTRAINT "SafetyAlert_questId_fkey" FOREIGN KEY ("questId") REFERENCES "Quest"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OfflineArea" ADD CONSTRAINT "OfflineArea_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DataExport" ADD CONSTRAINT "DataExport_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules the schema file cannot hold. Prisma leaves CHECK constraints alone in later migrations.

ALTER TABLE "Quest"
  ADD CONSTRAINT "Quest_pay_matches_kind" CHECK (
    ("kind" = 'paid' AND "payCents" IS NOT NULL AND "payCents" > 0 AND "payUnit" IS NOT NULL)
    OR ("kind" = 'help' AND "payCents" IS NULL AND "payUnit" IS NULL)),
  ADD CONSTRAINT "Quest_ends_after_start" CHECK ("endsAt" > "startsAt"),
  ADD CONSTRAINT "Quest_real_place" CHECK ("latitude" BETWEEN -90 AND 90 AND "longitude" BETWEEN -180 AND 180),
  ADD CONSTRAINT "Quest_claiming_needs_range" CHECK (
    NOT "claimingAllowed"
    OR ("hiringMode" = 'first_come' AND "claimRangeMinutes" IS NOT NULL AND "claimRangeMinutes" > 0)),
  ADD CONSTRAINT "Quest_poster_is_not_worker" CHECK ("hiredWorkerId" <> "posterId");

ALTER TABLE "Offer" ADD CONSTRAINT "Offer_amount_positive" CHECK ("amountCents" > 0);

ALTER TABLE "Shift" ADD CONSTRAINT "Shift_ends_after_start" CHECK ("endedAt" >= "startedAt");

ALTER TABLE "Proof"
  ADD CONSTRAINT "Proof_has_content" CHECK (
    ("kind" = 'note' AND "note" IS NOT NULL) OR ("kind" <> 'note' AND "fileId" IS NOT NULL));

ALTER TABLE "MaterialsItem"
  ADD CONSTRAINT "MaterialsItem_amounts_not_negative" CHECK ("amountCents" >= 0 AND "counterCents" >= 0),
  ADD CONSTRAINT "MaterialsItem_receipt_has_photo" CHECK ("kind" <> 'receipt' OR "receiptFileId" IS NOT NULL);

ALTER TABLE "ExtraWork" ADD CONSTRAINT "ExtraWork_pay_not_negative" CHECK ("addedPayCents" >= 0);

ALTER TABLE "Chat" ADD CONSTRAINT "Chat_quest_or_repeat" CHECK (num_nonnulls("questId", "repeatId") = 1);

ALTER TABLE "Payment"
  ADD CONSTRAINT "Payment_amounts_not_negative" CHECK (
    "laborCents" >= 0 AND "materialsCents" >= 0 AND "tipCents" >= 0
    AND "feeCents" >= 0 AND "instantPayoutFeeCents" >= 0);

ALTER TABLE "BackgroundCheck" ADD CONSTRAINT "BackgroundCheck_fee_not_negative" CHECK ("feeCents" >= 0);

ALTER TABLE "Rating" ADD CONSTRAINT "Rating_not_self" CHECK ("fromId" <> "toId");

ALTER TABLE "RatingScore" ADD CONSTRAINT "RatingScore_one_to_five" CHECK ("score" BETWEEN 1 AND 5);

ALTER TABLE "Regular" ADD CONSTRAINT "Regular_position_not_negative" CHECK ("position" >= 0);

ALTER TABLE "Favorite" ADD CONSTRAINT "Favorite_not_self" CHECK ("accountId" <> "personId");

ALTER TABLE "BlockedPerson" ADD CONSTRAINT "BlockedPerson_not_self" CHECK ("blockerId" <> "blockedId");

ALTER TABLE "SharedHistory" ADD CONSTRAINT "SharedHistory_pair_in_order" CHECK ("firstId" < "secondId");

ALTER TABLE "Report" ADD CONSTRAINT "Report_about_something" CHECK (num_nonnulls("questId", "personId") >= 1);

ALTER TABLE "Dispute"
  ADD CONSTRAINT "Dispute_split_has_amount" CHECK (
    ("outcome" IS NOT DISTINCT FROM 'split') = ("splitWorkerCents" IS NOT NULL)),
  ADD CONSTRAINT "Dispute_split_not_negative" CHECK ("splitWorkerCents" >= 0),
  ADD CONSTRAINT "Dispute_decision_is_whole" CHECK (
    num_nulls("outcome", "strike", "strikeReason", "decisionReason", "decidedAt", "decidingAdminId") IN (0, 6)),
  ADD CONSTRAINT "Dispute_appeal_has_new_admin" CHECK ("appealAdminId" <> "decidingAdminId");

ALTER TABLE "DisputeEvidence" ADD CONSTRAINT "DisputeEvidence_has_content" CHECK (num_nonnulls("note", "fileId") >= 1);

ALTER TABLE "SafetyAlert"
  ADD CONSTRAINT "SafetyAlert_panic_stays_silent" CHECK ("kind" <> 'silent_panic' OR "posterNotifiedAt" IS NULL);
