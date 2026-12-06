import { prisma } from '../lib/prisma.js';
import { parseGradesCsv } from './parseGradesCsv.js';
import { prepareGradeUpdates } from './prepareGradeUpdates.js';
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

async function runClose(db, csvText, dryRun) {
    const errors = [];

    // 1) شروط الفصل التالي
    const { current, next } = await findCurrentAndNext(db);
    if (!next) {
        errors.push('ما في فصل تالي بالداتا بيس');
    } else {
        const published = await db.section.count({
            where: { semesterId: next.id, status: 'PUBLISHED' },
        });
        if (published === 0) errors.push(`جريدة ${label(next)} غير منشورة`);
    }

    // 2) شكل الملف
    const parsed = parseGradesCsv(csvText);
    errors.push(...parsed.errors);

    // 3) محتوى الملف مقابل الداتا بيس (فقط لو الشكل سليم)
    let prepared = { errors: [], updates: [], studentIds: [] };
    if (parsed.errors.length === 0) {
        prepared = await prepareGradeUpdates(db, parsed.rows, current.id);
        errors.push(...prepared.errors);
    }

    // 4) التقرير
    const report = {
        dryRun,
        closedSemester: label(current),
        nextSemester: next ? label(next) : null,
        grades: prepared.updates.length,
        passed: prepared.updates.filter((u) => u.status === 'PASSED').length,
        failed: prepared.updates.filter((u) => u.status === 'FAILED').length,
        students: prepared.studentIds.length,
        errors,
    };

    // أي خطأ أو تجربة: ما نكتب شي
    if (errors.length > 0 || dryRun) return report;

    // 5) التنفيذ
    for (const u of prepared.updates) {
        await db.enrollment.update({
            where: { id: u.enrollmentId },
            data: { status: u.status, grade: u.grade },
        });
    }

    await recalculateStudentStats(db, prepared.studentIds);

    await db.semester.update({ where: { id: current.id }, data: { isCurrent: false } });
    await db.semester.update({ where: { id: next.id }, data: { isCurrent: true } });

    return report;
}

export async function closeSemester(csvText, { dryRun = false } = {}) {
    if (dryRun) {
        return runClose(prisma, csvText, true);
    }
    return prisma.$transaction((tx) => runClose(tx, csvText, false), { timeout: 60000 });
}