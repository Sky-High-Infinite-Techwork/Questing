-- AlterTable
ALTER TABLE "Quest" ADD COLUMN     "headStartFrom" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- A quest from before this column counts its head start from when it was posted.
UPDATE "Quest" SET "headStartFrom" = "createdAt";
