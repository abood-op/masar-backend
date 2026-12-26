import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { findNextSemester, semesterLabel } from './section.js';
import { slotsForCourse, isLabCourse, minutesOf, toHHMM, timeOf, daysLabel } from '../utils/timeSlots.js';
import { isPlacementExam } from '../utils/placement.js';

// =====================================================================
// إضافة وتعديل شعب جريدة الفصل الجاي (الأدمن)
// إضافة:
// 1) GET   /admin/gazette/sections/form-data            ← بيانات النافذة (مواد، دكاترة، قاعات)
// 2) GET   /admin/gazette/sections/times                ← أوقات المادة مع فحص التعارض
// 3) POST  /admin/gazette/sections                      ← الحفظ
// تعديل:
// 4) GET   /admin/gazette/sections/:sectionId           ← بيانات الشعبة الحالية
// 5) GET   /admin/gazette/sections/:sectionId/times     ← الأوقات (الشعبة مستثناة من الفحص)
// 6) PATCH /admin/gazette/sections/:sectionId           ← حفظ التعديل
// حذف:
// 7) DELETE /admin/gazette/sections/:sectionId          ← حذف الشعبة
// =====================================================================

const ROOM_TYPE_LABELS = { LECTURE_HALL: 'قاعة', LAB: 'مختبر' };

const parseId = (value, name) => {
    const id = Number(value);
    if (!Number.isInteger(id) || id <= 0) throw new AppError(`${name} لازم يكون رقم صحيح`, 400);
    return id;
};

// دكتور متاح بالفصل: حسابه فعّال، وما عنده إعداد isAvailable = false (اللي ما إله إعداد بنعتبره متاح)
export const availableInstructorWhere = (semesterId) => ({
    user: { isActive: true },
    NOT: { semesterSettings: { some: { semesterId, isAvailable: false } } },
});

// بيجيب الدكتور والقاعة وبيتأكد إنهم موجودين وإنه الدكتور متاح
async function loadInstructorAndRoom(semesterId, instructorId, roomId) {
    const [instructor, room] = await Promise.all([
        prisma.instructor.findFirst({
            where: { userId: instructorId, ...availableInstructorWhere(semesterId) },
            select: { userId: true, name: true },
        }),
        prisma.room.findUnique({ where: { id: roomId }, select: { id: true, name: true } }),
    ]);

    if (!instructor) throw new AppError('الدكتور غير موجود أو غير متاح بهاد الفصل', 404);
    if (!room) throw new AppError('القاعة غير موجودة', 404);
    return { instructor, room };
}

// بيجيب المادة والدكتور والقاعة (للإضافة)
async function loadSelection(semesterId, courseId, instructorId, roomId) {
    const [course, rest] = await Promise.all([
        prisma.course.findUnique({ where: { id: courseId }, select: { id: true, code: true, name: true, creditHours: true } }),
        loadInstructorAndRoom(semesterId, instructorId, roomId),
    ]);

    if (!course) throw new AppError('المادة غير موجودة', 404);
    if (isPlacementExam(course.code)) throw new AppError('امتحانات المستوى ما إلها شعب', 400);
    return { course, ...rest };
}

// شعبة من جريدة الفصل الجاي (للتعديل). شعبة من فصل ثاني = 404
async function loadGazetteSection(semesterId, sectionId) {
    const section = await prisma.section.findFirst({
        where: { id: sectionId, semesterId },
        select: {
            id: true,
            number: true,
            status: true,
            days: true,
            startTime: true,
            endTime: true,
            course: { select: { id: true, code: true, name: true, creditHours: true } },
            instructor: { select: { userId: true, name: true } },
            room: { select: { id: true, name: true } },
            _count: { select: { draftItems: true } }, // كم طالب حاطها بمسودته
        },
    });

    if (!section) throw new AppError('الشعبة غير موجودة بجريدة الفصل الجاي', 404);
    return section;
}

// شعب الفصل اللي ممكن تتعارض: شعب نفس الدكتور + شعب نفس القاعة
// db = prisma أو tx، و excludeSectionId = الشعبة اللي بنعدّلها (ما بتتعارض مع نفسها)
async function findBusySections(db, semesterId, instructorId, roomId, excludeSectionId) {
    const sections = await db.section.findMany({
        where: {
            semesterId,
            id: excludeSectionId ? { not: excludeSectionId } : undefined,
            OR: [{ instructorId }, { roomId }],
        },
        select: {
            number: true,
            instructorId: true,
            roomId: true,
            days: true,
            startTime: true,
            endTime: true,
            course: { select: { code: true, name: true } },
        },
    });

    return sections.map((s) => ({
        ...s,
        start: minutesOf(s.startTime),
        end: minutesOf(s.endTime),
        label: `${s.course.code} ${s.course.name} (شعبة ${s.number})`,
    }));
}

// أسباب منع الوقت (مصفوفة فاضية = الوقت متاح)
function slotConflicts(slot, busy, instructorId, roomId) {
    const reasons = [];
    for (const s of busy) {
        const overlap = s.days.some((d) => slot.days.includes(d)) && slot.start < s.end && s.start < slot.end;
        if (!overlap) continue;
        if (s.instructorId === instructorId) reasons.push(`الدكتور عنده ${s.label} بهاد الوقت`);
        if (s.roomId === roomId) reasons.push(`القاعة محجوزة لـ ${s.label} بهاد الوقت`);
    }
    return reasons;
}

// نفس الأيام ونفس البداية والنهاية
const sameSlot = (a, b) => a.days.join(',') === [...b.days].sort((x, y) => x - y).join(',') && a.start === b.start && a.end === b.end;

// قائمة الأوقات للفرونت. currentSlot (للتعديل) بيعلّم وقت الشعبة الحالي بـ current: true
function buildTimes(course, busy, instructorId, roomId, currentSlot = null) {
    return slotsForCourse(course).map((slot) => {
        const reasons = slotConflicts(slot, busy, instructorId, roomId);
        return {
            days: slot.days,
            daysLabel: daysLabel(slot.days),
            start: toHHMM(slot.start),
            end: toHHMM(slot.end),
            available: reasons.length === 0,
            current: currentSlot ? sameSlot(slot, currentSlot) : false,
            reasons,
        };
    });
}

// بيفحص days و start من الـ body، وبيرجّع الوقت المطابق من أوقات المادة
function parseSlot(body, course) {
    const { days, start } = body;

    if (!Array.isArray(days) || days.length === 0 || !days.every(Number.isInteger)) {
        throw new AppError('days لازم تكون مصفوفة أرقام، مثل [0, 2, 4]', 400);
    }
    if (typeof start !== 'string' || !/^\d{2}:\d{2}$/.test(start)) {
        throw new AppError('start لازم يكون بصيغة HH:MM، مثل "08:30"', 400);
    }

    const wantedDays = [...days].sort((a, b) => a - b).join(',');
    const slot = slotsForCourse(course).find(
        (s) => s.days.join(',') === wantedDays && toHHMM(s.start) === start,
    );
    if (!slot) throw new AppError('هاد الوقت مش من الأوقات المسموحة لهاي المادة', 400);
    return slot;
}

// بيشغّل الحفظ بـ transaction من نوع Serializable
// لو أدمنين حفظوا بنفس اللحظة، وحدة من العمليتين بتفشل بدل ما يصير تعارض أو رقم مكرر
async function saveSerializable(work) {
    try {
        return await prisma.$transaction(work, { isolationLevel: 'Serializable' });
    } catch (err) {
        // P2002 = رقم شعبة مكرر، P2034 = تعارض مع عملية ثانية بنفس اللحظة
        if (err.code === 'P2002' || err.code === 'P2034') {
            throw new AppError('صار تعديل على الجريدة بنفس اللحظة، جرّب مرة ثانية', 409);
        }
        throw err;
    }
}

// شكل الشعبة بالرد (نفس شكل صفوف الجريدة)
const sectionRow = ({ id, number, status }, course, instructor, room, slot) => ({
    id,
    code: course.code,
    name: course.name,
    section: `شعبة ${number}`,
    doctor: instructor.name,
    days: daysLabel(slot.days),
    time: `${toHHMM(slot.start)} - ${toHHMM(slot.end)}`,
    room: room.name,
    status,
});

// =====================================================================
// إضافة
// =====================================================================

// ---------------------------------------------------------------------
// 1) GET /admin/gazette/sections/form-data
// ---------------------------------------------------------------------
export const getSectionFormData = asyncHandler(async (req, res) => {
    const semester = await findNextSemester();

    const [courses, numbers, instructors, rooms] = await Promise.all([
        prisma.course.findMany({
            select: { id: true, code: true, name: true, creditHours: true },
            orderBy: { code: 'asc' },
        }),
        // أكبر رقم شعبة وعدد الشعب لكل مادة بجريدة الفصل الجاي
        prisma.section.groupBy({
            by: ['courseId'],
            where: { semesterId: semester.id },
            _max: { number: true },
            _count: { _all: true },
        }),
        prisma.instructor.findMany({
            where: availableInstructorWhere(semester.id),
            select: { userId: true, name: true, major: { select: { name: true } } },
            orderBy: { name: 'asc' },
        }),
        prisma.room.findMany({
            select: { id: true, name: true, type: true, capacity: true },
            orderBy: [{ type: 'asc' }, { name: 'asc' }],
        }),
    ]);

    const byCourse = new Map(numbers.map((n) => [n.courseId, n]));

    res.json({
        semester: { id: semester.id, label: semesterLabel(semester) },
        // امتحانات المستوى مش مواد بتنسجّل، فما بتطلع بالقائمة
        courses: courses.filter((c) => !isPlacementExam(c.code)).map((c) => {
            const n = byCourse.get(c.id);
            return {
                courseId: c.id,
                code: c.code,
                name: c.name,
                hours: c.creditHours,
                isLab: isLabCourse(c),
                sectionsCount: n?._count._all ?? 0,
                nextSectionNumber: (n?._max.number ?? 0) + 1,
            };
        }),
        instructors: instructors.map((i) => ({
            instructorId: i.userId,
            name: i.name,
            department: i.major.name,
        })),
        rooms: rooms.map((r) => ({
            roomId: r.id,
            name: r.name,
            type: r.type,
            typeLabel: ROOM_TYPE_LABELS[r.type],
            capacity: r.capacity,
        })),
    });
});

// ---------------------------------------------------------------------
// 2) GET /admin/gazette/sections/times?courseId=&instructorId=&roomId=
// ---------------------------------------------------------------------
export const getSectionTimes = asyncHandler(async (req, res) => {
    const courseId = parseId(req.query.courseId, 'courseId');
    const instructorId = parseId(req.query.instructorId, 'instructorId');
    const roomId = parseId(req.query.roomId, 'roomId');

    const semester = await findNextSemester();
    const { course } = await loadSelection(semester.id, courseId, instructorId, roomId);
    const busy = await findBusySections(prisma, semester.id, instructorId, roomId);
    const times = buildTimes(course, busy, instructorId, roomId);

    res.json({
        course: { courseId: course.id, code: course.code, name: course.name, isLab: isLabCourse(course) },
        availableCount: times.filter((t) => t.available).length,
        times,
    });
});

// ---------------------------------------------------------------------
// 3) POST /admin/gazette/sections
// body: { courseId, instructorId, roomId, days: [0,2,4], start: "08:30" }
// ---------------------------------------------------------------------
export const createSection = asyncHandler(async (req, res) => {
    const courseId = parseId(req.body.courseId, 'courseId');
    const instructorId = parseId(req.body.instructorId, 'instructorId');
    const roomId = parseId(req.body.roomId, 'roomId');

    const semester = await findNextSemester();
    const { course, instructor, room } = await loadSelection(semester.id, courseId, instructorId, roomId);
    const slot = parseSlot(req.body, course);

    const section = await saveSerializable(async (tx) => {
        const busy = await findBusySections(tx, semester.id, instructorId, roomId);
        const reasons = slotConflicts(slot, busy, instructorId, roomId);
        if (reasons.length > 0) throw new AppError(reasons.join('، '), 409);

        const [last, anySection] = await Promise.all([
            tx.section.aggregate({
                where: { semesterId: semester.id, courseId },
                _max: { number: true },
            }),
            // الشعبة الجديدة بتاخذ حالة الجريدة (منشورة أو مسودة)
            tx.section.findFirst({ where: { semesterId: semester.id }, select: { status: true } }),
        ]);

        return tx.section.create({
            data: {
                semesterId: semester.id,
                courseId,
                number: (last._max.number ?? 0) + 1,
                instructorId,
                roomId,
                days: slot.days,
                startTime: timeOf(slot.start),
                endTime: timeOf(slot.end),
                status: anySection?.status ?? 'DRAFT',
            },
            select: { id: true, number: true, status: true },
        });
    });

    res.status(201).json({
        message: `تمت إضافة ${course.code} ${course.name} شعبة ${section.number}`,
        section: sectionRow(section, course, instructor, room, slot),
    });
});

// =====================================================================
// تعديل
// =====================================================================

// ---------------------------------------------------------------------
// 4) GET /admin/gazette/sections/:sectionId
// ---------------------------------------------------------------------
export const getGazetteSection = asyncHandler(async (req, res) => {
    const sectionId = parseId(req.params.sectionId, 'sectionId');
    const semester = await findNextSemester();
    const s = await loadGazetteSection(semester.id, sectionId);

    res.json({
        semester: { id: semester.id, label: semesterLabel(semester) },
        section: {
            sectionId: s.id,
            number: s.number,
            status: s.status,
            course: {
                courseId: s.course.id,
                code: s.course.code,
                name: s.course.name,
                hours: s.course.creditHours,
                isLab: isLabCourse(s.course),
            },
            instructorId: s.instructor?.userId ?? null,
            instructorName: s.instructor?.name ?? null,
            roomId: s.room.id,
            roomName: s.room.name,
            days: [...s.days].sort((a, b) => a - b),
            daysLabel: daysLabel(s.days),
            start: toHHMM(minutesOf(s.startTime)),
            end: toHHMM(minutesOf(s.endTime)),
            inDrafts: s._count.draftItems,
        },
    });
});

// ---------------------------------------------------------------------
// 5) GET /admin/gazette/sections/:sectionId/times?instructorId=&roomId=
// ---------------------------------------------------------------------
export const getGazetteSectionTimes = asyncHandler(async (req, res) => {
    const sectionId = parseId(req.params.sectionId, 'sectionId');
    const instructorId = parseId(req.query.instructorId, 'instructorId');
    const roomId = parseId(req.query.roomId, 'roomId');

    const semester = await findNextSemester();
    const [s] = await Promise.all([
        loadGazetteSection(semester.id, sectionId),
        loadInstructorAndRoom(semester.id, instructorId, roomId),
    ]);

    const busy = await findBusySections(prisma, semester.id, instructorId, roomId, sectionId);
    const currentSlot = { days: s.days, start: minutesOf(s.startTime), end: minutesOf(s.endTime) };
    const times = buildTimes(s.course, busy, instructorId, roomId, currentSlot);

    res.json({
        course: { courseId: s.course.id, code: s.course.code, name: s.course.name, isLab: isLabCourse(s.course) },
        availableCount: times.filter((t) => t.available).length,
        times,
    });
});

// ---------------------------------------------------------------------
// 6) PATCH /admin/gazette/sections/:sectionId
// body: { instructorId, roomId, days: [1,3], start: "10:00" }
// المادة ورقم الشعبة وحالتها ما بيتغيروا
// ---------------------------------------------------------------------
export const updateGazetteSection = asyncHandler(async (req, res) => {
    const sectionId = parseId(req.params.sectionId, 'sectionId');
    const instructorId = parseId(req.body.instructorId, 'instructorId');
    const roomId = parseId(req.body.roomId, 'roomId');

    const semester = await findNextSemester();
    const [s, { instructor, room }] = await Promise.all([
        loadGazetteSection(semester.id, sectionId),
        loadInstructorAndRoom(semester.id, instructorId, roomId),
    ]);
    const slot = parseSlot(req.body, s.course);

    const updated = await saveSerializable(async (tx) => {
        const busy = await findBusySections(tx, semester.id, instructorId, roomId, sectionId);
        const reasons = slotConflicts(slot, busy, instructorId, roomId);
        if (reasons.length > 0) throw new AppError(reasons.join('، '), 409);

        return tx.section.update({
            where: { id: sectionId },
            data: {
                instructorId,
                roomId,
                days: slot.days,
                startTime: timeOf(slot.start),
                endTime: timeOf(slot.end),
            },
            select: { id: true, number: true, status: true },
        });
    });

    res.json({
        message: `تم تعديل ${s.course.code} ${s.course.name} شعبة ${updated.number}`,
        section: sectionRow(updated, s.course, instructor, room, slot),
    });
});

// =====================================================================
// حذف
// =====================================================================

// ---------------------------------------------------------------------
// 7) DELETE /admin/gazette/sections/:sectionId
// الشعبة بتنشال من مسودات الطلاب لحالها (onDelete: Cascade بالسكيما)
// ---------------------------------------------------------------------
export const deleteGazetteSection = asyncHandler(async (req, res) => {
    const sectionId = parseId(req.params.sectionId, 'sectionId');

    const semester = await findNextSemester();
    const s = await loadGazetteSection(semester.id, sectionId);

    // deleteMany بدل delete: لو أدمن ثاني حذفها بنفس اللحظة، بيرجع count = 0 بدل خطأ 500
    const { count } = await prisma.section.deleteMany({ where: { id: sectionId, semesterId: semester.id } });
    if (count === 0) throw new AppError('الشعبة غير موجودة بجريدة الفصل الجاي', 404);

    res.json({
        message: `تم حذف ${s.course.code} ${s.course.name} شعبة ${s.number}`,
        removedFromDrafts: s._count.draftItems,
    });
});