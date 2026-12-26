import os from 'node:os';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { findNextSemester, semesterLabel } from './section.js';
import { availableInstructorWhere } from './gazetteSection.js';

// =====================================================================
// توليد جريدة الفصل الجاي بالـ AI: تفضيلات الأدمن + حالة آخر تشغيل
// 1) GET   /admin/course-offerings              ← مواد الكلية: مطروحة؟ وين بتنعطى؟ كم دكتور بيقدر يدرّسها؟
// 2) PATCH /admin/course-offerings/:courseId    ← طرح/إلغاء طرح مادة، أو تغيير مكانها   body: { offered?, roomType? }
// 3) GET   /admin/college-rules                 ← قواعد التوليد
// 4) PATCH /admin/college-rules                 ← حفظ القواعد (أي حقل منهم)
// 5) GET   /admin/ai-limits/college             ← الموارد + معلومات جهاز السيرفر
// 6) PATCH /admin/ai-limits/college             ← حفظ الموارد   body: { cores?, ramMb?, timeLimitMinutes? }
// 7) GET   /admin/gazette/generate/latest       ← بطاقة الحالة: الفحص قبل البدء + آخر تشغيل
// =====================================================================

const ROOM_TYPES = ['CLASSROOM', 'LAB', 'BOTH', 'ONLINE', 'NO_ROOM'];
// المشاريع والتدريب: مكانهم ثابت (بدون قاعة) وما بيتغير من الواجهة
const FIXED_ROOM_KINDS = ['FIELD_TRAINING', 'GRADUATION_PROJECT'];

const PERCENT_RULES = ['minimumSectionFillPercent', 'minimumCourseFillPercent'];
const SWITCH_RULES = ['extraOnlyAfterBaseFull', 'extraSharedEvenly', 'studentsMayMissCourses', 'sectionsMayHaveNoTeacher'];

const MAX_MINUTES = 1440; // يوم كامل
const DEFAULT_LIMITS = { cores: 8, ramMb: null, timeLimitSeconds: 120 * 60 }; // لو صف COLLEGE مش موجود

// ---------------------------------------------------------------------
// مساعدات
// ---------------------------------------------------------------------

// مواد الكلية للفصل الجاي مع حالة الطرح وعدد الدكاترة اللي بيقدروا يدرّسوها
// المادة اللي ما إلها صف بـ course_offerings بتنحسب مطروحة (نفس قاعدة الـ AI: offered مش موجودة = مطروحة)
// الدكتور بينحسب إذا: حسابه فعّال + متاح الفصل الجاي + حاطط المادة بـ «المواد اللي بقدر أدرّسها» لنفس الفصل
async function loadOfferings(semesterId) {
    const [courses, offerings, preferences] = await Promise.all([
        prisma.course.findMany({
            where: { scheduledByCollege: true },
            select: { id: true, code: true, name: true, creditHours: true, kind: true, roomType: true },
            orderBy: { code: 'asc' },
        }),
        prisma.courseOffering.findMany({
            where: { semesterId },
            select: { courseId: true, offered: true },
        }),
        prisma.instructorCoursePreference.findMany({
            where: { semesterId, course: { scheduledByCollege: true }, instructor: availableInstructorWhere(semesterId) },
            select: { courseId: true },
        }),
    ]);

    const offeredById = new Map(offerings.map((o) => [o.courseId, o.offered]));
    const teachersById = new Map();
    for (const p of preferences) teachersById.set(p.courseId, (teachersById.get(p.courseId) || 0) + 1);

    return courses.map((c) => offeringRow(c, offeredById.get(c.id) ?? true, teachersById.get(c.id) || 0));
}

const offeringRow = (course, offered, qualifiedInstructors) => ({
    courseId: course.id,
    code: course.code,
    name: course.name,
    hours: course.creditHours,
    kind: course.kind,
    roomType: course.roomType,
    offered,
    qualifiedInstructors,
});

// الفحص قبل البدء: نفس الشروط اللي رح نفحصها بـ POST /admin/gazette/generate (الخطوة 4)
export async function runPrecheck(semesterId) {
    const [courses, activeInstructors] = await Promise.all([
        loadOfferings(semesterId),
        prisma.instructor.count({ where: availableInstructorWhere(semesterId) }),
    ]);
    const offered = courses.filter((c) => c.offered);

    const issues = offered
        .filter((c) => c.qualifiedInstructors === 0)
        .map((c) => `المادة ${c.code} ${c.name} ما إلها دكتور حاططها بالمواد اللي بقدر أدرّسها`);
    if (offered.length === 0) issues.push('ما في ولا مادة مطروحة');
    if (activeInstructors === 0) issues.push('ما في ولا دكتور فعّال ومتاح الفصل الجاي');

    return { ok: issues.length === 0, issues, offeredCourses: offered.length, activeInstructors };
}

// صف القواعد الوحيد (id = 1): إذا مش موجود بينعمل بالقيم الافتراضية تبعت السكيما
const loadRules = () => prisma.collegeRules.upsert({ where: { id: 1 }, update: {}, create: { id: 1 } });

const rulesResponse = (r) => Object.fromEntries([...PERCENT_RULES, ...SWITCH_RULES].map((k) => [k, r[k]]));

// معلومات جهاز السيرفر (نفس الجهاز اللي بيشتغل عليه الـ AI)
// تحديد الرام بيشتغل على Linux بس، فعلى غيره الـ AI بياخد أعلى قيمة تلقائياً
export const machineInfo = () => ({
    cores: os.availableParallelism(),
    ramMb: Math.floor(os.totalmem() / 1024 / 1024),
    os: process.platform,
    ramConfigurable: process.platform === 'linux',
});

// الموارد زي ما الواجهة بتعرضها (دقائق)، ومحصورة بحدود الجهاز
export const limitsResponse = (row, machine) => ({
    cores: Math.min(row.cores, machine.cores),
    ramMb: machine.ramConfigurable ? Math.min(row.ramMb ?? machine.ramMb, machine.ramMb) : machine.ramMb,
    timeLimitMinutes: Math.round(row.timeLimitSeconds / 60),
});

export const loadLimitsRow = async () =>
    (await prisma.optimizerLimit.findUnique({ where: { kind: 'COLLEGE' } })) ?? { kind: 'COLLEGE', ...DEFAULT_LIMITS };

// شكل التشغيل اللي بتستقبله بطاقة الحالة
export const runResponse = (run) =>
    run && {
        id: run.id,
        status: run.status,
        startedAt: run.startedAt,
        finishedAt: run.finishedAt,
        startedBy: run.startedBy ? { name: run.startedBy.admin?.name ?? run.startedBy.universityId } : null,
        limits: run.limits,
        error: run.error,
        summary: run.summary,
    };

const RUN_SELECT = {
    id: true,
    status: true,
    startedAt: true,
    finishedAt: true,
    limits: true,
    error: true,
    summary: true,
    startedBy: { select: { universityId: true, admin: { select: { name: true } } } },
};

// حالة جريدة الفصل: PUBLISHED أو DRAFT، أو null إذا ما فيها شعب
const gazetteStatusOf = async (semesterId) =>
    (await prisma.section.findFirst({ where: { semesterId }, select: { status: true } }))?.status ?? null;

// ---------------------------------------------------------------------
// 1) GET /admin/course-offerings
// ---------------------------------------------------------------------
export const getCourseOfferings = asyncHandler(async (req, res) => {
    const semester = await findNextSemester();
    const courses = await loadOfferings(semester.id);

    res.json({
        semester: { id: semester.id, label: semesterLabel(semester) },
        offeredCount: courses.filter((c) => c.offered).length,
        total: courses.length,
        courses,
    });
});

// ---------------------------------------------------------------------
// 2) PATCH /admin/course-offerings/:courseId   body: { offered?, roomType? }
// offered: للفصل الجاي بس (صف بـ course_offerings)
// roomType: صفة المادة نفسها (عمود بـ courses)، فبتضل للفصول الجاية كمان
// ---------------------------------------------------------------------
export const updateCourseOffering = asyncHandler(async (req, res) => {
    const courseId = Number(req.params.courseId);
    if (!Number.isInteger(courseId) || courseId <= 0) throw new AppError('courseId لازم يكون رقم صحيح', 400);

    const { offered, roomType } = req.body;
    if (offered === undefined && roomType === undefined) throw new AppError('ابعت offered أو roomType', 400);
    if (offered !== undefined && typeof offered !== 'boolean') throw new AppError('offered لازم يكون true أو false', 400);
    if (roomType !== undefined && !ROOM_TYPES.includes(roomType)) {
        throw new AppError(`roomType لازم يكون واحد من: ${ROOM_TYPES.join(', ')}`, 400);
    }

    const course = await prisma.course.findUnique({
        where: { id: courseId },
        select: { id: true, code: true, name: true, creditHours: true, kind: true, roomType: true, scheduledByCollege: true },
    });
    if (!course || !course.scheduledByCollege) throw new AppError('المادة مش من مواد الكلية', 404);
    if (roomType !== undefined && roomType !== course.roomType && FIXED_ROOM_KINDS.includes(course.kind)) {
        throw new AppError('المشاريع والتدريب الميداني مكانهم ثابت (بدون قاعة)', 400);
    }

    const semester = await findNextSemester();
    const [updatedCourse, offering] = await prisma.$transaction([
        prisma.course.update({
            where: { id: courseId },
            data: roomType !== undefined ? { roomType } : {},
            select: { id: true, code: true, name: true, creditHours: true, kind: true, roomType: true },
        }),
        offered !== undefined
            ? prisma.courseOffering.upsert({
                where: { semesterId_courseId: { semesterId: semester.id, courseId } },
                update: { offered },
                create: { semesterId: semester.id, courseId, offered },
                select: { offered: true },
            })
            : prisma.courseOffering.findUnique({
                where: { semesterId_courseId: { semesterId: semester.id, courseId } },
                select: { offered: true },
            }),
    ]);

    const qualifiedInstructors = await prisma.instructorCoursePreference.count({
        where: { semesterId: semester.id, courseId, instructor: availableInstructorWhere(semester.id) },
    });

    res.json({
        message: `تم تحديث ${course.code} ${course.name}`,
        course: offeringRow(updatedCourse, offering?.offered ?? true, qualifiedInstructors),
    });
});

// ---------------------------------------------------------------------
// 3) GET /admin/college-rules
// ---------------------------------------------------------------------
export const getCollegeRules = asyncHandler(async (req, res) => {
    res.json({ rules: rulesResponse(await loadRules()) });
});

// ---------------------------------------------------------------------
// 4) PATCH /admin/college-rules   body: أي حقل من القواعد
// ---------------------------------------------------------------------
export const updateCollegeRules = asyncHandler(async (req, res) => {
    const data = {};
    for (const k of PERCENT_RULES) {
        if (req.body[k] === undefined) continue;
        if (!Number.isInteger(req.body[k]) || req.body[k] < 0 || req.body[k] > 99) {
            throw new AppError(`${k} لازم يكون رقم صحيح من 0 لـ 99`, 400);
        }
        data[k] = req.body[k];
    }
    for (const k of SWITCH_RULES) {
        if (req.body[k] === undefined) continue;
        if (typeof req.body[k] !== 'boolean') throw new AppError(`${k} لازم يكون true أو false`, 400);
        data[k] = req.body[k];
    }
    if (Object.keys(data).length === 0) throw new AppError('ابعت قاعدة وحدة على الأقل', 400);

    const rules = await prisma.collegeRules.upsert({ where: { id: 1 }, update: data, create: { id: 1, ...data } });
    res.json({ message: 'تم حفظ قواعد التوليد', rules: rulesResponse(rules) });
});

// ---------------------------------------------------------------------
// 5) GET /admin/ai-limits/college
// ---------------------------------------------------------------------
export const getCollegeLimits = asyncHandler(async (req, res) => {
    const machine = machineInfo();
    res.json({ limits: limitsResponse(await loadLimitsRow(), machine), machine });
});

// ---------------------------------------------------------------------
// 6) PATCH /admin/ai-limits/college   body: { cores?, ramMb?, timeLimitMinutes? }
// ramMb بينحفظ على Linux بس (على Windows بنتجاهله: الـ AI بياخد أعلى قيمة)
// ---------------------------------------------------------------------
export const updateCollegeLimits = asyncHandler(async (req, res) => {
    const machine = machineInfo();
    const { cores, ramMb, timeLimitMinutes } = req.body;
    const data = {};

    if (cores !== undefined) {
        if (!Number.isInteger(cores) || cores < 1 || cores > machine.cores) {
            throw new AppError(`الأنوية لازم تكون من 1 لـ ${machine.cores}`, 400);
        }
        data.cores = cores;
    }
    if (timeLimitMinutes !== undefined) {
        if (!Number.isInteger(timeLimitMinutes) || timeLimitMinutes < 1 || timeLimitMinutes > MAX_MINUTES) {
            throw new AppError(`الوقت لازم يكون رقم صحيح من 1 لـ ${MAX_MINUTES} دقيقة`, 400);
        }
        data.timeLimitSeconds = timeLimitMinutes * 60;
    }
    if (ramMb !== undefined && machine.ramConfigurable) {
        if (!Number.isInteger(ramMb) || ramMb < 512 || ramMb > machine.ramMb) {
            throw new AppError(`الرام لازم تكون من 512 لـ ${machine.ramMb} MB`, 400);
        }
        data.ramMb = ramMb;
    }
    if (cores === undefined && timeLimitMinutes === undefined && ramMb === undefined) {
        throw new AppError('ابعت cores أو ramMb أو timeLimitMinutes', 400);
    }

    const row = await prisma.optimizerLimit.upsert({
        where: { kind: 'COLLEGE' },
        update: data,
        create: { kind: 'COLLEGE', ...DEFAULT_LIMITS, ...data },
    });
    res.json({ message: 'تم حفظ موارد التشغيل', limits: limitsResponse(row, machine) });
});

// ---------------------------------------------------------------------
// 7) GET /admin/gazette/generate/latest
// الواجهة بتطلبه كل 30 ثانية وهو شغّال، فخفيف: آخر تشغيل + الفحص قبل البدء
// ---------------------------------------------------------------------
export const getLatestGeneration = asyncHandler(async (req, res) => {
    const semester = await findNextSemester();
    const [gazetteStatus, precheck, run] = await Promise.all([
        gazetteStatusOf(semester.id),
        runPrecheck(semester.id),
        prisma.aiRun.findFirst({
            where: { semesterId: semester.id, kind: 'COLLEGE' },
            orderBy: { startedAt: 'desc' },
            select: RUN_SELECT,
        }),
    ]);

    res.json({
        semester: { id: semester.id, label: semesterLabel(semester) },
        gazetteStatus,
        precheck,
        run: runResponse(run),
    });
});