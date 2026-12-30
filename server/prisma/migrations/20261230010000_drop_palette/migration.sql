-- Harbor is the only theme now, so nobody's choice of theme is kept. Everyone sees Harbor.

-- AlterTable
ALTER TABLE "Profile" DROP COLUMN "palette";

-- DropEnum
DROP TYPE "Palette";
