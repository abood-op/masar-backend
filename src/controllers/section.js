import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const dayNames = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'];
const TERM_LABELS = { FIRST: 'الفصل الأول', SECOND: 'الفصل الثاني', SUMMER: 'الفصل الصيفي' };
const toHHMM = (date) => date.toISOString().slice(11, 16);
export const semesterLabel = (s) => `${TERM_LABELS[s.term]} ${s.academicYear}`;

// الفصل اللي بعد الحالي بالسلسلة (أول ← ثاني ← صيفي ← أول): الأدمن بيجهّز جريدته
export const findNextSemester = async () => {
    const semesters = await prisma.semester.findMany({
        orderBy: [{ academicYear: 'asc' }, { term: 'asc' }],
        select: { id: true, academicYear: true, term: true, isCurrent: true },
    });
    const index = semesters.findIndex((s) => s.isCurrent);
    const next = semesters[index + 1];
    if (!next) throw new AppError('ما في فصل جاي بالداتا بيس', 404);
    return next;
};

// شعب فصل معيّن بشكل صفوف الجريدة
const getGazetteRows = async (where) => {
    const sections = await prisma.section.findMany({
        where,
        select: {
            id: true,
            number: true,
            days: true,
            startTime: true,
            endTime: true,
            course: { select: { code: true, name: true } },
            instructor: { select: { name: true } },
            room: { select: { name: true } },
        },
        orderBy: [{ course: { code: 'asc' } }, { number: 'asc' }],
    });

    return sections.map((s) => ({
        id: s.id,
        code: s.course.code,
        name: s.course.name,
        section: `شعبة ${s.number}`,
        doctor: s.instructor?.name ?? 'غير محدد',
        days: [...s.days].sort((a, b) => a - b).map((d) => dayNames[d]).join(' '),
        time: `${toHHMM(s.startTime)} - ${toHHMM(s.endTime)}`,
        room: s.room.name,
    }));
};

export const getSection = asyncHandler(async (req, res) => {
    // الطالب: الجريدة المنشورة (أي فصل كانت)
    if (req.user.role === 'STUDENT') {
        const published = await prisma.section.findFirst({
            where: { status: 'PUBLISHED' },
            select: { semester: { select: { id: true, academicYear: true, term: true } } },
        });

        if (!published) {
            return res.json({ semester: null, sections: [] });
        }

        const sections = await getGazetteRows({ semesterId: published.semester.id, status: 'PUBLISHED' });
        return res.json({
            semester: { id: published.semester.id, label: semesterLabel(published.semester) },
            sections,
        });
    }

    // الأدمن: جريدة الفصل الجاي (منشورة أو مسودة)
    const next = await findNextSemester();
    const sections = await getGazetteRows({ semesterId: next.id });
    const first = await prisma.section.findFirst({
        where: { semesterId: next.id },
        select: { status: true },
    });

    res.json({
        semester: { id: next.id, label: semesterLabel(next) },
        status: first ? first.status : null,
        sections,
    });
});

export const publishGazette = asyncHandler(async (req, res) => {
    const next = await findNextSemester();

    const count = await prisma.section.count({ where: { semesterId: next.id } });
    if (count === 0) {
        throw new AppError('ما في جريدة للفصل الجاي لنشرها', 400);
    }

    // جريدة وحدة بس منشورة: كل الجرائد الثانية بترجع DRAFT، والجاية PUBLISHED
    await prisma.$transaction([
        prisma.section.updateMany({
            where: { semesterId: { not: next.id }, status: 'PUBLISHED' },
            data: { status: 'DRAFT' },
        }),
        prisma.section.updateMany({
            where: { semesterId: next.id },
            data: { status: 'PUBLISHED' },
        }),
    ]);

    res.json({ message: `تم نشر جريدة ${semesterLabel(next)}` });
});

export const draftGazette = asyncHandler(async (req, res) => {
    const next = await findNextSemester();

    await prisma.section.updateMany({
        where: { semesterId: next.id },
        data: { status: 'DRAFT' },
    });

    res.json({ message: `تم إلغاء نشر جريدة ${semesterLabel(next)}` });
});