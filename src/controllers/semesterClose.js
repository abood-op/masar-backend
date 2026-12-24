import path from 'node:path';
import bcrypt from 'bcryptjs';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { closeSemester } from '../utils/closeSemester.js';
import { gradesFilePath, readGradesFile } from '../utils/gradesFile.js';

// الإنهاء الحقيقي ما بيرجع، فبنطلب كلمة مرور الأدمن اللي داخل
// 403 مش 401: الـ 401 بتطلّع الأدمن من الموقع، وهو بس غلط بكلمة المرور
async function verifyAdminPassword(userId, password) {
    if (typeof password !== 'string' || password === '') {
        throw new AppError('كلمة مرور الأدمن مطلوبة لإنهاء الفصل', 400);
    }
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { passwordHash: true } });
    const ok = user ? await bcrypt.compare(password, user.passwordHash) : false;
    if (!ok) throw new AppError('كلمة المرور غير صحيحة', 403);
}

// POST /admin/semester/close   body: { password }
// POST /admin/semester/close?dryRun=true   معاينة بدون كلمة مرور وبدون ما نكتب إشي
export const closeCurrentSemester = asyncHandler(async (req, res) => {
    const dryRun = req.query.dryRun === 'true';
    if (!dryRun) await verifyAdminPassword(req.user.userId, req.body.password);

    // 1) "نطلب" علامات الفصل الحالي من نظام الجامعة
    const current = await prisma.semester.findFirst({ where: { isCurrent: true } });
    const csvText = await readGradesFile(current);
    if (csvText === null) {
        throw new AppError(
            `علامات الفصل الحالي لم تصدر بعد من نظام الجامعة (${path.basename(gradesFilePath(current))})`,
            404,
        );
    }

    // 2) معاينة أو تنفيذ
    const report = await closeSemester(csvText, { dryRun });

    res.status(report.ready ? 200 : 400).json(report);
});