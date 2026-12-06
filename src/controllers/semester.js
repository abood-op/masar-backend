import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const TERM_LABELS = {
    FIRST: 'الفصل الأول',
    SECOND: 'الفصل الثاني',
    SUMMER: 'الفصل الصيفي',
};

export const getCurrentSemester = asyncHandler(async (req, res) => {
    const semester = await prisma.semester.findFirst({
        where: { isCurrent: true },
        select: { id: true, academicYear: true, term: true },
    });

    res.json({
        id: semester.id,
        academicYear: semester.academicYear,
        term: semester.term,
        label: `${TERM_LABELS[semester.term]} ${semester.academicYear}`,
    });
});