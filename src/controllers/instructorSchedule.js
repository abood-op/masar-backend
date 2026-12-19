import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// =====================================================================
// 1) ثوابت ومساعدات
// =====================================================================
const TERM_LABELS = { FIRST: 'الفصل الأول', SECOND: 'الفصل الثاني', SUMMER: 'الفصل الصيفي' };
const DAY_LETTERS = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'];
const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const OFFICE_DAYS = [0, 1, 2, 3, 4]; // الأحد للخميس

const hhmm = (date) => date.toISOString().slice(11, 16);
const semesterLabel = (s) => `${TERM_LABELS[s.term]} ${s.academicYear}`;
const toMinutes = (date) => date.getUTCHours() * 60 + date.getUTCMinutes();
const textToMinutes = (text) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
const textToTime = (text) => new Date(`1970-01-01T${text}:00.000Z`); // لعمود Time
const TIME_FORMAT = /^([01]\d|2[0-3]):[0-5]\d$/; // HH:MM

const findCurrentSemester = () =>
    prisma.semester.findFirst({
        where: { isCurrent: true },
        select: { id: true, academicYear: true, term: true },
    });

// شعب الدكتور بفصل معيّن، مع عدد المسجّلين حالياً بكل شعبة
async function getInstructorSections(instructorId, semesterId) {
    const sections = await prisma.section.findMany({
        where: { instructorId, semesterId },
        select: {
            id: true,
            number: true,
            days: true,
            startTime: true,
            endTime: true,
            course: { select: { code: true, name: true, creditHours: true } },
            room: { select: { name: true, capacity: true } },
            _count: { select: { enrollments: { where: { status: 'REGISTERED' } } } },
        },
        orderBy: [{ course: { code: 'asc' } }, { number: 'asc' }],
    });

    return sections.map((s) => ({
        sectionId: s.id,
        code: s.course.code,
        name: s.course.name,
        section: `شعبة ${s.number}`,
        hours: s.course.creditHours,
        days: [...s.days].sort((a, b) => a - b).map((d) => DAY_LETTERS[d]).join(' '),
        time: `${hhmm(s.startTime)} - ${hhmm(s.endTime)}`,
        room: s.room.name,
        registered: s._count.enrollments,
        capacity: s.room.capacity,
    }));
}

const statsOf = (rows) => ({
    teachingHours: rows.reduce((sum, r) => sum + r.hours, 0),
    sectionsCount: rows.length,
    studentsCount: rows.reduce((sum, r) => sum + r.registered, 0),
});

// =====================================================================
// 2) GET /instructor/schedule   الجدول التدريسي (الحالي + الجاي)
// =====================================================================
export const getInstructorSchedule = asyncHandler(async (req, res) => {
    const userId = req.user.userId;

    const [instructor, current, published] = await Promise.all([
        prisma.instructor.findUnique({
            where: { userId },
            select: { name: true, academicRank: true, major: { select: { name: true } } },
        }),
        findCurrentSemester(),
        prisma.section.findFirst({
            where: { status: 'PUBLISHED' },
            select: { semester: { select: { id: true, academicYear: true, term: true } } },
        }),
    ]);

    // الفصل الجاي = فصل الجريدة المنشورة إذا مش هو الحالي
    const nextSemester = published && published.semester.id !== current.id ? published.semester : null;

    const [currentRows, nextRows, officeHours] = await Promise.all([
        getInstructorSections(userId, current.id),
        nextSemester ? getInstructorSections(userId, nextSemester.id) : null,
        prisma.instructorOfficeHour.findMany({
            where: { instructorId: userId, semesterId: current.id },
            select: { dayOfWeek: true, startTime: true, endTime: true },
            orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
        }),
    ]);

    res.json({
        instructor: { name: instructor.name, academicRank: instructor.academicRank, department: instructor.major.name },
        current: {
            semester: { id: current.id, label: semesterLabel(current) },
            stats: statsOf(currentRows),
            sections: currentRows,
        },
        next: nextSemester
            ? {
                semester: { id: nextSemester.id, label: semesterLabel(nextSemester) },
                stats: statsOf(nextRows),
                sections: nextRows,
            }
            : null,
        officeHours: officeHours.map((o) => ({
            day: DAY_NAMES[o.dayOfWeek],
            time: `${hhmm(o.startTime)} - ${hhmm(o.endTime)}`,
        })),
    });
});

// =====================================================================
// 3) GET /instructor/sections/:sectionId/students   كشف الطلبة
// =====================================================================
export const getSectionStudents = asyncHandler(async (req, res) => {
    const sectionId = Number(req.params.sectionId);
    if (!Number.isInteger(sectionId) || sectionId <= 0) {
        throw new AppError('رقم الشعبة غير صالح', 400);
    }

    // الشعبة لازم تكون للدكتور نفسه
    const section = await prisma.section.findFirst({
        where: { id: sectionId, instructorId: req.user.userId },
        select: {
            number: true,
            days: true,
            startTime: true,
            endTime: true,
            course: { select: { code: true, name: true } },
            room: { select: { name: true } },
        },
    });
    if (!section) throw new AppError('الشعبة غير موجودة', 404);

    const enrollments = await prisma.enrollment.findMany({
        where: { sectionId, status: 'REGISTERED' },
        select: {
            student: {
                select: {
                    name: true,
                    major: { select: { name: true } },
                    user: { select: { universityId: true } },
                },
            },
        },
        orderBy: { student: { user: { universityId: 'asc' } } },
    });

    res.json({
        section: {
            code: section.course.code,
            name: section.course.name,
            section: `شعبة ${section.number}`,
            days: [...section.days].sort((a, b) => a - b).map((d) => DAY_LETTERS[d]).join(' '),
            time: `${hhmm(section.startTime)} - ${hhmm(section.endTime)}`,
            room: section.room.name,
        },
        count: enrollments.length,
        students: enrollments.map((e, index) => ({
            number: index + 1,
            universityId: e.student.user.universityId,
            name: e.student.name,
            major: e.student.major.name,
        })),
    });
});

// =====================================================================
// 4) الساعات المكتبية (للفصل الحالي)
// =====================================================================

// محاضرات الدكتور بالفصل الحالي (لعرضها بالنافذة وفحص التعارض)
async function getLectures(instructorId, semesterId) {
    const sections = await prisma.section.findMany({
        where: { instructorId, semesterId },
        select: {
            number: true,
            days: true,
            startTime: true,
            endTime: true,
            course: { select: { code: true, name: true } },
        },
    });
    return sections.map((s) => ({
        days: s.days,
        start: toMinutes(s.startTime),
        end: toMinutes(s.endTime),
        label: `${s.course.name} - شعبة ${s.number}`,
        time: `${hhmm(s.startTime)} - ${hhmm(s.endTime)}`,
    }));
}

// GET /instructor/office-hours
export const getOfficeHours = asyncHandler(async (req, res) => {
    const userId = req.user.userId;
    const current = await findCurrentSemester();

    const [periods, lectures] = await Promise.all([
        prisma.instructorOfficeHour.findMany({
            where: { instructorId: userId, semesterId: current.id },
            select: { dayOfWeek: true, startTime: true, endTime: true },
            orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
        }),
        getLectures(userId, current.id),
    ]);

    res.json({
        semester: { id: current.id, label: semesterLabel(current) },
        days: OFFICE_DAYS.map((day) => {
            const dayPeriods = periods.filter((p) => p.dayOfWeek === day);
            return {
                dayOfWeek: day,
                dayName: DAY_NAMES[day],
                available: dayPeriods.length > 0,
                periods: dayPeriods.map((p) => ({ start: hhmm(p.startTime), end: hhmm(p.endTime) })),
                lectures: lectures
                    .filter((l) => l.days.includes(day))
                    .sort((a, b) => a.start - b.start)
                    .map((l) => ({ label: l.label, time: l.time })),
            };
        }),
    });
});

// PUT /instructor/office-hours   body: { periods: [{ dayOfWeek, start: "HH:MM", end: "HH:MM" }] }
// بيستبدل كل ساعات الأسبوع. مصفوفة فاضية = ما في ساعات مكتبية
export const saveOfficeHours = asyncHandler(async (req, res) => {
    const userId = req.user.userId;
    const { periods } = req.body;

    if (!Array.isArray(periods)) {
        throw new AppError('periods لازم تكون مصفوفة', 400);
    }

    // 1) شكل كل فترة
    const clean = periods.map((p, i) => {
        const n = i + 1;
        if (!OFFICE_DAYS.includes(p?.dayOfWeek)) {
            throw new AppError(`الفترة ${n}: اليوم لازم يكون من الأحد للخميس`, 400);
        }
        if (typeof p.start !== 'string' || typeof p.end !== 'string' || !TIME_FORMAT.test(p.start) || !TIME_FORMAT.test(p.end)) {
            throw new AppError(`الفترة ${n}: الوقت لازم يكون بصيغة HH:MM`, 400);
        }
        const start = textToMinutes(p.start);
        const end = textToMinutes(p.end);
        if (start >= end) {
            throw new AppError(`الفترة ${n} (${DAY_NAMES[p.dayOfWeek]}): وقت البداية لازم يكون قبل النهاية`, 400);
        }
        return { dayOfWeek: p.dayOfWeek, startText: p.start, endText: p.end, start, end };
    });

    // 2) ما في فترتين متداخلتين بنفس اليوم
    for (let i = 0; i < clean.length; i++) {
        for (let j = i + 1; j < clean.length; j++) {
            const a = clean[i];
            const b = clean[j];
            if (a.dayOfWeek === b.dayOfWeek && a.start < b.end && b.start < a.end) {
                throw new AppError(
                    `تداخل بين فترتين يوم ${DAY_NAMES[a.dayOfWeek]}: ${a.startText} - ${a.endText} و ${b.startText} - ${b.endText}`,
                    400,
                );
            }
        }
    }

    // 3) ما في تعارض مع محاضرات الدكتور
    const current = await findCurrentSemester();
    const lectures = await getLectures(userId, current.id);
    for (const p of clean) {
        const clash = lectures.find((l) => l.days.includes(p.dayOfWeek) && p.start < l.end && l.start < p.end);
        if (clash) {
            throw new AppError(
                `تعارض مع محاضرة! لديك محاضرة (${clash.label}) يوم ${DAY_NAMES[p.dayOfWeek]} من ${clash.time.replace(' - ', ' إلى ')}`,
                400,
            );
        }
    }

    // 4) الحفظ: القديمة بتنحذف والجديدة بتنحفظ، يا الاثنين يا ولا وحدة
    await prisma.$transaction([
        prisma.instructorOfficeHour.deleteMany({ where: { instructorId: userId, semesterId: current.id } }),
        prisma.instructorOfficeHour.createMany({
            data: clean.map((p) => ({
                instructorId: userId,
                semesterId: current.id,
                dayOfWeek: p.dayOfWeek,
                startTime: textToTime(p.startText),
                endTime: textToTime(p.endText),
            })),
        }),
    ]);

    res.json({ message: 'تم حفظ الساعات المكتبية', count: clean.length });
});