-- A new type is needed because Postgres can't use a value in the same step that adds it.
ALTER TYPE "ColorMode" RENAME TO "ColorMode_old";
CREATE TYPE "ColorMode" AS ENUM ('light', 'dark', 'auto');

ALTER TABLE "Profile"
  ALTER COLUMN "colorMode" DROP DEFAULT,
  ALTER COLUMN "colorMode" TYPE "ColorMode" USING "colorMode"::text::"ColorMode",
  ALTER COLUMN "colorMode" SET DEFAULT 'auto';

DROP TYPE "ColorMode_old";
