import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const getStudyPlanProgress = asyncHandler(async (req, res) => {
    const userId = req.user.userId;
    const [student, enrollments] = await Promise.all([prisma.student.findUnique({
        where: { userId: userId },
        select: { completedHours: true }
    }),
    prisma.enrollment.findMany({
        where: { studentId: userId },
        select: {
            course: { select: { code: true } },
            status: true,
            grade: true
        },
        orderBy: { semesterId: 'asc' }
    })

    ]);
    const courses = {};
    for (const e of enrollments) {
        courses[e.course.code] = {
            status: e.status,
            grade: e.grade === null ? null : Number(e.grade),
        };
    }

    res.json({ completedHours: student.completedHours, courses });


});