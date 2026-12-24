import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { closeSemester } from '../utils/closeSemester.js';
import { readGradesFile } from '../utils/gradesFile.js';
import { semesterLabel } from './section.js';

// =====================================================================
// مركز التحكم بالنظام (الأدمن)
// 1) GET   /admin/control-center               ← كل الصفحة بطلب واحد
// 2) PATCH /admin/instructors/:id/status       ← تفعيل وتعطيل حساب دكتور   body: { isActive }
// (إنهاء الفصل نفسه: POST /admin/semester/close بملف semesterClose.js)
// =====================================================================

const RANK_LABELS = {
    LECTURER: 'مدرس',
    ASSISTANT_PROFESSOR: 'أستاذ مساعد',
    ASSOCIATE_PROFESSOR: 'أستاذ مشارك',
    PROFESSOR: 'أستاذ دكتور',
};

// الحالي، والفصل اللي بعده، والفصول اللي قبله (الأرشيف) من نفس السلسلة
async function loadSemesters() {
    const semesters = await prisma.semester.findMany({
        orderBy: [{ academicYear: 'asc' }, { term: 'asc' }],
        select: { id: true, academicYear: true, term: true, isCurrent: true, closedAt: true },
    });
    const index = semesters.findIndex((s) => s.isCurrent);
    if (index === -1) throw new AppError('ما في فصل حالي بالداتا بيس', 404);
    return {
        current: semesters[index],
        next: semesters[index + 1] ?? null,
        past: semesters.slice(0, index).reverse(), // الأحدث أول
    };
}

// ---------- الطلاب ----------
async function loadStudents(currentId) {
    const [majors, byYear, registered] = await Promise.all([
        prisma.major.findMany({
            select: { id: true, name: true, requiredHours: true, _count: { select: { students: true } } },
            orderBy: { code: 'asc' },
        }),
        prisma.student.groupBy({ by: ['entryYear'], _count: { _all: true }, orderBy: { entryYear: 'asc' } }),
        prisma.student.count({ where: { enrollments: { some: { semesterId: currentId } } } }),
    ]);

    // اللي أنهوا ساعات خطتهم: كل تخصص إله عدد ساعات مختلف، فبنعدّ لكل تخصص لحاله
    const finished = await Promise.all(
        majors.map((m) => prisma.student.count({ where: { majorId: m.id, completedHours: { gte: m.requiredHours } } })),
    );

    return {
        total: majors.reduce((sum, m) => sum + m._count.students, 0),
        registeredThisSemester: registered,
        finishedRequirements: finished.reduce((sum, n) => sum + n, 0),
        byMajor: majors.map((m) => ({ major: m.name, count: m._count.students })),
        byEntryYear: byYear.map((y) => ({ year: y.entryYear, count: y._count._all })),
    };
}

// ---------- الدكاترة ----------
async function loadInstructors(currentId, nextId) {
    const [instructors, sectionCounts] = await Promise.all([
        prisma.instructor.findMany({
            select: {
                userId: true,
                name: true,
                academicRank: true,
                major: { select: { name: true } },
                user: { select: { universityId: true, isActive: true } },
                // إعداده ورغباته للفصل الجاي (نفس اللي بيعبّيه بصفحة ملفه)
                semesterSettings: { where: { semesterId: nextId }, select: { isAvailable: true, acceptsExtraLoad: true } },
                _count: { select: { coursePreferences: { where: { semesterId: nextId } } } },
            },
            orderBy: { user: { universityId: 'asc' } },
        }),
        prisma.section.groupBy({
            by: ['instructorId', 'semesterId'],
            where: { semesterId: { in: [currentId, nextId] }, instructorId: { not: null } },
            _count: { _all: true },
        }),
    ]);

    // "رقم الدكتور|رقم الفصل" ← عدد شعبه
    const countOf = new Map(sectionCounts.map((c) => [`${c.instructorId}|${c.semesterId}`, c._count._all]));

    return instructors.map((i) => {
        const setting = i.semesterSettings[0]; // اللي ما إله إعداد: متاح وما بدّه إضافي (الافتراضي)
        return {
            id: i.userId,
            universityId: i.user.universityId,
            name: i.name,
            major: i.major.name,
            rank: RANK_LABELS[i.academicRank],
            isActive: i.user.isActive,
            nextSemester: {
                isAvailable: setting?.isAvailable ?? true,
                acceptsExtraLoad: setting?.acceptsExtraLoad ?? false,
                preferredCourses: i._count.coursePreferences,
            },
            sections: {
                current: countOf.get(`${i.userId}|${currentId}`) ?? 0,
                next: countOf.get(`${i.userId}|${nextId}`) ?? 0,
            },
        };
    });
}

// ---------- الجرائد والامتحانات ----------
async function loadGazettesAndExams(currentId, nextId) {
    const [currentSections, roomsUsed, nextSections, nextPublished, exams] = await Promise.all([
        prisma.section.count({ where: { semesterId: currentId } }),
        prisma.section.groupBy({ by: ['roomId'], where: { semesterId: currentId } }),
        prisma.section.count({ where: { semesterId: nextId } }),
        prisma.section.count({ where: { semesterId: nextId, status: 'PUBLISHED' } }),
        prisma.exam.groupBy({ by: ['type', 'status'], where: { semesterId: currentId }, _count: { _all: true } }),
    ]);

    // لكل نوع امتحان: كم امتحان، وكم منهم منشور
    const examInfo = (type) => {
        const rows = exams.filter((e) => e.type === type);
        const count = rows.reduce((sum, e) => sum + e._count._all, 0);
        const published = rows.filter((e) => e.status === 'PUBLISHED').reduce((sum, e) => sum + e._count._all, 0);
        return { count, published: count > 0 && published === count };
    };

    return {
        currentGazette: { sections: currentSections, rooms: roomsUsed.length },
        nextGazette: { sections: nextSections, published: nextPublished > 0 },
        midterms: examInfo('MIDTERM'),
        finals: examInfo('FINAL'),
    };
}

// ---------- الأرشيف ----------
async function loadArchive(past) {
    if (past.length === 0) return [];
    // كل زوج (طالب، فصل) مرة وحدة، وبعدين بنعدّ الطلاب لكل فصل
    const pairs = await prisma.enrollment.groupBy({
        by: ['semesterId', 'studentId'],
        where: { semesterId: { in: past.map((s) => s.id) } },
    });
    const students = new Map();
    for (const p of pairs) students.set(p.semesterId, (students.get(p.semesterId) ?? 0) + 1);

    return past.map((s) => ({
        id: s.id,
        label: semesterLabel(s),
        closedAt: s.closedAt, // تاريخ ووقت كامل (ISO)، والفرونت بيعرضه بتوقيت الجهاز
        students: students.get(s.id) ?? 0,
    }));
}

// تنبيهات ما بتمنع الإنهاء
function buildWarnings(gazettes, instructors) {
    const warnings = [];
    if (!gazettes.finals.published) {
        warnings.push({
            title: 'الامتحانات النهائية مش منشورة',
            detail: 'العلامات بتيجي من نظام الجامعة، فهاد ما بيأثر على الإنهاء',
        });
    }
    for (const i of instructors) {
        if (!i.isActive && i.sections.next > 0) {
            warnings.push({
                title: `${i.name} حسابه معطّل وإله ${i.sections.next} شعب بجريدة الفصل الجاي`,
                detail: 'عدّل شعبه لدكتور ثاني من الجريدة، أو فعّل حسابه',
            });
        }
    }
    return warnings;
}

// شريط المراحل: done = خلصت، warning = ناقصة بس ما بتمنع، pending = لسا
function buildPhases(gazettes, closeCheck) {
    const ok = (key) => closeCheck.checks.find((c) => c.key === key).ok;
    const examPhase = (key, title, info) => ({
        key,
        title,
        state: info.published ? 'done' : 'warning',
        detail: info.count === 0 ? 'ما انعملت' : `${info.published ? 'منشورة' : 'غير منشورة'} · ${info.count} امتحان`,
    });
    const gradesOk = ok('gradesFile') && ok('grades');

    return [
        {
            key: 'nextGazette',
            title: 'جريدة الفصل القادم',
            state: gazettes.nextGazette.published ? 'done' : 'pending',
            detail: `${gazettes.nextGazette.published ? 'منشورة' : 'غير منشورة'} · ${gazettes.nextGazette.sections} شعبة`,
        },
        examPhase('midterms', 'امتحانات المنتصف', gazettes.midterms),
        examPhase('finals', 'الامتحانات النهائية', gazettes.finals),
        {
            key: 'grades',
            title: 'ملف العلامات',
            state: gradesOk ? 'done' : 'pending',
            detail: gradesOk ? `وصل · ${closeCheck.grades} علامة` : ok('gradesFile') ? 'وصل وفيه مشاكل' : 'لسا ما وصل',
        },
        {
            key: 'placement',
            title: 'امتحانات المستوى',
            state: ok('placement') ? 'done' : 'pending',
            detail: `${closeCheck.placement.students} طالب · ${closeCheck.placement.passed + closeCheck.placement.failed} نتيجة`,
        },
        {
            key: 'close',
            title: 'إنهاء الفصل',
            state: 'pending',
            detail: closeCheck.ready ? 'بانتظار الأدمن' : 'بانتظار الشروط',
        },
    ];
}

// GET /admin/control-center
export const getControlCenter = asyncHandler(async (req, res) => {
    const { current, next, past } = await loadSemesters();
    if (!next) throw new AppError('ما في فصل جاي بالداتا بيس', 404);

    const [students, instructors, gazettes, archive, csvText] = await Promise.all([
        loadStudents(current.id),
        loadInstructors(current.id, next.id),
        loadGazettesAndExams(current.id, next.id),
        loadArchive(past),
        readGradesFile(current),
    ]);

    // معاينة الإنهاء: نفس فحص الإنهاء الحقيقي، بدون ما نكتب إشي
    const report = await closeSemester(csvText, { dryRun: true });
    const passedChecks = report.checks.filter((c) => c.ok).length;

    res.json({
        semester: { id: current.id, label: semesterLabel(current), next: semesterLabel(next) },
        readiness: { passed: passedChecks, total: report.checks.length, ready: report.ready },
        phases: buildPhases(gazettes, report),
        stats: {
            students: {
                total: students.total,
                registeredThisSemester: students.registeredThisSemester,
                finishedRequirements: students.finishedRequirements,
            },
            instructors: {
                total: instructors.length,
                active: instructors.filter((i) => i.isActive).length,
                inactive: instructors.filter((i) => !i.isActive).length,
            },
            currentGazette: gazettes.currentGazette,
            nextGazette: gazettes.nextGazette,
        },
        students: { byMajor: students.byMajor, byEntryYear: students.byEntryYear },
        instructors,
        closeCheck: {
            checks: report.checks.map(({ key, title, ok, detail }) => ({ key, title, ok, detail })),
            warnings: buildWarnings(gazettes, instructors),
            preview: {
                grades: report.grades,
                passed: report.passed,
                failed: report.failed,
                students: report.students,
                placement: report.placement,
            },
        },
        archive,
    });
});

// PATCH /admin/instructors/:id/status   body: { isActive: true | false }
export const updateInstructorStatus = asyncHandler(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new AppError('id لازم يكون رقم صحيح', 400);

    const { isActive } = req.body;
    if (typeof isActive !== 'boolean') throw new AppError('isActive لازم يكون true أو false', 400);

    // بس الدكاترة: هيك الراوت ما بيقدر يعطّل طالب ولا أدمن (ولا الأدمن نفسه بالغلط)
    const instructor = await prisma.instructor.findUnique({ where: { userId: id }, select: { name: true } });
    if (!instructor) throw new AppError('الدكتور غير موجود', 404);

    await prisma.user.update({ where: { id }, data: { isActive } });

    res.json({
        message: `تم ${isActive ? 'تفعيل' : 'تعطيل'} حساب ${instructor.name} بنجاح`,
        isActive,
    });
});