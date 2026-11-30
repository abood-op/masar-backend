/*
  Warnings:

  - You are about to drop the column `term` on the `study_plan_courses` table. All the data in the column will be lost.
  - You are about to drop the column `year` on the `study_plan_courses` table. All the data in the column will be lost.

*/
-- CreateEnum
CREATE TYPE "GradeType" AS ENUM ('NUMERIC', 'PASS_FAIL');

-- AlterTable
ALTER TABLE "courses" ADD COLUMN     "grade_type" "GradeType" NOT NULL DEFAULT 'NUMERIC';

-- AlterTable
ALTER TABLE "prerequisites" ADD COLUMN     "can_be_concurrent" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "study_plan_courses" DROP COLUMN "term",
DROP COLUMN "year",
ADD COLUMN     "min_completed_hours" INTEGER;

-- CreateIndex
CREATE INDEX "study_plan_courses_course_id_idx" ON "study_plan_courses"("course_id");
