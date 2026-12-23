// =====================================================================
// أوقات المحاضرات الثابتة بالجامعة
// كل الأوقات هون بالدقائق من بداية اليوم (8:30 = 510) عشان المقارنة تكون أرقام
// الملف مشترك: الـ seed بيجدول فيه، والأدمن بيختار منه لما يضيف شعبة
// =====================================================================

export const DAY_LETTERS = ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'];

// محاضرات الساعة: من 8:30 لـ 3:30 (آخر محاضرة بتخلص 4:30)
const HOURLY_STARTS = [510, 570, 630, 690, 750, 810, 870, 930];

// محاضرات الساعة ونص (إثنين وأربعاء): من 8:30 لـ 2:30 (آخر محاضرة بتخلص 4:00)
const LONG_STARTS = [510, 600, 690, 780, 870];

export const isLabCourse = (course) => course.name.includes('مختبر');

// كل الأوقات المسموحة لمادة، حسب نوعها:
// مختبر: يوم واحد (أحد أو ثلاثاء أو خميس) ساعة
// مادة ساعتين: أحد وثلاثاء، ساعة
// باقي المواد (3 ساعات و0 ساعات): أحد ثلاثاء خميس ساعة، أو إثنين أربعاء ساعة ونص
export function slotsForCourse(course) {
    const slots = [];
    const add = (days, start, length) => slots.push({ days, start, end: start + length });

    if (isLabCourse(course)) {
        for (const day of [0, 2, 4]) for (const start of HOURLY_STARTS) add([day], start, 60);
    } else if (course.creditHours === 2) {
        for (const start of HOURLY_STARTS) add([0, 2], start, 60);
    } else {
        for (const start of HOURLY_STARTS) add([0, 2, 4], start, 60);
        for (const start of LONG_STARTS) add([1, 3], start, 90);
    }

    // الأبكر أول، وبنفس الساعة حسب أول يوم
    return slots.sort((a, b) => a.start - b.start || a.days[0] - b.days[0]);
}

// تحويلات بين الدقائق والنص والـ Time تبع الداتا بيس
export const minutesOf = (date) => date.getUTCHours() * 60 + date.getUTCMinutes();
export const toHHMM = (min) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
export const timeOf = (min) => new Date(Date.UTC(1970, 0, 1, Math.floor(min / 60), min % 60));
export const daysLabel = (days) => [...days].sort((a, b) => a - b).map((d) => DAY_LETTERS[d]).join(' ');