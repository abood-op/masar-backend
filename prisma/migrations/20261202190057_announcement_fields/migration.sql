/*
  Warnings:

  - Added the required column `updated_at` to the `announcements` table without a default value. This is not possible if the table is not empty.

*/
-- DropIndex
DROP INDEX "announcements_created_at_idx";

-- AlterTable
ALTER TABLE "announcements" ADD COLUMN     "is_pinned" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "link" TEXT,
ADD COLUMN     "link_label" TEXT,
ADD COLUMN     "location" TEXT,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL;

-- CreateIndex
CREATE INDEX "announcements_is_pinned_created_at_idx" ON "announcements"("is_pinned", "created_at");
