import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// "داتا بيس الجامعة" الوهمية: مجلد prisma/data بجذر المشروع
export const GRADES_DIR = path.join(__dirname, '..', '..', 'prisma', 'data');

export function gradesFilePath(semester) {
    const year = semester.academicYear.replace('/', '-');
    return path.join(GRADES_DIR, `grades-${year}-${semester.term}.csv`);
}

// "نطلب" علامات الفصل من نظام الجامعة: نص الملف، أو null إذا لسا ما وصل
export async function readGradesFile(semester) {
    try {
        return await fs.readFile(gradesFilePath(semester), 'utf8');
    } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
    }
}