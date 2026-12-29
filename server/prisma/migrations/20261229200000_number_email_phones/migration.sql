-- AlterTable
ALTER TABLE "LoginCode" ADD COLUMN     "accountId" UUID;

-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "phoneModel" TEXT,
ADD COLUMN     "town" TEXT;

-- CreateTable
CREATE TABLE "NumberChange" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "oldPhone" TEXT NOT NULL,
    "changedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NumberChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailLink" (
    "id" UUID NOT NULL,
    "accountId" UUID NOT NULL,
    "address" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "confirmedAt" TIMESTAMPTZ(3),
    "endedAt" TIMESTAMPTZ(3),

    CONSTRAINT "EmailLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NumberChange_accountId_changedAt_idx" ON "NumberChange"("accountId", "changedAt");

-- CreateIndex
CREATE INDEX "NumberChange_changedAt_idx" ON "NumberChange"("changedAt");

-- CreateIndex
CREATE UNIQUE INDEX "EmailLink_tokenHash_key" ON "EmailLink"("tokenHash");

-- CreateIndex
CREATE INDEX "EmailLink_accountId_createdAt_idx" ON "EmailLink"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "EmailLink_address_createdAt_idx" ON "EmailLink"("address", "createdAt");

-- CreateIndex
CREATE INDEX "LoginCode_accountId_createdAt_idx" ON "LoginCode"("accountId", "createdAt");

-- AddForeignKey
ALTER TABLE "LoginCode" ADD CONSTRAINT "LoginCode_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NumberChange" ADD CONSTRAINT "NumberChange_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailLink" ADD CONSTRAINT "EmailLink_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "Account"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules that the types above cannot hold.
-- One email waits at a time for an account, so an older link can never confirm its address.
CREATE UNIQUE INDEX "EmailLink_one_waiting" ON "EmailLink"("accountId")
  WHERE "confirmedAt" IS NULL AND "endedAt" IS NULL;
