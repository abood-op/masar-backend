import { PLACEMENT_EXAMS } from './placement.js';

// نتائج امتحانات المستوى من ملف العلامات، لطلاب أول فصل إلهم بس
// ناجح: الامتحان ناجح + الاستدراكي ناجح (بيسقط عنه)
// راسب: الامتحان راسب بس (لازم ينزّل الاستدراكي كمادة)
export async function preparePlacementResults(db, rows, semesterId) {
    const errors = [];
    const creates = [];

    // 1) طلاب أول فصل إلهم: عندهم تسجيلات بهاد الفصل، وكل تسجيلاتهم بهاد الفصل
    // (بغض النظر إذا دخلوا الجامعة بالفصل الأول أو الثاني)
    const firstTimers = await db.student.findMany({
        where: { enrollments: { some: { semesterId }, every: { semesterId } } },
        select: { userId: true, user: { select: { universityId: true } } },
    });
    const studentByUniversityId = new Map(firstTimers.map((s) => [s.user.universityId, s.userId]));

    // 2) أرقام مواد الامتحانات والاستدراكي بالداتا بيس
    const codes = [...Object.keys(PLACEMENT_EXAMS), ...Object.values(PLACEMENT_EXAMS)];
    const courses = await db.course.findMany({ where: { code: { in: codes } }, select: { id: true, code: true } });
    const courseIdByCode = new Map(courses.map((c) => [c.code, c.id]));
    if (courseIdByCode.size !== codes.length) {
        errors.push('مواد امتحانات المستوى أو الاستدراكي مش موجودة كلها بالداتا بيس');
        return { errors, creates, studentIds: [], students: firstTimers.length, passed: 0, failed: 0 };
    }

    // 3) مرور على صفوف الامتحانات بالملف
    const seen = new Set();
    let passed = 0;
    let failed = 0;
    for (const row of rows) {
        const key = `${row.universityId}|${row.courseCode}`;
        if (seen.has(key)) {
            errors.push(`السطر ${row.line}: الطالب ${row.universityId} وامتحان المستوى ${row.courseCode} مكرران بالملف`);
            continue;
        }
        seen.add(key);

        const studentId = studentByUniversityId.get(row.universityId);
        if (!studentId) {
            errors.push(`السطر ${row.line}: الطالب ${row.universityId} مش بأول فصل إله، فما إله امتحان مستوى`);
            continue;
        }
        if (row.result === null) {
            errors.push(`السطر ${row.line}: امتحان المستوى ${row.courseCode} نتيجته P أو F (مش علامة)`);
            continue;
        }

        if (row.result === 'P') {
            passed++;
            creates.push({ studentId, courseId: courseIdByCode.get(row.courseCode), status: 'PASSED' });
            creates.push({ studentId, courseId: courseIdByCode.get(PLACEMENT_EXAMS[row.courseCode]), status: 'PASSED' });
        } else {
            failed++;
            creates.push({ studentId, courseId: courseIdByCode.get(row.courseCode), status: 'FAILED' });
        }
    }

    // 4) التغطية: كل طالب أول فصل لازم إله نتيجة بالامتحانات الثلاثة
    for (const universityId of studentByUniversityId.keys()) {
        for (const exam of Object.keys(PLACEMENT_EXAMS)) {
            if (!seen.has(`${universityId}|${exam}`)) {
                errors.push(`ما في نتيجة امتحان المستوى ${exam} للطالب ${universityId}`);
            }
        }
    }

    return {
        errors,
        creates,
        studentIds: [...studentByUniversityId.values()],
        students: firstTimers.length,
        passed,
        failed,
    };
}