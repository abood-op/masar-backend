-- CreateEnum
CREATE TYPE "CourseKind" AS ENUM ('LECTURE', 'LAB', 'FIELD_TRAINING', 'GRADUATION_PROJECT');

-- CreateEnum
CREATE TYPE "CourseRoomType" AS ENUM ('CLASSROOM', 'LAB', 'BOTH', 'ONLINE', 'NO_ROOM');

-- CreateEnum
CREATE TYPE "OutsideDepartment" AS ENUM ('LANGUAGES', 'SCIENCE', 'ENGINEERING');

-- CreateEnum
CREATE TYPE "OptimizerKind" AS ENUM ('COLLEGE', 'EXAM', 'STUDENT');

-- CreateEnum
CREATE TYPE "AiRunStatus" AS ENUM ('RUNNING', 'SUCCEEDED', 'FAILED');

-- AlterTable
ALTER TABLE "courses" ADD COLUMN     "kind" "CourseKind" NOT NULL DEFAULT 'LECTURE',
ADD COLUMN     "outside_department" "OutsideDepartment",
ADD COLUMN     "room_type" "CourseRoomType",
ADD COLUMN     "scheduled_by_college" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "majors" ADD COLUMN     "major_elective_credits" INTEGER NOT NULL DEFAULT 9,
ADD COLUMN     "plan_year" INTEGER NOT NULL DEFAULT 2026,
ADD COLUMN     "university_elective_credits" INTEGER NOT NULL DEFAULT 9;

-- AlterTable
ALTER TABLE "rooms" ADD COLUMN     "is_external" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "sections" ADD COLUMN     "max_students" INTEGER,
ALTER COLUMN "room_id" DROP NOT NULL,
ALTER COLUMN "start_time" DROP NOT NULL,
ALTER COLUMN "end_time" DROP NOT NULL;

-- CreateTable
CREATE TABLE "course_offerings" (
    "id" SERIAL NOT NULL,
    "semester_id" INTEGER NOT NULL,
    "course_id" INTEGER NOT NULL,
    "offered" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "course_offerings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "college_rules" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "minimum_section_fill_percent" INTEGER NOT NULL DEFAULT 20,
    "minimum_course_fill_percent" INTEGER NOT NULL DEFAULT 0,
    "extra_only_after_base_full" BOOLEAN NOT NULL DEFAULT true,
    "extra_shared_evenly" BOOLEAN NOT NULL DEFAULT true,
    "students_may_miss_courses" BOOLEAN NOT NULL DEFAULT false,
    "sections_may_have_no_teacher" BOOLEAN NOT NULL DEFAULT false,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "college_rules_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "optimizer_limits" (
    "kind" "OptimizerKind" NOT NULL,
    "cores" INTEGER NOT NULL,
    "ram_mb" INTEGER,
    "time_limit_seconds" INTEGER NOT NULL,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "optimizer_limits_pkey" PRIMARY KEY ("kind")
);

-- CreateTable
CREATE TABLE "ai_runs" (
    "id" SERIAL NOT NULL,
    "kind" "OptimizerKind" NOT NULL DEFAULT 'COLLEGE',
    "semester_id" INTEGER NOT NULL,
    "status" "AiRunStatus" NOT NULL DEFAULT 'RUNNING',
    "started_by_id" INTEGER,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMP(3),
    "limits" JSONB NOT NULL,
    "rules" JSONB NOT NULL,
    "exit_code" INTEGER,
    "error" TEXT,
    "summary" JSONB,
    "stdout" TEXT,
    "stderr" TEXT,

    CONSTRAINT "ai_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "course_offerings_semester_id_course_id_key" ON "course_offerings"("semester_id", "course_id");

-- CreateIndex
CREATE INDEX "ai_runs_semester_id_started_at_idx" ON "ai_runs"("semester_id", "started_at");

-- CreateIndex
CREATE INDEX "ai_runs_status_idx" ON "ai_runs"("status");

-- AddForeignKey
ALTER TABLE "course_offerings" ADD CONSTRAINT "course_offerings_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "course_offerings" ADD CONSTRAINT "course_offerings_course_id_fkey" FOREIGN KEY ("course_id") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_runs" ADD CONSTRAINT "ai_runs_started_by_id_fkey" FOREIGN KEY ("started_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
