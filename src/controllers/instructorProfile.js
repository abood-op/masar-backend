import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const TERM_LABELS = { FIRST: 'الفصل الأول', SECOND: 'الفصل الثاني', SUMMER: 'الفصل الصيفي' };
const RANK_LABELS = {
    LECTURER: 'مدرس',
    ASSISTANT_PROFESSOR: 'أستاذ مساعد',
    ASSOCIATE_PROFESSOR: 'أستاذ مشارك',
    PROFESSOR: 'أستاذ دكتور',
};
// النصاب الأساسي حسب الرتبة (نفس تعليقات الـ schema)
const BASE_LOAD = { LECTURER: 15, ASSISTANT_PROFESSOR: 12, ASSOCIATE_PROFESSOR: 12, PROFESSOR: 9 };

const semesterLabel = (s) => `${TERM_LABELS[s.term]} ${s.academicYear}`;

// الفصل القادم = اللي بعد الحالي بالسلسلة (هو اللي الـ AI بيعمل جريدته)
async function findNextSemester() {
    const semesters = await prisma.semester.findMany({
        orderBy: [{ academicYear: 'asc' }, { term: 'asc' }],
        select: { id: true, academicYear: true, term: true, isCurrent: true },
    });
    const next = semesters[semesters.findIndex((s) => s.isCurrent) + 1];
    if (!next) throw new AppError('ما في فصل قادم بالداتا بيس', 404);
    return next;
}

// المواد اللي بيقدر يختارها: كل مواد الكلية (رمزها 06) اللي إلها ساعات، بغض النظر عن القسم
async function getSelectableCourses() {
    return prisma.course.findMany({
        where: { code: { startsWith: '06' }, creditHours: { gt: 0 } },
        select: { id: true, code: true, name: true, creditHours: true },
        orderBy: { code: 'asc' },
    });
}

// GET /instructor/profile   الملف التدريسي والرغبات للفصل القادم
export const getInstructorProfile = asyncHandler(async (req, res) => {
    const userId = req.user.userId;

    const [instructor, semester] = await Promise.all([
        prisma.instructor.findUnique({
            where: { userId },
            select: { name: true, academicRank: true, major: { select: { name: true } } },
        }),
        findNextSemester(),
    ]);

    const [courses, setting, preferences] = await Promise.all([
        getSelectableCourses(),
        prisma.instructorSemesterSetting.findUnique({
            where: { instructorId_semesterId: { instructorId: userId, semesterId: semester.id } },
            select: { isAvailable: true, acceptsExtraLoad: true },
        }),
        prisma.instructorCoursePreference.findMany({
            where: { instructorId: userId, semesterId: semester.id },
            select: { courseId: true },
        }),
    ]);

    const selected = new Set(preferences.map((p) => p.courseId));

    res.json({
        instructor: {
            name: instructor.name,
            department: instructor.major.name,
            academicRank: instructor.academicRank,
            academicRankLabel: RANK_LABELS[instructor.academicRank],
            baseLoad: BASE_LOAD[instructor.academicRank],
        },
        semester: { id: semester.id, label: semesterLabel(semester) },
        // إذا ما حفظ إشي لسا: متاح، وبدون إضافي
        settings: setting ?? { isAvailable: true, acceptsExtraLoad: false },
        selectedCount: selected.size,
        courses: courses.map((c) => ({
            courseId: c.id,
            code: c.code,
            name: c.name,
            hours: c.creditHours,
            selected: selected.has(c.id),
        })),
    });
});

// PUT /instructor/profile   body: { isAvailable, acceptsExtraLoad, courseIds: [..] }
export const saveInstructorProfile = asyncHandler(async (req, res) => {
    const userId = req.user.userId;
    const { isAvailable, acceptsExtraLoad, courseIds } = req.body;

    if (typeof isAvailable !== 'boolean') throw new AppError('isAvailable لازم يكون true أو false', 400);
    if (typeof acceptsExtraLoad !== 'boolean') throw new AppError('acceptsExtraLoad لازم يكون true أو false', 400);
    if (!Array.isArray(courseIds) || !courseIds.every((id) => Number.isInteger(id) && id > 0)) {
        throw new AppError('courseIds لازم تكون مصفوفة أرقام', 400);
    }
    const uniqueIds = [...new Set(courseIds)];

    const [semester, selectable] = await Promise.all([findNextSemester(), getSelectableCourses()]);

    // كل مادة لازم تكون من مواد الكلية
    const allowed = new Set(selectable.map((c) => c.id));
    const invalid = uniqueIds.filter((id) => !allowed.has(id));
    if (invalid.length > 0) {
        throw new AppError(`مواد ليست من مواد الكلية: ${invalid.join(', ')}`, 400);
    }

    // الحالة + المواد، يا الكل يا ولا شي
    await prisma.$transaction([
        prisma.instructorSemesterSetting.upsert({
            where: { instructorId_semesterId: { instructorId: userId, semesterId: semester.id } },
            update: { isAvailable, acceptsExtraLoad },
            create: { instructorId: userId, semesterId: semester.id, isAvailable, acceptsExtraLoad },
        }),
        prisma.instructorCoursePreference.deleteMany({ where: { instructorId: userId, semesterId: semester.id } }),
        prisma.instructorCoursePreference.createMany({
            data: uniqueIds.map((courseId) => ({ instructorId: userId, semesterId: semester.id, courseId })),
        }),
    ]);

    res.json({
        message: `تم حفظ بياناتك ورغباتك لـ ${semesterLabel(semester)}`,
        selectedCount: uniqueIds.length,
    });
});