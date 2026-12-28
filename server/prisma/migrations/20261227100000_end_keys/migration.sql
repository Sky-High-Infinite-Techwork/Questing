-- AlterTable
ALTER TABLE "Session" ADD COLUMN     "endKeyHash" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Session_endKeyHash_key" ON "Session"("endKeyHash");
