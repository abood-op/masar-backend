import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// "داتا بيس الجامعة" الوهمية: مجلد prisma/data بجذر المشروع
export const GRADES_DIR = path.join(__dirname, '..', '..', 'prisma', 'data');

export function gradesFilePath(semester) {
    const year = semester.academicYear.replace('/', '-');
    return path.join(GRADES_DIR, `grades-${year}-${semester.term}.csv`);
}