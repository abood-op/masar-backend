import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const TERM_LABELS = { FIRST: 'الفصل الأول', SECOND: 'الفصل الثاني', SUMMER: 'الفصل الصيفي' };
const DAY_LETTERS = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'];
const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];

const hhmm = (date) => date.toISOString().slice(11, 16);
const semesterLabel = (s) => `${TERM_LABELS[s.term]} ${s.academicYear}`;

// الحقول المشتركة لأي شعبة نعرضها
const sectionFields = {
    id: true,
    days: true,
    startTime: true,
    endTime: true,
    course: { select: { code: true, name: true, creditHours: true } },
    room: { select: { name: true } },
};

// شعبة -> صف بالجدول
const formatSection = (section, doctor) => ({
    sectionId: section.id,
    code: section.course.code,
    name: section.course.name,
    doctor,
    days: section.days.map((d) => DAY_LETTERS[d]).join(' '),
    time: `${hhmm(section.startTime)} - ${hhmm(section.endTime)}`,
    room: section.room.name,
    hours: section.course.creditHours,
});

export const getStudentSchedule = asyncHandler(async (req, res) => {
    const userId = req.user.userId;

    // 1) البيانات المستقلة عن بعض
    const [student, current, published, myEnrollments] = await Promise.all([
        prisma.student.findUnique({
            where: { userId },
            select: { completedHours: true, major: { select: { requiredHours: true } } },
        }),
        prisma.semester.findFirst({ where: { isCurrent: true } }),
        // الجريدة المنشورة (وحدة بس بأي لحظة): بدنا فصلها
        prisma.section.findFirst({
            where: { status: 'PUBLISHED' },
            select: { semester: { select: { id: true, academicYear: true, term: true } } },
        }),
        prisma.enrollment.findMany({
            where: { studentId: userId },
            select: { semesterId: true, status: true },
        }),
    ]);

    // 2) الجدول الحالي (مع الساعات المكتبية للفصل الحالي)
    const currentEnrollments = await prisma.enrollment.findMany({
        where: { studentId: userId, semesterId: current.id, status: 'REGISTERED', sectionId: { not: null } },
        select: {
            section: {
                select: {
                    ...sectionFields,
                    instructor: {
                        select: {
                            name: true,
                            officeHours: {
                                where: { semesterId: current.id },
                                orderBy: [{ dayOfWeek: 'asc' }, { startTime: 'asc' }],
                                select: { dayOfWeek: true, startTime: true, endTime: true },
                            },
                        },
                    },
                },
            },
        },
        orderBy: { course: { code: 'asc' } },
    });

    const courses = currentEnrollments.map(({ section }) =>
        formatSection(
            section,
            section.instructor
                ? {
                    name: section.instructor.name,
                    officeHours: section.instructor.officeHours.map((o) => ({
                        day: DAY_NAMES[o.dayOfWeek],
                        time: `${hhmm(o.startTime)} - ${hhmm(o.endTime)}`,
                    })),
                }
                : null,
        ),
    );
    const currentTotalHours = courses.reduce((sum, c) => sum + c.hours, 0);

    // 3) الفصل المستهدف = فصل الجريدة المنشورة
    //ما في هدف إذا: ما في جريدة منشورة، أو الطالب متخرج، أو اعتمد جدوله لهالفصل (عنده تسجيلات فيه)
    const graduated = student.completedHours >= student.major.requiredHours;
    const targetSemester = published ? published.semester : null;
    const alreadyConfirmed = targetSemester
        ? myEnrollments.some((e) => e.semesterId === targetSemester.id)
        : false;

    let target = null;
    if (targetSemester && !graduated && !alreadyConfirmed) {
        // 4) مسودة الطالب لهالفصل (وحدة بس لكل فصل)
        const draft = await prisma.scheduleDraft.findUnique({
            where: { studentId_semesterId: { studentId: userId, semesterId: targetSemester.id } },
            select: {
                items: {
                    select: { section: { select: { ...sectionFields, instructor: { select: { name: true } } } } },
                    orderBy: { section: { course: { code: 'asc' } } },
                },
            },
        });

        const items = draft
            ? draft.items.map(({ section }) =>
                formatSection(section, section.instructor ? { name: section.instructor.name } : null),
            )
            : [];

        // 5) هل الاعتماد مسموح؟
        const isCurrent = targetSemester.id === current.id;
        const pending = myEnrollments.some((e) => e.status === 'REGISTERED' && e.semesterId !== targetSemester.id);

        let confirmBlockedReason = null;
        if (!isCurrent) confirmBlockedReason = 'الاعتماد متاح بعد بدء الفصل وصدور علامات الفصل الحالي';
        else if (pending) confirmBlockedReason = 'لا يمكن الاعتماد قبل صدور علامات الفصل السابق';
        else if (items.length === 0) confirmBlockedReason = 'أنشئ جدولاً مقترحاً أولاً';

        target = {
            semester: { id: targetSemester.id, label: semesterLabel(targetSemester), term: targetSemester.term },
            draft: draft ? { totalHours: items.reduce((sum, i) => sum + i.hours, 0), items } : null,
            canConfirm: confirmBlockedReason === null,
            confirmBlockedReason,
        };
    }

    res.json({
        currentSemester: { id: current.id, label: semesterLabel(current) },
        completedHours: student.completedHours,
        current: { totalHours: currentTotalHours, courses },
        target,
    });
});