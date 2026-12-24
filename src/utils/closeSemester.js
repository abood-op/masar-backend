import { prisma } from '../lib/prisma.js';
import { parseGradesCsv } from './parseGradesCsv.js';
import { prepareGradeUpdates } from './prepareGradeUpdates.js';
import { preparePlacementResults } from './preparePlacementResults.js';
import { isPlacementExam } from './placement.js';
import { recalculateStudentStats } from './studentStats.js';

const TERM_LABELS = { FIRST: 'الفصل الأول', SECOND: 'الفصل الثاني', SUMMER: 'الفصل الصيفي' };
const label = (s) => `${TERM_LABELS[s.term]} ${s.academicYear}`;

// الفصل الحالي والفصل اللي بعده بالسلسلة (أول ← ثاني ← صيفي ← أول)
async function findCurrentAndNext(db) {
    const semesters = await db.semester.findMany({
        orderBy: [{ academicYear: 'asc' }, { term: 'asc' }],
        select: { id: true, academicYear: true, term: true, isCurrent: true },
    });
    const index = semesters.findIndex((s) => s.isCurrent);
    return { current: semesters[index], next: semesters[index + 1] ?? null };
}

// ملخص الشرط: أول مشكلة، ومعها عدد الباقي إذا في أكثر من وحدة
const summarize = (errors) =>
    errors.length === 1 ? errors[0] : `${errors[0]} (و${errors.length - 1} مشكلة ثانية)`;

// شرط من شروط الإنهاء: ناجح إذا ما إله أخطاء
const check = (key, title, errors, okDetail) => ({
    key,
    title,
    ok: errors.length === 0,
    detail: errors.length === 0 ? okDetail : summarize(errors),
    errors,
});

// csvText = null يعني ملف العلامات لسا ما وصل (بتصير الشروط اللي بتعتمد عليه مش متحققة)
async function runClose(db, csvText, dryRun) {
    // 1) شرط الفصل التالي: جريدته منشورة
    const { current, next } = await findCurrentAndNext(db);
    const gazetteErrors = [];
    let published = 0;
    if (!next) {
        gazetteErrors.push('ما في فصل تالي بالداتا بيس');
    } else {
        published = await db.section.count({
            where: { semesterId: next.id, status: 'PUBLISHED' },
        });
        if (published === 0) gazetteErrors.push(`جريدة ${label(next)} غير منشورة`);
    }

    // 2) شكل الملف
    const parsed = csvText === null
        ? { rows: [], errors: ['ملف العلامات لسا ما وصل من نظام الجامعة'] }
        : parseGradesCsv(csvText);

    // 3) محتوى الملف مقابل الداتا بيس (فقط لو الشكل سليم)
    // صفوف امتحانات المستوى بتنفحص لحالها، لأنه الطالب ما بيسجّلها كمادة
    const waiting = ['بستنى ملف علامات سليم'];
    let prepared = { errors: waiting, updates: [], studentIds: [] };
    let placement = { errors: waiting, creates: [], studentIds: [], students: 0, passed: 0, failed: 0 };
    if (parsed.errors.length === 0) {
        const gradeRows = parsed.rows.filter((r) => !isPlacementExam(r.courseCode));
        const examRows = parsed.rows.filter((r) => isPlacementExam(r.courseCode));

        prepared = await prepareGradeUpdates(db, gradeRows, current.id);
        placement = await preparePlacementResults(db, examRows, current.id);
    }

    const grades = prepared.updates.length;
    const results = placement.passed + placement.failed;

    // 4) الشروط الأربعة بالترتيب
    const checks = [
        check('nextGazette', next ? `جريدة ${label(next)} منشورة` : 'جريدة الفصل التالي منشورة', gazetteErrors,
            `${published} شعبة، والطلاب بيقدروا يعتمدوا جداولهم بعد الإنهاء`),
        check('gradesFile', 'ملف العلامات وصل من نظام الجامعة', parsed.errors,
            `${parsed.rows.length} سطر بالملف`),
        check('grades', 'كل المواد المسجّلة إلها علامات', prepared.errors,
            `${grades} علامة لـ ${prepared.studentIds.length} طالب، ولا سجل ناقص`),
        check('placement', 'نتائج امتحانات المستوى لطلاب أول فصل', placement.errors,
            placement.students === 0
                ? 'ما في طلاب بأول فصل إلهم'
                : `${placement.students} طالب · ${results} نتيجة`),
    ];

    // الأخطاء كلها بقائمة وحدة (نفس شكل التقرير القديم)
    // "بستنى ملف علامات" مش خطأ جديد، فما بنكرره بالقائمة
    const errors = checks.flatMap((c) => c.errors).filter((e) => e !== waiting[0]);

    // 5) التقرير
    const report = {
        dryRun,
        closedSemester: label(current),
        nextSemester: next ? label(next) : null,
        grades,
        passed: prepared.updates.filter((u) => u.status === 'PASSED').length,
        failed: prepared.updates.filter((u) => u.status === 'FAILED').length,
        students: prepared.studentIds.length,
        placement: {
            students: placement.students,
            passed: placement.passed,
            failed: placement.failed,
        },
        ready: checks.every((c) => c.ok),
        checks,
        errors,
    };

    // أي شرط مش متحقق أو تجربة: ما نكتب شي
    if (!report.ready || dryRun) return report;

    // 6) التنفيذ
    for (const u of prepared.updates) {
        await db.enrollment.update({
            where: { id: u.enrollmentId },
            data: { status: u.status, grade: u.grade },
        });
    }

    // امتحانات المستوى: تسجيلات جديدة بالفصل اللي سكّر (بدون شعبة وبدون علامة)
    if (placement.creates.length > 0) {
        await db.enrollment.createMany({
            data: placement.creates.map((c) => ({ ...c, semesterId: current.id })),
        });
    }

    await recalculateStudentStats(db, [...new Set([...prepared.studentIds, ...placement.studentIds])]);

    await db.semester.update({ where: { id: current.id }, data: { isCurrent: false, closedAt: new Date() } });
    await db.semester.update({ where: { id: next.id }, data: { isCurrent: true } });

    return report;
}

// csvText: نص ملف العلامات، أو null إذا ما وصل (بالمعاينة بس)
export async function closeSemester(csvText, { dryRun = false } = {}) {
    if (dryRun) {
        return runClose(prisma, csvText, true);
    }
    return prisma.$transaction((tx) => runClose(tx, csvText, false), { timeout: 60000 });
}