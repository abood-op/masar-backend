export async function recalculateStudentStats(db, studentIds) {
    // 1) كل النتائج (اللي علاماتها نزلت) للطلاب المطلوبين، الأقدم أول
    const enrollments = await db.enrollment.findMany({
        where: {
            studentId: { in: studentIds },
            status: { not: 'REGISTERED' },
        },
        select: {
            studentId: true,
            courseId: true,
            status: true,
            grade: true,
            course: { select: { creditHours: true, gradeType: true } },
        },
        orderBy: { semesterId: 'asc' },
    });

    // 2) لكل طالب: Map(courseId -> آخر محاولة للمادة)
    const latestByStudent = new Map();
    for (const e of enrollments) {
        if (!latestByStudent.has(e.studentId)) {
            latestByStudent.set(e.studentId, new Map());
        }
        latestByStudent.get(e.studentId).set(e.courseId, e);
    }

    // 3) حساب الساعات المنجزة والمعدل، وتحديث كل طالب
    for (const studentId of studentIds) {
        const courses = latestByStudent.get(studentId) ?? new Map();

        let completedHours = 0;
        let weightedSum = 0;
        let gpaHours = 0;

        for (const e of courses.values()) {
            const hours = e.course.creditHours;

            if (e.status === 'PASSED') {
                completedHours += hours;
            }

            if (e.course.gradeType === 'NUMERIC' && hours > 0 && e.grade !== null) {
                weightedSum += Number(e.grade) * hours;
                gpaHours += hours;
            }
        }

        const gpa = gpaHours > 0 ? Math.round((weightedSum / gpaHours) * 100) / 100 : 0;

        await db.student.update({
            where: { userId: studentId },
            data: { gpa, completedHours },
        });
    }

    // 4) الترتيب بين طلاب كل دفعة (نفس التخصص + نفس سنة الدخول)
    const affected = await db.student.findMany({
        where: { userId: { in: studentIds } },
        select: { majorId: true, entryYear: true },
    });

    const batches = new Map();
    for (const s of affected) {
        batches.set(`${s.majorId}|${s.entryYear}`, { majorId: s.majorId, entryYear: s.entryYear });
    }

    for (const batch of batches.values()) {
        const members = await db.student.findMany({
            where: { majorId: batch.majorId, entryYear: batch.entryYear },
            select: { userId: true },
            orderBy: [{ gpa: 'desc' }, { userId: 'asc' }],
        });

        for (let i = 0; i < members.length; i++) {
            await db.student.update({
                where: { userId: members[i].userId },
                data: { batchRank: i + 1 },
            });
        }
    }
}