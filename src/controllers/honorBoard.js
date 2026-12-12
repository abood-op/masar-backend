import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const TERM_LABELS = {
    FIRST: 'الفصل الأول',
    SECOND: 'الفصل الثاني',
};
const HONOR_MIN_GPA = 84;   // معدل فصلي 84 فأعلى
const HONOR_MIN_HOURS = 15; // ساعات مسجّلة بالفصل 15 فأكثر

// الفصل اللي اللوحة إله: الفصل الماضي (قبل الحالي)، والصيفي ما إله لوحة فبنتخطاه
async function findHonorSemester() {
    const semesters = await prisma.semester.findMany({
        orderBy: [{ academicYear: 'asc' }, { term: 'asc' }],
        select: { id: true, academicYear: true, term: true, isCurrent: true },
    });
    let index = semesters.findIndex((s) => s.isCurrent) - 1;
    while (index >= 0 && semesters[index].term === 'SUMMER') index--;
    if (index < 0) throw new AppError('لا يوجد فصل منتهٍ لإنشاء لوحة شرف له', 404);
    return semesters[index];
}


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





// GET /admin/honor-board
export const getAdminHonorBoard = asyncHandler(async (req, res) => {
    const semester = await findHonorSemester();

    const honor = await prisma.honorBoardEntry.findMany({
        where: { semesterId: semester.id },
        select: {
            isPublished: true,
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
        orderBy: [{ semesterGpa: 'desc' }, { student: { user: { universityId: 'asc' } } }],
    });

    let status = 'NOT_CREATED';
    if (honor.length > 0) status = honor[0].isPublished ? 'PUBLISHED' : 'DRAFT';

    res.json({
        semester: { id: semester.id, label: `${TERM_LABELS[semester.term]} ${semester.academicYear}` },
        status,
        criteria: { minGpa: HONOR_MIN_GPA, minHours: HONOR_MIN_HOURS },
        total: honor.length,
        entries: honor.map((e, index) => ({
            rank: index + 1,
            universityId: e.student.user.universityId,
            name: e.student.name,
            major: e.student.major.name,
            semesterGpa: Number(e.semesterGpa),
            semesterHours: e.semesterHours,
        })),
    });
});

// POST /admin/honor-board/generate   (الفرز)
export const generateHonorBoard = asyncHandler(async (req, res) => {
    const semester = await findHonorSemester();

    const published = await prisma.honorBoardEntry.count({
        where: { semesterId: semester.id, isPublished: true },
    });
    if (published > 0) {
        throw new AppError('لوحة الشرف منشورة، ألغِ النشر قبل إعادة الفرز', 400);
    }

    // كل نتائج الفصل (ناجح أو راسب)
    const enrollments = await prisma.enrollment.findMany({
        where: { semesterId: semester.id, status: { not: 'REGISTERED' } },
        select: {
            studentId: true,
            grade: true,
            course: { select: { creditHours: true, gradeType: true } },
        },
    });

    // لكل طالب: كل ساعاته بالفصل + مجموع (العلامة × الساعات) للمعدل الفصلي
    const byStudent = new Map();
    for (const e of enrollments) {
        const r = byStudent.get(e.studentId) ?? { hours: 0, weightedSum: 0, gpaHours: 0 };
        const hours = e.course.creditHours;
        r.hours += hours;
        if (e.course.gradeType === 'NUMERIC' && hours > 0 && e.grade !== null) {
            r.weightedSum += Number(e.grade) * hours;
            r.gpaHours += hours;
        }
        byStudent.set(e.studentId, r);
    }

    const rows = [];
    for (const [studentId, r] of byStudent) {
        const gpa = r.gpaHours > 0 ? Math.round((r.weightedSum / r.gpaHours) * 100) / 100 : 0;
        if (r.hours >= HONOR_MIN_HOURS && gpa >= HONOR_MIN_GPA) {
            rows.push({
                semesterId: semester.id,
                studentId,
                semesterGpa: gpa,
                semesterHours: r.hours,
                isPublished: false,
            });
        }
    }

    // القائمة القديمة لهالفصل بتنحذف والجديدة بتنحفظ: يا الاثنين يا ولا وحدة
    await prisma.$transaction([
        prisma.honorBoardEntry.deleteMany({ where: { semesterId: semester.id } }),
        prisma.honorBoardEntry.createMany({ data: rows }),
    ]);

    res.status(201).json({
        message: `تم فرز ${rows.length} طالب/ة مستوفين لشروط لوحة الشرف`,
        total: rows.length,
    });
});

// PATCH /admin/honor-board/publish
export const publishHonorBoard = asyncHandler(async (req, res) => {
    const semester = await findHonorSemester();
    const result = await prisma.honorBoardEntry.updateMany({
        where: { semesterId: semester.id },
        data: { isPublished: true },
    });
    if (result.count === 0) throw new AppError('أنشئ لوحة الشرف أولاً (زر الفرز)', 400);
    res.json({ message: 'تم نشر لوحة الشرف للطلاب' });
});

// PATCH /admin/honor-board/unpublish
export const unpublishHonorBoard = asyncHandler(async (req, res) => {
    const semester = await findHonorSemester();
    const result = await prisma.honorBoardEntry.updateMany({
        where: { semesterId: semester.id },
        data: { isPublished: false },
    });
    if (result.count === 0) throw new AppError('لا توجد لوحة شرف لهذا الفصل', 400);
    res.json({ message: 'تم إلغاء نشر لوحة الشرف' });
});