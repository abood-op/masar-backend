import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { isPlacementExam } from '../utils/placement.js';
import { asyncHandler } from '../utils/asyncHandler.js';

// =====================================================================
// 1) ثوابت ومساعدات مشتركة
// =====================================================================
const TERM_LABELS = { FIRST: 'الفصل الأول', SECOND: 'الفصل الثاني', SUMMER: 'الفصل الصيفي' };
const DAY_LETTERS = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'];
const DAY_NAMES = ['الأحد', 'الإثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
const REGULAR_MAX_HOURS = 18;
const SUMMER_MAX_HOURS = 10;

const hhmm = (date) => date.toISOString().slice(11, 16);
const semesterLabel = (s) => `${TERM_LABELS[s.term]} ${s.academicYear}`;

// الحقول اللي بنحتاجها من أي شعبة
const sectionFields = {
    id: true,
    number: true,
    courseId: true,
    days: true,
    startTime: true,
    endTime: true,
    course: { select: { code: true, name: true, creditHours: true } },
    instructor: { select: { name: true } },
    room: { select: { name: true } },
};

// الحقول المشتركة لصف أي شعبة بالجدول
const baseRow = (s) => ({
    sectionId: s.id,
    code: s.course.code,
    name: s.course.name,
    days: [...s.days].sort((a, b) => a - b).map((d) => DAY_LETTERS[d]).join(' '),
    time: `${hhmm(s.startTime)} - ${hhmm(s.endTime)}`,
    room: s.room.name,
    hours: s.course.creditHours,
});

const sumHours = (sections) => sections.reduce((sum, s) => sum + s.course.creditHours, 0);

// شعبتين بيتعارضوا: يوم مشترك + الوقتين متداخلين
const overlaps = (a, b) =>
    a.days.some((d) => b.days.includes(d)) && a.startTime < b.endTime && b.startTime < a.endTime;

// نفس الخانة بالضبط: نفس الأيام ونفس البداية والنهاية
const sameSlot = (a, b) =>
    [...a.days].sort().join(',') === [...b.days].sort().join(',') &&
    a.startTime.getTime() === b.startTime.getTime() &&
    a.endTime.getTime() === b.endTime.getTime();

const parseId = (value, message) => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw new AppError(message, 400);
    return id;
};

// =====================================================================
// 2) سياق الطالب وقواعد التسجيل (للمسودة والاعتماد)
// =====================================================================
async function loadContext(userId) {
    const [student, published, myEnrollments] = await Promise.all([
        prisma.student.findUnique({
            where: { userId },
            select: { majorId: true, completedHours: true, major: { select: { requiredHours: true } } },
        }),
        prisma.section.findFirst({
            where: { status: 'PUBLISHED' },
            select: { semester: { select: { id: true, academicYear: true, term: true } } },
        }),
        prisma.enrollment.findMany({
            where: { studentId: userId },
            select: { courseId: true, semesterId: true, status: true, course: { select: { creditHours: true } } },
        }),
    ]);

    if (!published) throw new AppError('لا توجد جريدة منشورة حالياً', 400);
    const target = published.semester;

    if (student.completedHours >= student.major.requiredHours) {
        throw new AppError('أنهيت متطلبات التخرج', 400);
    }
    if (myEnrollments.some((e) => e.semesterId === target.id)) {
        throw new AppError('تم اعتماد جدولك لهذا الفصل، لا يمكن تعديله', 400);
    }

    // حالة الطالب بكل مادة
    const passed = new Set();     // نجح فيها
    const registered = new Set(); // مسجّلها هسه (بنفترض رح ينجح)
    const taken = new Set();      // أخذها بأي حالة (المتطلب مستوفى)
    let registeredHours = 0;
    for (const e of myEnrollments) {
        taken.add(e.courseId);
        if (e.status === 'PASSED') passed.add(e.courseId);
        if (e.status === 'REGISTERED') {
            registered.add(e.courseId);
            registeredHours += e.course.creditHours;
        }
    }

    const [plan, draft] = await Promise.all([
        prisma.studyPlanCourse.findMany({
            where: { majorId: student.majorId },
            select: {
                courseId: true,
                course: { select: { code: true } },
                minCompletedHours: true,
                prerequisites: { select: { prerequisiteId: true, canBeConcurrent: true } },
            },
        }),
        prisma.scheduleDraft.findUnique({
            where: { studentId_semesterId: { studentId: userId, semesterId: target.id } },
            select: { id: true, items: { select: { section: { select: sectionFields } } } },
        }),
    ]);

    const effectiveHours = student.completedHours + registeredHours;
    const remainingHours = student.major.requiredHours - effectiveHours;
    const maxHours = target.term === 'SUMMER' ? SUMMER_MAX_HOURS : REGULAR_MAX_HOURS;

    return {
        target,
        draft,
        draftSections: draft ? draft.items.map((i) => i.section) : [],
        planByCourse: new Map(plan.map((p) => [p.courseId, p])),
        passed,
        registered,
        taken,
        effectiveHours,
        limit: Math.min(maxHours, remainingHours),
    };
}

// هل الطالب بيقدر ينزل هالمادة؟ (base = شعب المسودة اللي بنحسب عليها)
function isEligible(ctx, courseId, base) {
    const planCourse = ctx.planByCourse.get(courseId);
    if (!planCourse) return false;                        // مش من خطته
    if (isPlacementExam(planCourse.course.code)) return false; // امتحان المستوى مش مادة بتنسجّل
    if (ctx.passed.has(courseId)) return false;           // نجح فيها
    if (ctx.registered.has(courseId)) return false;       // مسجّلها هسه
    if (planCourse.minCompletedHours && ctx.effectiveHours < planCourse.minCompletedHours) return false;

    const inBase = new Set(base.map((s) => s.courseId));
    return planCourse.prerequisites.every(
        (p) => ctx.taken.has(p.prerequisiteId) || (p.canBeConcurrent && inBase.has(p.prerequisiteId)),
    );
}

// علامات الشعبة مقابل المسودة
function flagsFor(ctx, section, base) {
    const clash = base.find((s) => s.id !== section.id && overlaps(s, section));
    return {
        inDraft: base.some((s) => s.courseId === section.courseId),
        conflict: Boolean(clash),
        conflictWith: clash ? clash.course.code : null,
        exceedsLimit: sumHours(base) + section.course.creditHours > ctx.limit,
    };
}

// التحقق قبل الإضافة أو الاستبدال (الباك هو الحكم)
function assertCanAdd(ctx, section, base) {
    if (!isEligible(ctx, section.courseId, base)) {
        throw new AppError('لا يمكنك تسجيل هذه المادة (خارج خطتك أو متطلباتها غير مستوفاة)', 400);
    }
    const flags = flagsFor(ctx, section, base);
    if (flags.inDraft) throw new AppError('المادة موجودة في جدولك', 400);
    if (flags.conflict) throw new AppError(`تتعارض مع ${flags.conflictWith}`, 400);
    if (flags.exceedsLimit) throw new AppError(`تتجاوز الحد الأقصى (${ctx.limit} ساعة)`, 400);
}

// شعبة من الجريدة المنشورة للفصل المستهدف
async function findTargetSection(ctx, sectionId) {
    const section = await prisma.section.findFirst({
        where: { id: sectionId, semesterId: ctx.target.id, status: 'PUBLISHED' },
        select: sectionFields,
    });
    if (!section) throw new AppError('الشعبة غير موجودة في الجريدة المنشورة', 404);
    return section;
}

// =====================================================================
// 3) صفحة الجدول: GET /student/schedule
// =====================================================================
export const getStudentSchedule = asyncHandler(async (req, res) => {
    const userId = req.user.userId;

    // البيانات المستقلة عن بعض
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

    // الجدول الحالي (مع الساعات المكتبية للفصل الحالي)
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

    const courses = currentEnrollments.map(({ section }) => ({
        ...baseRow(section),
        doctor: section.instructor
            ? {
                name: section.instructor.name,
                officeHours: section.instructor.officeHours.map((o) => ({
                    day: DAY_NAMES[o.dayOfWeek],
                    time: `${hhmm(o.startTime)} - ${hhmm(o.endTime)}`,
                })),
            }
            : null,
    }));

    // الفصل المستهدف = فصل الجريدة المنشورة
    // ما في هدف إذا: ما في جريدة منشورة، أو الطالب متخرج، أو اعتمد جدوله لهالفصل
    const graduated = student.completedHours >= student.major.requiredHours;
    const targetSemester = published ? published.semester : null;
    const alreadyConfirmed = targetSemester
        ? myEnrollments.some((e) => e.semesterId === targetSemester.id)
        : false;

    let target = null;
    if (targetSemester && !graduated && !alreadyConfirmed) {
        const draft = await prisma.scheduleDraft.findUnique({
            where: { studentId_semesterId: { studentId: userId, semesterId: targetSemester.id } },
            select: {
                items: {
                    select: { section: { select: sectionFields } },
                    orderBy: { section: { course: { code: 'asc' } } },
                },
            },
        });

        const draftSections = draft ? draft.items.map((i) => i.section) : [];
        const items = draftSections.map((section) => {
            // تعارض جوا المسودة: ممكن يصير إذا الأدمن عدّل وقت شعبة بعد ما الطالب حطها
            const clash = draftSections.find((o) => o.id !== section.id && overlaps(o, section));
            return {
                ...baseRow(section),
                doctor: section.instructor ? { name: section.instructor.name } : null,
                conflictWith: clash ? clash.course.code : null,
            };
        });
        const firstClash = items.find((i) => i.conflictWith);

        // هل الاعتماد مسموح؟
        const isCurrent = targetSemester.id === current.id;
        const pending = myEnrollments.some((e) => e.status === 'REGISTERED' && e.semesterId !== targetSemester.id);

        // التعارض أول سبب، لأنه الشي الوحيد اللي الطالب بيقدر يصلحه هسه
        let confirmBlockedReason = null;
        if (firstClash) confirmBlockedReason = `في تعارض بين ${firstClash.code} و ${firstClash.conflictWith}، عدّل جدولك`;
        else if (!isCurrent) confirmBlockedReason = 'الاعتماد متاح بعد بدء الفصل وصدور علامات الفصل الحالي';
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
        current: { totalHours: courses.reduce((sum, c) => sum + c.hours, 0), courses },
        target,
    });
});

// =====================================================================
// 4) تعديل المسودة
// =====================================================================

// GET /student/schedule/options            قائمة الإضافة
// GET ...?replace=<sectionId>&mode=section  الشعب الثانية لنفس المادة
// GET ...?replace=<sectionId>&mode=time     المواد بنفس الخانة
export const getScheduleOptions = asyncHandler(async (req, res) => {
    const ctx = await loadContext(req.user.userId);

    let base = ctx.draftSections;
    let replaced = null;
    const mode = req.query.mode;

    if (req.query.replace !== undefined) {
        const replaceId = parseId(req.query.replace, 'رقم الشعبة غير صالح');
        if (mode !== 'section' && mode !== 'time') {
            throw new AppError('mode لازم يكون section أو time', 400);
        }
        replaced = ctx.draftSections.find((s) => s.id === replaceId);
        if (!replaced) throw new AppError('الشعبة غير موجودة في جدولك', 404);
        base = ctx.draftSections.filter((s) => s.id !== replaceId);
    }

    const sections = await prisma.section.findMany({
        where: { semesterId: ctx.target.id, status: 'PUBLISHED' },
        select: sectionFields,
        orderBy: [{ course: { code: 'asc' } }, { number: 'asc' }],
    });

    let candidates = sections;
    if (replaced && mode === 'section') {
        candidates = sections.filter((s) => s.courseId === replaced.courseId && s.id !== replaced.id);
    } else if (replaced && mode === 'time') {
        candidates = sections.filter((s) => s.courseId !== replaced.courseId && sameSlot(s, replaced));
    }

    const options = candidates
        .filter((s) => isEligible(ctx, s.courseId, base))
        .map((s) => ({
            ...baseRow(s),
            section: `شعبة ${s.number}`,
            doctor: s.instructor?.name ?? 'غير محدد',
            ...flagsFor(ctx, s, base),
        }));

    res.json({
        semester: { id: ctx.target.id, label: semesterLabel(ctx.target) },
        limit: ctx.limit,
        currentHours: sumHours(base),
        options,
    });
});

// POST /student/schedule/draft/items   body: { sectionId }
export const addDraftItem = asyncHandler(async (req, res) => {
    const sectionId = parseId(req.body.sectionId, 'رقم الشعبة غير صالح');
    const ctx = await loadContext(req.user.userId);
    const section = await findTargetSection(ctx, sectionId);

    assertCanAdd(ctx, section, ctx.draftSections);

    // أول إضافة بتنشئ المسودة
    const draft = await prisma.scheduleDraft.upsert({
        where: { studentId_semesterId: { studentId: req.user.userId, semesterId: ctx.target.id } },
        update: {},
        create: { studentId: req.user.userId, semesterId: ctx.target.id },
        select: { id: true },
    });
    await prisma.scheduleDraftItem.create({ data: { draftId: draft.id, sectionId } });

    res.status(201).json({ message: `تمت إضافة ${section.course.code}` });
});

// PATCH /student/schedule/draft/items/:sectionId   body: { newSectionId }
export const replaceDraftItem = asyncHandler(async (req, res) => {
    const oldId = parseId(req.params.sectionId, 'رقم الشعبة غير صالح');
    const newId = parseId(req.body.newSectionId, 'رقم الشعبة الجديدة غير صالح');
    if (oldId === newId) throw new AppError('اختر شعبة مختلفة', 400);

    const ctx = await loadContext(req.user.userId);
    if (!ctx.draftSections.some((s) => s.id === oldId)) {
        throw new AppError('الشعبة غير موجودة في جدولك', 404);
    }
    const section = await findTargetSection(ctx, newId);

    // نتحقق كأن القديمة طلعت
    const base = ctx.draftSections.filter((s) => s.id !== oldId);
    assertCanAdd(ctx, section, base);

    // حذف القديمة وإضافة الجديدة: يا الاثنين يا ولا وحدة
    await prisma.$transaction([
        prisma.scheduleDraftItem.deleteMany({ where: { draftId: ctx.draft.id, sectionId: oldId } }),
        prisma.scheduleDraftItem.create({ data: { draftId: ctx.draft.id, sectionId: newId } }),
    ]);

    res.json({ message: `تم الاستبدال بـ ${section.course.code} (شعبة ${section.number})` });
});

// DELETE /student/schedule/draft/items/:sectionId
export const removeDraftItem = asyncHandler(async (req, res) => {
    const sectionId = parseId(req.params.sectionId, 'رقم الشعبة غير صالح');
    const ctx = await loadContext(req.user.userId);

    const item = ctx.draftSections.find((s) => s.id === sectionId);
    if (!item) throw new AppError('الشعبة غير موجودة في جدولك', 404);

    await prisma.scheduleDraftItem.deleteMany({ where: { draftId: ctx.draft.id, sectionId } });

    res.json({ message: `تم حذف ${item.course.code}` });
});

// =====================================================================
// 5) الاعتماد: POST /student/schedule/confirm
// =====================================================================
export const confirmSchedule = asyncHandler(async (req, res) => {
    const userId = req.user.userId;
    const ctx = await loadContext(userId);

    // شروط الاعتماد (نفس أسباب المنع اللي بتعرضها صفحة الجدول)
    const current = await prisma.semester.findFirst({ where: { isCurrent: true }, select: { id: true } });
    if (ctx.target.id !== current.id) {
        throw new AppError('الاعتماد متاح بعد بدء الفصل وصدور علامات الفصل الحالي', 400);
    }
    if (ctx.registered.size > 0) {
        throw new AppError('لا يمكن الاعتماد قبل صدور علامات الفصل السابق', 400);
    }
    const items = ctx.draftSections;
    if (items.length === 0) {
        throw new AppError('أنشئ جدولاً مقترحاً أولاً', 400);
    }

    // إعادة التحقق من كل المسودة (ممكن شي تغيّر من وقت ما انبنت)
    for (const s of items) {
        const others = items.filter((o) => o.id !== s.id);

        if (!isEligible(ctx, s.courseId, others)) {
            throw new AppError(`لا يمكن تسجيل ${s.course.code}: متطلباتها غير مستوفاة، عدّل جدولك`, 400);
        }
        if (others.some((o) => o.courseId === s.courseId)) {
            throw new AppError(`المادة ${s.course.code} مكررة في جدولك`, 400);
        }
        const clash = others.find((o) => overlaps(o, s));
        if (clash) {
            throw new AppError(`${s.course.code} تتعارض مع ${clash.course.code}`, 400);
        }
    }

    const totalHours = sumHours(items);
    if (totalHours > ctx.limit) {
        throw new AppError(`مجموع الساعات ${totalHours} يتجاوز الحد الأقصى (${ctx.limit} ساعة)`, 400);
    }

    // المسودة بتصير تسجيلات رسمية، والمسودة بتنحذف: يا الاثنين يا ولا وحدة
    await prisma.$transaction([
        prisma.enrollment.createMany({
            data: items.map((s) => ({
                studentId: userId,
                courseId: s.courseId,
                semesterId: ctx.target.id,
                sectionId: s.id,
                status: 'REGISTERED',
            })),
        }),
        prisma.scheduleDraft.delete({ where: { id: ctx.draft.id } }),
    ]);

    res.status(201).json({
        message: `تم اعتماد جدول ${semesterLabel(ctx.target)}`,
        courses: items.length,
        totalHours,
    });
});