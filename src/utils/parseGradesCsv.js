const HEADER = ['universityId', 'courseCode', 'grade', 'result'];

export function parseGradesCsv(text) {
    const rows = [];
    const errors = [];

    // نشيل BOM (الحرف الخفي اللي بأول الملف) ونقسم لأسطر (يدعم \n و \r\n)
    const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);

    let headerFound = false;
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (line === '') continue;
        const lineNo = i + 1;

        const cols = line.split(',').map((c) => c.trim());

        // أول سطر غير فاضي لازم يكون الرأس
        if (!headerFound) {
            if (cols.join(',') !== HEADER.join(',')) {
                errors.push(`السطر ${lineNo}: رأس الملف غير صحيح. المتوقع: ${HEADER.join(',')}`);
                return { rows, errors };
            }
            headerFound = true;
            continue;
        }

        if (cols.length !== 4) {
            errors.push(`السطر ${lineNo}: لازم 4 أعمدة`);
            continue;
        }

        const [universityId, courseCode, gradeText, result] = cols;

        if (universityId === '' || courseCode === '') {
            errors.push(`السطر ${lineNo}: الرقم الجامعي ورمز المادة مطلوبين`);
            continue;
        }

        const hasGrade = gradeText !== '';
        const hasResult = result !== '';
        if (hasGrade === hasResult) {
            errors.push(`السطر ${lineNo}: لازم تكون علامة أو نتيجة (P/F)، مش الاثنين ولا فاضيين`);
            continue;
        }

        if (hasGrade) {
            const grade = Number(gradeText);
            if (!Number.isFinite(grade) || grade < 0 || grade > 100) {
                errors.push(`السطر ${lineNo}: العلامة لازم تكون رقم بين 0 و100`);
                continue;
            }
            rows.push({ line: lineNo, universityId, courseCode, grade, result: null });
        } else {
            if (result !== 'P' && result !== 'F') {
                errors.push(`السطر ${lineNo}: النتيجة لازم تكون P أو F`);
                continue;
            }
            rows.push({ line: lineNo, universityId, courseCode, grade: null, result });
        }
    }

    if (!headerFound) errors.push('الملف فاضي');
    return { rows, errors };
}