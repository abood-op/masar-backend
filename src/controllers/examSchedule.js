import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const TERM_LABELS = { FIRST: 'الفصل الأول', SECOND: 'الفصل الثاني', SUMMER: 'الفصل الصيفي' };
const TYPE_LABELS = { MIDTERM: 'امتحانات منتصف الفصل', FINAL: 'الامتحانات النهائية' };
const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const hhmm = (date) => date.toISOString().slice(11, 16);

const findCurrentSemester = () =>
    prisma.semester.findFirst({
        where: { isCurrent: true },
        select: { id: true, academicYear: true, term: true },
    });

// آخر امتحانات انعملت بالفصل الحالي: النهائي بييجي بعد النصفي
async function findLatestExamType(semesterId) {
    const [finals, midterms] = await Promise.all([
        prisma.exam.count({ where: { semesterId, type: 'FINAL' } }),
        prisma.exam.count({ where: { semesterId, type: 'MIDTERM' } }),
    ]);
    if (finals > 0) return 'FINAL';
    if (midterms > 0) return 'MIDTERM';
    return null;
}

// كبسة الإنشاء بتعمل عكس آخر نوع: ما في ← نصفي، نصفي ← نهائي، نهائي ← ما في (الفصل خلص امتحاناته)
const nextExamType = (latest) => {
    if (latest === null) return 'MIDTERM';
    if (latest === 'MIDTERM') return 'FINAL';
    return null;
};

// GET /admin/exams   آخر جدول امتحانات للفصل الحالي
export const getExams = asyncHandler(async (req, res) => {
    const semester = await findCurrentSemester();
    const type = await findLatestExamType(semester.id);
    const next = nextExamType(type);

    const base = {
        semester: { id: semester.id, label: `${TERM_LABELS[semester.term]} ${semester.academicYear}` },
        type,
        typeLabel: type ? TYPE_LABELS[type] : null,
        nextType: next,
        nextTypeLabel: next ? TYPE_LABELS[next] : null,
    };

    if (type === null) {
        return res.json({ ...base, status: 'NOT_CREATED', exams: [] });
    }

    const [exams, counts] = await Promise.all([
        prisma.exam.findMany({
            where: { semesterId: semester.id, type },
            select: {
                date: true,
                startTime: true,
                endTime: true,
                status: true,
                section: {
                    select: {
                        courseId: true,
                        course: { select: { code: true, name: true } },
                        room: { select: { name: true } },
                    },
                },
                rooms: { select: { room: { select: { name: true } } } },
            },
            orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
        }),
        // عدد الطلاب المسجّلين بكل مادة هالفصل
        prisma.enrollment.groupBy({
            by: ['courseId'],
            where: { semesterId: semester.id, status: 'REGISTERED' },
            _count: { _all: true },
        }),
    ]);

    const studentsByCourse = new Map(counts.map((c) => [c.courseId, c._count._all]));

    // صف لكل مادة بموعدها (شعب نفس المادة بنفس الموعد = صف واحد، والقاعات بتنجمع)
    const rows = new Map();
    for (const e of exams) {
        const key = `${e.section.courseId}|${e.date.toISOString()}|${e.startTime.toISOString()}`;
        if (!rows.has(key)) {
            rows.set(key, {
                code: e.section.course.code,
                name: e.section.course.name,
                date: e.date.toISOString().slice(0, 10),
                day: DAY_NAMES[e.date.getUTCDay()],
                time: `${hhmm(e.startTime)} - ${hhmm(e.endTime)}`,
                rooms: new Set(),
                students: studentsByCourse.get(e.section.courseId) ?? 0,
            });
        }
        const roomNames = e.rooms.length > 0 ? e.rooms.map((r) => r.room.name) : [e.section.room.name];
        roomNames.forEach((n) => rows.get(key).rooms.add(n));
    }

    res.json({
        ...base,
        status: exams[0].status,
        exams: [...rows.values()].map((r) => ({ ...r, rooms: [...r.rooms].join(' + ') })),
    });
});

// نشر أو إلغاء نشر آخر جدول امتحانات
async function setLatestExamsStatus(status) {
    const semester = await findCurrentSemester();
    const type = await findLatestExamType(semester.id);
    if (type === null) throw new AppError('لا يوجد جدول امتحانات لهذا الفصل', 400);

    await prisma.exam.updateMany({
        where: { semesterId: semester.id, type },
        data: { status },
    });
    return TYPE_LABELS[type];
}

// PATCH /admin/exams/publish
export const publishExams = asyncHandler(async (req, res) => {
    const label = await setLatestExamsStatus('PUBLISHED');
    res.json({ message: `تم اعتماد ونشر برنامج ${label}` });
});

// PATCH /admin/exams/unpublish
export const unpublishExams = asyncHandler(async (req, res) => {
    const label = await setLatestExamsStatus('DRAFT');
    res.json({ message: `تم إلغاء نشر برنامج ${label}` });
});