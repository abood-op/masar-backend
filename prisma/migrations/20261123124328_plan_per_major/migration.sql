/*
  Warnings:

  - You are about to drop the column `type` on the `courses` table. All the data in the column will be lost.
  - The primary key for the `prerequisites` table will be changed. If it partially fails, the table could be left without primary key constraint.
  - Added the required column `major_id` to the `prerequisites` table without a default value. This is not possible if the table is not empty.

*/
-- DropForeignKey
ALTER TABLE "prerequisites" DROP CONSTRAINT "prerequisites_course_id_fkey";

-- DropForeignKey
ALTER TABLE "prerequisites" DROP CONSTRAINT "prerequisites_prerequisite_id_fkey";

-- AlterTable
ALTER TABLE "courses" DROP COLUMN "type";

-- AlterTable
ALTER TABLE "prerequisites" DROP CONSTRAINT "prerequisites_pkey",
ADD COLUMN     "major_id" INTEGER NOT NULL,
ADD CONSTRAINT "prerequisites_pkey" PRIMARY KEY ("major_id", "course_id", "prerequisite_id");

-- CreateTable
CREATE TABLE "study_plan_courses" (
    "id" SERIAL NOT NULL,
    "major_id" INTEGER NOT NULL,
    "course_id" INTEGER NOT NULL,
    "type" "CourseType" NOT NULL,
    "year" INTEGER NOT NULL,
    "term" INTEGER NOT NULL,

    CONSTRAINT "study_plan_courses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "study_plan_courses_major_id_course_id_key" ON "study_plan_courses"("major_id", "course_id");

-- AddForeignKey
ALTER TABLE "study_plan_courses" ADD CONSTRAINT "study_plan_courses_major_id_fkey" FOREIGN KEY ("major_id") REFERENCES "majors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "study_plan_courses" ADD CONSTRAINT "study_plan_courses_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prerequisites" ADD CONSTRAINT "prerequisites_major_id_course_id_fkey" FOREIGN KEY ("major_id", "course_id") REFERENCES "study_plan_courses"("major_id", "course_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prerequisites" ADD CONSTRAINT "prerequisites_major_id_prerequisite_id_fkey" FOREIGN KEY ("major_id", "prerequisite_id") REFERENCES "study_plan_courses"("major_id", "course_id") ON DELETE CASCADE ON UPDATE CASCADE;
