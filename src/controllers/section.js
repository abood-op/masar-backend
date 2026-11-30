import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
const dayNames = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'];
const toHHMM = (date) => date.toISOString().slice(11, 16);
export const getSection = asyncHandler(async (req, res) => {
    const semester = await prisma.semester.findFirst({
        where: { isCurrent: true },
        select: {
            id: true
        }
    });
    const isPublish = await prisma.section.findFirst({
        where: { semesterId: semester.id },
        select: {
            status: true
        }
    });
    let allow;
    if (req.user.role === 'STUDENT') {
        if (isPublish.status === 'PUBLISHED') {
            allow = true;
        } else {
            res.json({
                'message': 'not offer for now'
            });


        }
    } else {
        allow = true;
    }
    if (allow) {
        const section = await prisma.section.findMany({
            where: { semester: { isCurrent: true } },
            select: {
                id: true,
                number: true,
                days: true,
                startTime: true,
                endTime: true,
                course: { select: { code: true, name: true } },
                instructor: { select: { name: true } },
                room: { select: { name: true } },
            },
            orderBy: [{ course: { code: 'asc' } }, { number: 'asc' }],
        });

        const result = section.map((s) => ({
            id: s.id,
            code: s.course.code,
            name: s.course.name,
            section: `شعبة ${s.number}`,
            doctor: s.instructor?.name ?? 'غير محدد',
            days: [...s.days].sort((a, b) => a - b).map((d) => dayNames[d]).join(' '),
            time: `${toHHMM(s.startTime)} - ${toHHMM(s.endTime)}`,
            room: s.room.name,
        }));
        res.json(result);
    }
});

export const publishGazette = asyncHandler(async (req, res) => {
    const semester = await prisma.semester.findFirst({
        where: { isCurrent: true },
        select: {
            id: true
        }
    });
    if (!semester) {
        throw new AppError('not found', 404);
    };
    await prisma.section.updateMany({
        where: { semesterId: semester.id },
        data: { status: 'PUBLISHED' }
    });


    res.json({
        'message': 'the states is change to PUBLISHED'
    })
});

export const draftGazette = asyncHandler(async (req, res) => {

    const semester = await prisma.semester.findFirst({
        where: { isCurrent: true },
        select: {
            id: true
        }
    });
    if (!semester) {
        throw new AppError('not found', 404);
    };
    await prisma.section.updateMany({
        where: { semesterId: semester.id },
        data: { status: 'DRAFT' }
    });


    res.json({
        'message': 'the states is change to DRAFT'
    })

});