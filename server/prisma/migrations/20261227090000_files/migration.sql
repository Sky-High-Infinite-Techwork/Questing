-- AlterTable
ALTER TABLE "StoredFile" ADD COLUMN     "arrivedAt" TIMESTAMPTZ(3),
ADD COLUMN     "usedAt" TIMESTAMPTZ(3);

-- CreateTable
CREATE TABLE "StandInFile" (
    "key" TEXT NOT NULL,
    "linkSecret" BYTEA NOT NULL,
    "contentType" TEXT NOT NULL,
    "content" BYTEA,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StandInFile_pkey" PRIMARY KEY ("key")
);

-- Rules that the types above cannot hold.
ALTER TABLE "StoredFile"
  -- A file the server never checked may still hold hidden details, so nothing can use it.
  ADD CONSTRAINT "StoredFile_used_was_checked" CHECK ("usedAt" IS NULL OR "arrivedAt" IS NOT NULL);
