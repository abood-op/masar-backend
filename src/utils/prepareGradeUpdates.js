const PASS_MARK = 50;

export async function prepareGradeUpdates(db, rows, semesterId) {
    const errors = [];
    const updates = [];

    // 1) كل التسجيلات "المسجّلة حالياً" بالفصل الحالي
    const registered = await db.enrollment.findMany({
        where: { semesterId, status: 'REGISTERED' },
        select: {
            id: true,
            studentId: true,
            course: { select: { code: true, gradeType: true } },
            student: { select: { user: { select: { universityId: true } } } },
        },
    });

    // مفتاح كل تسجيل: "الرقم الجامعي|رمز المادة"
    const registeredByKey = new Map();
    for (const e of registered) {
        registeredByKey.set(`${e.student.user.universityId}|${e.course.code}`, e);
    }

    // 2) مرور على صفوف الملف
    const seen = new Set();
    for (const row of rows) {
        const key = `${row.universityId}|${row.courseCode}`;

        if (seen.has(key)) {
            errors.push(`السطر ${row.line}: الطالب ${row.universityId} والمادة ${row.courseCode} مكرران بالملف`);
            continue;
        }
        seen.add(key);

        const enrollment = registeredByKey.get(key);
        if (!enrollment) {
            errors.push(`السطر ${row.line}: ما في تسجيل حالي للطالب ${row.universityId} بالمادة ${row.courseCode}`);
            continue;
        }

        const isNumeric = enrollment.course.gradeType === 'NUMERIC';
        if (isNumeric && row.grade === null) {
            errors.push(`السطر ${row.line}: المادة ${row.courseCode} رقمية وتحتاج علامة (مش P/F)`);
            continue;
        }
        if (!isNumeric && row.result === null) {
            errors.push(`السطر ${row.line}: المادة ${row.courseCode} نجاح ورسوب وتحتاج P أو F (مش علامة)`);
            continue;
        }

        const status = isNumeric
            ? row.grade >= PASS_MARK ? 'PASSED' : 'FAILED'
            : row.result === 'P' ? 'PASSED' : 'FAILED';

        updates.push({
            enrollmentId: enrollment.id,
            studentId: enrollment.studentId,
            grade: isNumeric ? row.grade : null,
            status,
        });
    }

    // 3) التغطية: كل تسجيل حالي لازم يكون إله صف بالملف
    for (const key of registeredByKey.keys()) {
        if (!seen.has(key)) {
            const [universityId, courseCode] = key.split('|');
            errors.push(`ما في علامة للطالب ${universityId} بالمادة ${courseCode}`);
        }
    }

    const studentIds = [...new Set(updates.map((u) => u.studentId))];
    return { errors, updates, studentIds };
}