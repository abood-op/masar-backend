import { prisma } from '../lib/prisma.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js'
const toDate = (date) => date.toISOString().slice(0, 10);

export const getAnnouncements = asyncHandler(async (req, res) => {

    const posts = await prisma.announcement.findMany({
        select: {
            id: true,
            title: true,
            body: true,
            createdAt: true,
            isPinned: true,
            link: true,
            linkLabel: true,
            location: true,
            updatedAt: true
        },
        orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
    });
    const result = posts.map((s) => ({
        id: s.id,
        title: s.title,
        body: s.body,
        createdAt: toDate(s.createdAt),
        isPinned: s.isPinned,
        link: s.link,
        linkLabel: s.linkLabel,
        location: s.location,
        updatedAt: toDate(s.updatedAt),
    }));
    res.json(result);
});


export const createAnnouncements = asyncHandler(async (req, res) => {
    const postInfo = req.body;


    if (typeof postInfo.title !== 'string' || postInfo.title.trim() === '') {
        throw new AppError('العنوان مطلوب', 400);
    }
    if (postInfo.title.trim().length > 150) {
        throw new AppError('العنوان لا يزيد عن 150 حرف', 400);
    }
    if (typeof postInfo.body !== 'string' || postInfo.body.trim() === '') {
        throw new AppError('تفاصيل الإعلان مطلوبة', 400);
    }


    const cleanOptional = (value) => {
        if (typeof value !== 'string') return null;
        const trimmed = value.trim();
        return trimmed === '' ? null : trimmed;
    };

    const location = cleanOptional(postInfo.location);
    const link = cleanOptional(postInfo.link);
    let linkLabel = cleanOptional(postInfo.linkLabel);


    if (link !== null) {
        let url;
        try {
            url = new URL(link);
        } catch {
            throw new AppError('الرابط غير صالح', 400);
        }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            throw new AppError('الرابط لازم يبدأ بـ http أو https', 400);
        }
    } else {

        linkLabel = null;
    }


    let isPinned = false;
    if (postInfo.isPinned !== undefined) {
        if (typeof postInfo.isPinned !== 'boolean') {
            throw new AppError('قيمة التثبيت لازم تكون true أو false', 400);
        }
        isPinned = postInfo.isPinned;
    }


    const announcement = await prisma.announcement.create({
        data: {
            title: postInfo.title.trim(),
            body: postInfo.body.trim(),
            createdById: req.user.userId,
            isPinned,
            link,
            linkLabel,
            location,
        },
    });


    const { createdById, ...result } = announcement;
    res.status(201).json(result);
});



export const editAnnouncements = asyncHandler(async (req, res) => {

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        throw new AppError('رقم الإعلان غير صالح', 400);
    }


    const existing = await prisma.announcement.findUnique({ where: { id } });
    if (!existing) {
        throw new AppError('الإعلان غير موجود', 404);
    }

    const postInfo = req.body;


    if (typeof postInfo.title !== 'string' || postInfo.title.trim() === '') {
        throw new AppError('العنوان مطلوب', 400);
    }
    if (postInfo.title.trim().length > 150) {
        throw new AppError('العنوان لا يزيد عن 150 حرف', 400);
    }
    if (typeof postInfo.body !== 'string' || postInfo.body.trim() === '') {
        throw new AppError('تفاصيل الإعلان مطلوبة', 400);
    }


    const cleanOptional = (value) => {
        if (typeof value !== 'string') return null;
        const trimmed = value.trim();
        return trimmed === '' ? null : trimmed;
    };

    const location = cleanOptional(postInfo.location);
    const link = cleanOptional(postInfo.link);
    let linkLabel = cleanOptional(postInfo.linkLabel);


    if (link !== null) {
        let url;
        try {
            url = new URL(link);
        } catch {
            throw new AppError('الرابط غير صالح', 400);
        }
        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
            throw new AppError('الرابط لازم يبدأ بـ http أو https', 400);
        }
    } else {
        linkLabel = null;
    }


    let isPinned = existing.isPinned;
    if (postInfo.isPinned !== undefined) {
        if (typeof postInfo.isPinned !== 'boolean') {
            throw new AppError('قيمة التثبيت لازم تكون true أو false', 400);
        }
        isPinned = postInfo.isPinned;
    }


    const updated = await prisma.announcement.update({
        where: { id },
        data: {
            title: postInfo.title.trim(),
            body: postInfo.body.trim(),
            isPinned,
            link,
            linkLabel,
            location,
        },
    });


    const { createdById, ...result } = updated;
    res.status(200).json(result);
});





export const deleteAnnouncements = asyncHandler(async (req, res) => {

    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
        throw new AppError('رقم الإعلان غير صالح', 400);
    }


    const existing = await prisma.announcement.findUnique({ where: { id } });
    if (!existing) {
        throw new AppError('الإعلان غير موجود', 404);
    }


    await prisma.announcement.delete({ where: { id } });


    res.status(200).json({ message: 'تم حذف الإعلان' });
});



