import fs from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../utils/AppError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { closeSemester } from '../utils/closeSemester.js';
import { gradesFilePath } from '../utils/gradesFile.js';

export const closeCurrentSemester = asyncHandler(async (req, res) => {
    // 1) "نطلب" علامات الفصل الحالي من نظام الجامعة
    const current = await prisma.semester.findFirst({ where: { isCurrent: true } });
    const filePath = gradesFilePath(current);

    let csvText;
    try {
        csvText = await fs.readFile(filePath, 'utf8');
    } catch (err) {
        if (err.code === 'ENOENT') {
            throw new AppError(
                `علامات الفصل الحالي لم تصدر بعد من نظام الجامعة (${path.basename(filePath)})`,
                404,
            );
        }
        throw err;
    }

    // 2) معاينة أو تنفيذ
    const dryRun = req.query.dryRun === 'true';
    const report = await closeSemester(csvText, { dryRun });

    res.status(report.errors.length > 0 ? 400 : 200).json(report);
});