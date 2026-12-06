-- CreateTable
CREATE TABLE "instructor_office_hours" (
    "id" SERIAL NOT NULL,
    "instructor_id" INTEGER NOT NULL,
    "semester_id" INTEGER NOT NULL,
    "day_of_week" INTEGER NOT NULL,
    "start_time" TIME(0) NOT NULL,
    "end_time" TIME(0) NOT NULL,

    CONSTRAINT "instructor_office_hours_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "instructor_office_hours_instructor_id_semester_id_idx" ON "instructor_office_hours"("instructor_id", "semester_id");

-- CreateIndex
CREATE UNIQUE INDEX "instructor_office_hours_instructor_id_semester_id_day_of_we_key" ON "instructor_office_hours"("instructor_id", "semester_id", "day_of_week", "start_time");

-- AddForeignKey
ALTER TABLE "instructor_office_hours" ADD CONSTRAINT "instructor_office_hours_instructor_id_fkey" FOREIGN KEY ("instructor_id") REFERENCES "instructors"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "instructor_office_hours" ADD CONSTRAINT "instructor_office_hours_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE CASCADE ON UPDATE CASCADE;
