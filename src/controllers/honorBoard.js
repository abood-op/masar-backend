import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const TERM_LABELS = {
    FIRST: 'الفصل الأول',
    SECOND: 'الفصل الثاني',
};

export const getHonorBoard = asyncHandler(async (req, res) => {
    const semesters = await prisma.semester.findMany({
        where: {
            term: { not: 'SUMMER' },
            honorEntries: { some: { isPublished: true } },
        },
        orderBy: [{ academicYear: 'desc' }, { term: 'desc' }],
        select: { id: true, academicYear: true, term: true },
    });

    if (semesters.length === 0) {
        return res.json({ semesters: [], selectedSemesterId: null, entries: [] });
    }

    let selectedSemesterId;
    if (req.query.semesterId === undefined) {
        selectedSemesterId = semesters[0].id;
    } else {
        const requestedId = Number(req.query.semesterId);
        if (!Number.isInteger(requestedId) || requestedId <= 0) {
            throw new AppError('رقم الفصل غير صالح', 400);
        }
        const found = semesters.find((s) => s.id === requestedId);
        if (!found) {
            throw new AppError('لوحة الشرف غير متاحة لهذا الفصل', 404);
        }
        selectedSemesterId = found.id;
    }

    const honor = await prisma.honorBoardEntry.findMany({
        where: { semesterId: selectedSemesterId, isPublished: true },
        select: {
            studentId: true,
            semesterGpa: true,
            semesterHours: true,
            student: {
                select: {
                    name: true,
                    major: { select: { name: true } },
                    user: { select: { universityId: true } },
                },
            },
        },
        orderBy: [
            { semesterGpa: 'desc' },
            { student: { user: { universityId: 'asc' } } },
        ],
    });


    const entries = honor.map((e, index) => ({
        rank: index + 1,
        universityId: e.student.user.universityId,
        name: e.student.name,
        major: e.student.major.name,
        semesterGpa: Number(e.semesterGpa),
        semesterHours: e.semesterHours,
        isMe: e.studentId === req.user.userId,
    }));

    res.json({
        semesters: semesters.map((s) => ({
            id: s.id,
            label: `${TERM_LABELS[s.term]} ${s.academicYear}`,
        })),
        selectedSemesterId,
        entries,
    });
});