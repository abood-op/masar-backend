import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const toHHMM = (date) => date.toISOString().slice(11, 16);
const toDay = (date) => date.toISOString().slice(0, 10);
const round2 = (n) => Math.round(n * 100) / 100;

const calcGpa = (courses) => {
    let points = 0;
    let hours = 0;
    for (const c of courses) {
        if (c.gradeType !== 'NUMERIC' || c.creditHours === 0 || c.grade === null) continue;
        points += c.grade * c.creditHours;
        hours += c.creditHours;
    }
    return hours === 0 ? null : round2(points / hours);
};

export const getHomePage = asyncHandler(async (req, res) => {
    const userId = req.user.userId;

    const student = await prisma.student.findUnique({
        where: { userId },
        select: {
            name: true,
            gpa: true,
            completedHours: true,
            batchRank: true,
            major: { select: { name: true, requiredHours: true } },
            user: { select: { universityId: true } },
        },
    });
    if (!student) {
        throw new AppError('الطالب غير موجود', 404);
    }

    const [enrollments, exams] = await Promise.all([
        prisma.enrollment.findMany({
            where: { studentId: userId },
            select: {
                status: true,
                grade: true,
                course: { select: { code: true, name: true, creditHours: true, gradeType: true } },
                semester: { select: { id: true, academicYear: true, term: true, isCurrent: true } },
            },
            orderBy: { semesterId: 'asc' },
        }),
        prisma.exam.findMany({
            where: {
                status: 'PUBLISHED',
                semester: { isCurrent: true },
                section: { enrollments: { some: { studentId: userId } } },
            },
            select: {
                type: true,
                date: true,
                startTime: true,
                endTime: true,
                section: {
                    select: { number: true, course: { select: { code: true, name: true } } },
                },
                rooms: { select: { room: { select: { name: true } } } },
            },
            orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
        }),
    ]);

    const currentSemesterHours = enrollments
        .filter((e) => e.semester.isCurrent && e.status === 'REGISTERED')
        .reduce((sum, e) => sum + e.course.creditHours, 0);

    const semesterMap = new Map();
    for (const e of enrollments) {
        if (e.status === 'REGISTERED') continue;
        const s = e.semester;
        if (!semesterMap.has(s.id)) {
            semesterMap.set(s.id, {
                semesterId: s.id,
                academicYear: s.academicYear,
                term: s.term,
                courses: [],
            });
        }
        semesterMap.get(s.id).courses.push({
            code: e.course.code,
            name: e.course.name,
            creditHours: e.course.creditHours,
            gradeType: e.course.gradeType,
            grade: e.grade === null ? null : Number(e.grade),
            status: e.status,
        });
    }

    const semesters = [...semesterMap.values()].map((s) => ({
        ...s,
        gpa: calcGpa(s.courses),
    }));

    const gpaBySemester = semesters.map((s) => ({
        semesterId: s.semesterId,
        academicYear: s.academicYear,
        term: s.term,
        gpa: s.gpa,
    }));

    res.json({
        student: {
            name: student.name,
            major: student.major.name,
            universityId: student.user.universityId,
            gpa: Number(student.gpa),
            batchRank: student.batchRank,
            completedHours: student.completedHours,
            requiredHours: student.major.requiredHours,
            currentSemesterHours,
        },
        gpaBySemester,
        exams: exams.map((x) => ({
            type: x.type,
            date: toDay(x.date),
            startTime: toHHMM(x.startTime),
            endTime: toHHMM(x.endTime),
            code: x.section.course.code,
            name: x.section.course.name,
            section: x.section.number,
            room: x.rooms.map((r) => r.room.name).join('، '),
        })),
        semesters,
    });
});