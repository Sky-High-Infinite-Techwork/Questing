BEGIN;
-- CreateEnum
CREATE TYPE "CardMovePhase" AS ENUM ('authorizing', 'release_old', 'release_replacement');

-- AlterTable
ALTER TABLE "Quest" ADD COLUMN     "holdTurn" TEXT;

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "cardId" UUID,
ADD COLUMN     "cardOwnerId" UUID,
ADD COLUMN     "revision" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "SavedCard" (
    "id" UUID NOT NULL,
    "ownerId" UUID NOT NULL,
    "providerRef" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "lastFour" TEXT NOT NULL,
    "expiryMonth" INTEGER NOT NULL,
    "expiryYear" INTEGER NOT NULL,
    "isMain" BOOLEAN NOT NULL DEFAULT false,
    "removalRequestId" UUID,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedCard_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CardMove" (
    "ownerId" UUID NOT NULL,
    "requestId" UUID NOT NULL,
    "questId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "amountCents" INTEGER NOT NULL,
    "oldCardId" UUID NOT NULL,
    "newCardId" UUID NOT NULL,
    "oldHoldId" TEXT NOT NULL,
    "newHoldId" TEXT,
    "phase" "CardMovePhase" NOT NULL DEFAULT 'authorizing',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CardMove_pkey" PRIMARY KEY ("ownerId","requestId")
);

-- CreateIndex
CREATE UNIQUE INDEX "SavedCard_ownerId_providerRef_key" ON "SavedCard"("ownerId", "providerRef");

-- CreateIndex
CREATE UNIQUE INDEX "SavedCard_id_ownerId_key" ON "SavedCard"("id", "ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "CardMove_questId_key" ON "CardMove"("questId");

-- CreateIndex
CREATE INDEX "CardMove_oldCardId_idx" ON "CardMove"("oldCardId");

-- CreateIndex
CREATE INDEX "CardMove_newCardId_idx" ON "CardMove"("newCardId");

-- CreateIndex
CREATE UNIQUE INDEX "Quest_id_posterId_key" ON "Quest"("id", "posterId");

-- CreateIndex
CREATE INDEX "Payment_cardId_idx" ON "Payment"("cardId");

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_cardId_cardOwnerId_fkey" FOREIGN KEY ("cardId", "cardOwnerId") REFERENCES "SavedCard"("id", "ownerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_questId_cardOwnerId_fkey" FOREIGN KEY ("questId", "cardOwnerId") REFERENCES "Quest"("id", "posterId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "SavedCard" ADD CONSTRAINT "SavedCard_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CardMove" ADD CONSTRAINT "CardMove_questId_ownerId_fkey" FOREIGN KEY ("questId", "ownerId") REFERENCES "Quest"("id", "posterId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CardMove" ADD CONSTRAINT "CardMove_oldCardId_ownerId_fkey" FOREIGN KEY ("oldCardId", "ownerId") REFERENCES "SavedCard"("id", "ownerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "CardMove" ADD CONSTRAINT "CardMove_newCardId_ownerId_fkey" FOREIGN KEY ("newCardId", "ownerId") REFERENCES "SavedCard"("id", "ownerId") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- A nullable composite foreign key alone would allow a missing owner.
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_card_pair"
  CHECK (("cardId" IS NULL) = ("cardOwnerId" IS NULL) AND revision >= 0);

CREATE UNIQUE INDEX "SavedCard_one_main" ON "SavedCard" ("ownerId") WHERE "isMain";
ALTER TABLE "SavedCard" ADD CONSTRAINT "SavedCard_display"
  CHECK ("lastFour" ~ '^[0-9]{4}$' AND "expiryMonth" BETWEEN 1 AND 12
    AND "expiryYear" BETWEEN 1000 AND 9999 AND brand ~ '^[A-Za-z][A-Za-z .-]{0,39}$'
    AND "providerRef" ~ '^[A-Za-z][A-Za-z0-9_-]{0,199}$');

ALTER TABLE "CardMove" ADD CONSTRAINT "CardMove_selection"
  CHECK ("oldCardId" <> "newCardId" AND revision >= 0 AND "amountCents" > 0
    AND length(trim("oldHoldId")) > 0
    AND ("newHoldId" IS NULL OR (length(trim("newHoldId")) > 0 AND "newHoldId" <> "oldHoldId"))
    AND (phase = 'authorizing' OR "newHoldId" IS NOT NULL));

COMMIT;
