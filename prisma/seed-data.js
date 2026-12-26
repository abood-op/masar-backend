// يبني كل البيانات التجريبية بالذاكرة (بدون لمس الداتا بيس) بشكل ثابت (deterministic)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { slotsForCourse } from '../src/utils/timeSlots.js'
import { PLACEMENT_EXAMS } from '../src/utils/placement.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

// ---------- مولّد أرقام عشوائية ثابت ----------
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rnd = mulberry32(20262027)
const pick = (arr) => arr[Math.floor(rnd() * arr.length)]
const normal = (mean, sd) => {
  const u = 1 - rnd(), v = rnd()
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

// ---------- الخطط ----------
const PLAN_FILES = [
  'plan-cybersecurity.json',
  'plan-information-systems.json',
  'plan-computer-science.json',
  'plan-software-engineering.json',
  'plan-data-science.json',
]
const plans = PLAN_FILES.map((f) =>
  JSON.parse(fs.readFileSync(path.join(__dirname, 'data', f), 'utf8')),
)

export const majors = plans.map((p) => ({
  code: p.major.code,
  name: p.major.name,
  requiredHours: p.major.requiredHours,
}))

// ---------- بيانات الـ AI (نسخة من massar_data/input بريبو زميلنا) ----------
// منها: نوع كل مادة ومكانها، المواد المطروحة الفصل الجاي، الدكاترة الحقيقيين، القواعد والموارد
const readAi = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'ai', f), 'utf8'))
const AI_COURSES = readAi('courses.json').courses
const AI_TEACHERS = readAi('teachers.json').teachers
const AI_RULES = readAi('rules.json').rules
const AI_LIMITS = readAi('limits.json').limits

// المواد (فريدة بالكود) — نفس المادة بتنحط مرة وحدة حتى لو بأكثر من خطة
const courseMap = new Map()
for (const p of plans)
  for (const c of p.courses)
    if (!courseMap.has(c.code))
      courseMap.set(c.code, { code: c.code, name: c.name, creditHours: c.hours, gradeType: c.gradeType })

// 11 مادة رمزها عند الـ AI غير رمزها بخططنا (نفس الاسم)، فبنربطهم بالاسم بعد توحيد الهمزات والتاء المربوطة
const normName = (s) => s.replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').trim()
const codeByName = new Map([...courseMap.values()].map((c) => [normName(c.name), c.code]))
const aiByCode = new Map() // رمزنا -> مادة الـ AI
for (const a of AI_COURSES) {
  const code = courseMap.has(a.code) ? a.code : codeByName.get(normName(a.name))
  if (!code) throw new Error(`مادة الـ AI ${a.code} ${a.name} مش موجودة بخططنا`)
  aiByCode.set(code, a)
}
const ourCode = (aiCode) => {
  if (courseMap.has(aiCode)) return aiCode
  const a = AI_COURSES.find((c) => c.code === aiCode)
  return a ? codeByName.get(normName(a.name)) : undefined
}

const KIND = { lab: 'LAB', field_training: 'FIELD_TRAINING', graduation_project: 'GRADUATION_PROJECT' }
const ROOM_TYPE = { classroom: 'CLASSROOM', lab: 'LAB', both: 'BOTH', online: 'ONLINE', no_room: 'NO_ROOM' }
const OUTSIDE = { languages: 'LANGUAGES', science: 'SCIENCE', engineering: 'ENGINEERING' }
export const courses = [...courseMap.values()].map((c) => {
  const a = aiByCode.get(c.code) ?? {}
  return {
    ...c,
    kind: KIND[a.kind] ?? 'LECTURE',
    scheduledByCollege: a.scheduled_by_college === true,
    roomType: ROOM_TYPE[a.room] ?? null,
    outsideDepartment: OUTSIDE[a.outside_department] ?? null,
  }
})
const isCollegeCourse = (code) => aiByCode.get(code)?.scheduled_by_college === true

// ---------- الفصول ----------
export const SUMMER_MAX_HOURS = 10 // الفصل الصيفي اختياري وبحد أقصى 10 ساعات
export const PASS_MARK = 50 // علامة النجاح (من 100)
export const MIN_GRADE = 35 // أدنى علامة (الرسوب بين 35 و49)
export const EXCELLENT_FROM = 84 // الامتياز يبدأ من 84
export const semesters = [
  ['2022/2023', 'FIRST'], ['2022/2023', 'SECOND'], ['2022/2023', 'SUMMER'],
  ['2023/2024', 'FIRST'], ['2023/2024', 'SECOND'], ['2023/2024', 'SUMMER'],
  ['2024/2025', 'FIRST'], ['2024/2025', 'SECOND'], ['2024/2025', 'SUMMER'],
  ['2025/2026', 'FIRST'], ['2025/2026', 'SECOND'], ['2025/2026', 'SUMMER'],
  ['2026/2027', 'FIRST'],
].map(([academicYear, term], i, a) => ({
  academicYear, term, isCurrent: i === a.length - 1,
  startYear: Number(academicYear.slice(0, 4)),
}))

// ---------- القاعات ----------
// القاعات الحقيقية (room_capacity_inventory.csv): [الرمز، الاسم، النوع، السعة، كلية القاعة الخارجية]
// القاعات الخارجية سعتها تقديرية، وبتستقبل مواد متطلبات الجامعة اللي بتندرّس برا الكلية
const ROOM_DATA = [
  ['T101', '101تكنولوجيا', 'classroom', 73],
  ['T102', '102تكنولوجيا', 'classroom', 70],
  ['T103', '103تكنولوجيا', 'classroom', 69],
  ['T104', '104تكنولوجيا', 'classroom', 70],
  ['T105', '105تكنولوجيا', 'classroom', 78],
  ['T204', '204تكنولوجيا', 'classroom', 75],
  ['LAB_DUAL', 'م.ح دراسات الثنائية', 'computer_lab', 30],
  ['LAB1', 'م.ح.ت.م1', 'computer_lab', 38],
  ['LAB2', 'م.ح.ت.م2', 'computer_lab', 38],
  ['LAB3', 'م.ح.ت.م3', 'computer_lab', 28],
  ['LAB4', 'م.ح.ت.م4', 'computer_lab', 28],
  ['LAB5', 'م.ح.ت.م5', 'computer_lab', 27],
  ['LAB6', 'م.ح.ت.م6', 'computer_lab', 28],
  ['LAB7', 'م.ح.ت.م7', 'computer_lab', 21],
  ['LAB_IOT', 'مختبر انترنت الأشياء', 'computer_lab', 13],
  ['LAB_GIZ', 'مختبر GIZ', 'computer_lab', 20],
  ['EXT_LANG_1', 'خارج الكلية — قاعة لغات تقديرية', 'external_languages_classroom', 100, '02'],
  ['EXT_SCIENCE_1', 'خارج الكلية — قاعة علوم تقديرية', 'external_science_classroom', 100, '03'],
  ['EXT_ENG_1', 'خارج الكلية — قاعة هندسة تقديرية', 'external_engineering_classroom', 100, '05'],
  ['EXT_ENG_LAB_1', 'خارج الكلية — مختبر هندسة تقديري', 'external_engineering_lab', 40, '05'],
]
export const rooms = ROOM_DATA.map(([, name, type, capacity]) => ({
  name,
  capacity,
  type: type.endsWith('lab') ? 'LAB' : 'LECTURE_HALL',
  isExternal: type.startsWith('external'),
}))
const ROOM_META = new Map(ROOM_DATA.map(([code, name, type, , faculty]) => [name, { code, external: type.startsWith('external'), faculty }]))

// أكبر شعبة = أكبر قاعة من نوعها داخل الكلية
const MAX_GROUP = {
  LAB: Math.max(...rooms.filter((r) => r.type === 'LAB' && !ROOM_META.get(r.name).external).map((r) => r.capacity)),
  LECTURE_HALL: Math.max(...rooms.filter((r) => r.type === 'LECTURE_HALL' && !ROOM_META.get(r.name).external).map((r) => r.capacity)),
}

// القاعات المناسبة لشعبة: نفس النوع وسعتها تكفي، الأصغر أول (عشان القاعات الكبيرة تضل للشعب الكبيرة)
// مواد الكلية (06) بقاعات الكلية، ومواد الكليات الثانية بالقاعة الخارجية لكليتها أول، وبعدين أي قاعة
function roomsFor(courseCode, isLab, size) {
  const type = isLab ? 'LAB' : 'LECTURE_HALL'
  const fits = rooms.filter((r) => r.type === type && r.capacity >= size).sort((a, b) => a.capacity - b.capacity)
  const college = fits.filter((r) => !ROOM_META.get(r.name).external)
  if (courseCode.startsWith('06')) return college
  const external = fits.filter((r) => ROOM_META.get(r.name).external)
  const own = external.filter((r) => ROOM_META.get(r.name).faculty === courseCode.slice(0, 2))
  return [...own, ...external.filter((r) => !own.includes(r)), ...college]
}

// ---------- أسماء ----------
const FIRST_M = ['محمد', 'أحمد', 'عمر', 'خالد', 'يوسف', 'إبراهيم', 'عبدالله', 'سامر', 'ليث', 'زيد', 'حمزة', 'مؤمن', 'طارق', 'باسل', 'أنس']
const FIRST_F = ['سارة', 'لينا', 'رند', 'هبة', 'دانا', 'ريم', 'آية', 'تقوى', 'نور', 'ملك', 'جنى', 'سجى', 'رهف', 'تالا', 'ديما']
const LAST = ['الحنيطي', 'المعايطة', 'الشرفات', 'العدوان', 'الخوالدة', 'الطراونة', 'السرحان', 'الصرايرة', 'الحجايا', 'العمرو', 'النعيمات', 'الربيع', 'البطوش', 'الهويمل']
const randName = () => `${pick(rnd() < 0.5 ? FIRST_M : FIRST_F)} ${pick(FIRST_M)} ${pick(LAST)}`

// ---------- المستخدمين ----------
export const DEFAULT_PASSWORD = 'Masar@123'
export const admin = { universityId: 'admin', name: 'مدير النظام' }

// الدكاترة الحقيقيين (23) من teachers.json تبع الـ AI
// قبل كنا نولّد 25 دكتور بأسماء عشوائية (كل واحد بياخد رقمين من المولّد). بنستهلك نفس الـ 50 رقم
// عشان باقي البيانات (الطلاب وعلاماتهم) تضل نفسها بالزبط
for (let k = 0; k < 50; k++) rnd()

const RANK = { 'مدرس': 'LECTURER', 'دكتور': 'ASSISTANT_PROFESSOR', 'أستاذ دكتور': 'PROFESSOR' }
// تخصص الدكتور = القسم اللي أغلب مواده منه (من رمز المادة)، وعند التعادل القسم غير علم الحاسوب
// (مواد 0612 مشتركة بكل التخصصات، فهي أضعف دليل)
const DEPT = { '0612': 'CS', '0613': 'CIS', '0614': 'SE', '0615': 'DS', '0616': 'CYB' }
const majorOfTeacher = (codes) => {
  const count = {}
  for (const c of codes) if (DEPT[c.slice(0, 4)]) count[DEPT[c.slice(0, 4)]] = (count[DEPT[c.slice(0, 4)]] || 0) + 1
  return Object.entries(count).sort((a, b) => b[1] - a[1] || (a[0] === 'CS') - (b[0] === 'CS'))[0]?.[0] ?? 'CS'
}
// توحيد الألقاب: "د . علي" -> "د. علي"، "أ.د مالك" -> "أ.د. مالك"
const cleanName = (n) => n.replace(/^أ\.?\s*د\s*\.?\s*/, 'أ.د. ').replace(/^د\s*\.\s*/, 'د. ').replace(/\s+/g, ' ').trim()

export const instructors = []
majors.forEach((m, mi) => {
  AI_TEACHERS.filter((t) => majorOfTeacher(t.courses) === m.code).forEach((t, k) => {
    instructors.push({
      universityId: `9${mi + 1}${String(k + 1).padStart(2, '0')}`, // نفس شكل الأرقام القديمة (9101، 9102...)
      name: cleanName(t.name),
      majorCode: m.code,
      academicRank: RANK[t.rank],
      isAvailable: t.active !== false,
      acceptsExtraLoad: t.wants_extra_hours === true,
      canTeach: [...new Set(t.courses.map(ourCode).filter(Boolean))], // «المواد اللي بقدر أدرّسها» برموزنا
    })
  })
})
const canTeach = (inst, code) => inst.canTeach.includes(code)

// ---------- محاكاة الطلاب والسجل الأكاديمي ----------
const CAP = { UNIVERSITY_ELECTIVE: 9, MAJOR_ELECTIVE: 9 }
const level = (code) => Number(code[4]) // رقم المستوى داخل الكود

// الرقم الجامعي: [نوع القبول 1][سنة الدخول 4][رقم الكلية 06][رقم التخصص 2][التسلسلي 3]
// مثال: 120230622051 = قبول 1، سنة 2023، كلية 06، تخصص علم الحاسوب 22، تسلسلي 051
// تنبيه: رقم تخصص علم الحاسوب (22) مؤكد، والباقي أرقام مؤقتة، عدّلها حسب أرقام الجامعة الفعلية
export const ADMISSION_TYPE = 1
export const FACULTY_NUMBER = '06'
export const MAJOR_NUMBER = { CS: '22', CIS: '23', SE: '24', DS: '25', CYB: '26' }
const studentId = (entryYear, majorCode, serial) =>
  `${ADMISSION_TYPE}${entryYear}${FACULTY_NUMBER}${MAJOR_NUMBER[majorCode]}${String(serial).padStart(3, '0')}`

const students = []
const enrollments = [] // { studentUid, courseCode, semIdx, status, grade }
const STUDENTS_PER_MAJOR_YEAR = 3
const ENTRY_YEARS = [2022, 2023, 2024, 2025]
const NEW_ENTRY_YEAR = 2026 // دفعة جديدة بأول فصل إلها (الفصل الحالي)

// بنولّد الدفعة الجديدة بلفة لحالها بعد القديمة، عشان أرقام المولّد العشوائي للدفعات القديمة تضل نفسها
const generateCohorts = (years) => plans.forEach((plan, mi) => {
  const byCode = new Map(plan.courses.map((c) => [c.code, c]))
  for (const entryYear of years) {
    for (let n = 0; n < STUDENTS_PER_MAJOR_YEAR; n++) {
      const ability = Math.min(88, Math.max(55, normal(74, 9)))
      const st = {
        universityId: studentId(entryYear, plan.major.code, n + 1),
        name: randName(), majorCode: plan.major.code, entryYear,
        ability, history: [],
      }
      const passed = new Set()
      const regTypeHours = {}
      let doneHours = 0
      const startIdx = semesters.findIndex((s) => s.startYear === entryYear && s.term === 'FIRST')
      for (let si = startIdx; si < semesters.length; si++) {
        const isCurrent = semesters[si].isCurrent
        const isSummer = semesters[si].term === 'SUMMER'
        if (isSummer && rnd() > 0.35) { st.history.push({ semIdx: si, marker: true }); continue } // الصيفي اختياري
        const maxHours = isSummer ? SUMMER_MAX_HOURS : 18
        const chosen = []
        let hours = 0
        const eligible = plan.courses
          .filter((c) => !passed.has(c.code) && !chosen.includes(c.code))
          .filter((c) => {
            if (c.type in CAP && (regTypeHours[c.type] || 0) >= CAP[c.type]) return false
            if (c.minHours && doneHours < c.minHours) return false
            return c.prereqs.every((p) => passed.has(p) || (c.concurrent || []).includes(p))
          })
          .sort((a, b) => {
            const fa = st.history.some((h) => h.courseCode === a.code) ? -1 : 0
            const fb = st.history.some((h) => h.courseCode === b.code) ? -1 : 0
            return fa - fb || level(a.code) - level(b.code) || a.code.localeCompare(b.code)
          })
        const target = isSummer ? 7 + Math.floor(rnd() * 4) : 15 + (rnd() < 0.2 ? 3 : 0) - (rnd() < 0.15 ? 3 : 0)
        for (const c of eligible) {
          if (hours >= target) break
          if (hours + c.hours > maxHours) continue
          // المتطلب المتزامن لازم يكون ناجح أو مختار بنفس الفصل
          const ok = c.prereqs.every((p) => passed.has(p) || (chosen.includes(p) && (c.concurrent || []).includes(p)))
          if (!ok) continue
          if (c.type in CAP && (regTypeHours[c.type] || 0) + c.hours > CAP[c.type]) continue
          chosen.push(c.code); hours += c.hours
          if (c.type in CAP) regTypeHours[c.type] = (regTypeHours[c.type] || 0) + c.hours
        }
        const semResults = []
        for (const code of chosen) {
          const c = byCode.get(code)
          let status = 'REGISTERED', grade = null
          if (!isCurrent) {
            if (c.gradeType === 'PASS_FAIL') status = rnd() < 0.97 ? 'PASSED' : 'FAILED'
            else {
              grade = Math.round(Math.min(100, Math.max(MIN_GRADE, normal(ability, 11))))
              status = grade >= PASS_MARK ? 'PASSED' : 'FAILED'
            }
            if (status === 'PASSED') { passed.add(code) }
            else if (c.type in CAP) regTypeHours[c.type] -= c.hours // الاختياري الراسب ممكن يبدّله
          }
          semResults.push({ courseCode: code, hours: c.hours, status, grade })
          st.history.push({ courseCode: code, semIdx: si })
          enrollments.push({ studentUid: st.universityId, courseCode: code, semIdx: si, status, grade })
        }
        if (!isCurrent) {
          // الساعات المنجزة تتحدث بعد نهاية الفصل (متطلبات "س.م" تعتمد عليها بالفصل التالي)
          for (const r of semResults) if (r.status === 'PASSED') doneHours += r.hours
        }
        st.history.push({ semIdx: si, marker: true })
      }
      st.completedHours = doneHours
      students.push(st)
    }
  }
})
generateCohorts(ENTRY_YEARS)
generateCohorts([NEW_ENTRY_YEAR])

// ---------- امتحانات المستوى والمواد الاستدراكية ----------
// القاعدة: امتحان المستوى بأول فصل للطالب، والنجاح فيه بيسقط المادة الاستدراكية (بتنحسب ناجح بنفس الفصل).
// الدفعات القديمة: كلهم ناجحين بالامتحانات (عشان باقي تاريخهم يضل منطقي: اللغة العربية 101 مثلاً بالفصل الثاني).
// الدفعة الجديدة (أول فصل إلها هو الحالي): ما إلها شي هون، نتائجها بتيجي بملف العلامات وقت إنهاء الفصل.
// ملاحظة: الحلقة فوق بتختار هالمواد زي أي مادة صفر ساعات، وهون بس بنعدّل تسجيلاتها،
// فباقي الداتا (العلامات والمعدلات ولوحات الشرف) ما بتتغير.
{
  const placementCodes = new Set([...Object.keys(PLACEMENT_EXAMS), ...Object.values(PLACEMENT_EXAMS)])
  const firstSemOf = new Map(students.map((st) => [st.universityId, semesters.findIndex((s) => s.startYear === st.entryYear && s.term === 'FIRST')]))
  const kept = []
  for (const e of enrollments) {
    if (!placementCodes.has(e.courseCode)) { kept.push(e); continue }
    const first = firstSemOf.get(e.studentUid)
    if (e.semIdx !== first || semesters[first].isCurrent) continue // إعادة، أو أول فصل لسا ما خلص
    kept.push({ ...e, status: 'PASSED', grade: null })
  }
  enrollments.length = 0
  enrollments.push(...kept)
}

// المعدل التراكمي + الترتيب + المعدل الفصلي
const semGpa = new Map() // `${uid}|${semIdx}` -> {gpa,hours}
// المعدل من 100 = مجموع (العلامة × الساعات) ÷ مجموع الساعات، للمواد ذات العلامة الرقمية فقط
const gpaOf = (rows) => {
  let pts = 0, h = 0
  for (const r of rows) {
    const c = courseMap.get(r.courseCode)
    if (c.gradeType !== 'NUMERIC' || c.creditHours === 0 || r.grade == null) continue
    pts += r.grade * c.creditHours; h += c.creditHours
  }
  return { gpa: h ? Math.round((pts / h) * 100) / 100 : 0, hours: h }
}
// عند إعادة المادة تحل العلامة الجديدة محل القديمة: نأخذ آخر محاولة فقط لكل مادة
const latestAttempts = (rows) => {
  const m = new Map()
  for (const r of rows) if (!m.has(r.courseCode) || m.get(r.courseCode).semIdx < r.semIdx) m.set(r.courseCode, r)
  return [...m.values()]
}
for (const st of students) {
  const mine = enrollments.filter((e) => e.studentUid === st.universityId && e.status !== 'REGISTERED')
  st.gpa = gpaOf(latestAttempts(mine)).gpa
  for (const si of new Set(mine.map((e) => e.semIdx))) {
    const rows = mine.filter((e) => e.semIdx === si)
    const g = gpaOf(rows)
    const passedHours = rows.filter((r) => r.status === 'PASSED').reduce((s, r) => s + courseMap.get(r.courseCode).creditHours, 0)
    semGpa.set(`${st.universityId}|${si}`, { gpa: g.gpa, hours: passedHours })
  }
}
for (const key of new Set(students.map((s) => `${s.majorCode}|${s.entryYear}`))) {
  const group = students.filter((s) => `${s.majorCode}|${s.entryYear}` === key).sort((a, b) => b.gpa - a.gpa)
  group.forEach((s, i) => (s.batchRank = i + 1))
}
export { students, enrollments }

// ---------- الجريدة الحالية (شُعب + مواعيد) بدون تعارض قاعات/دكاترة ----------
const CUR = semesters.length - 1
const curEnr = enrollments.filter((e) => e.semIdx === CUR)
const byCourse = new Map()
for (const e of curEnr) {
  if (!byCourse.has(e.courseCode)) byCourse.set(e.courseCode, [])
  byCourse.get(e.courseCode).push(e.studentUid)
}

// الأوقات من src/utils/timeSlots.js (نفس الأوقات اللي بيختار منها الأدمن)
const occupied = { room: new Map(), instr: new Map() } // key -> [{days,start,end}]
const clash = (list, days, s, e) =>
  (list || []).some((o) => o.days.some((d) => days.includes(d)) && s < o.end && o.start < e)
const reserve = (map, key, days, s, e) => {
  if (!map.has(key)) map.set(key, [])
  map.get(key).push({ days, start: s, end: e })
}

export const sections = [] // { courseCode, number, instructorUid, roomName, days, start, end, studentUids }
const instrLoad = new Map()
for (const [code, uids] of byCourse) {
  const c = courseMap.get(code)
  const isLab = c.name.includes('مختبر')
  const capacity = MAX_GROUP[isLab ? 'LAB' : 'LECTURE_HALL']
  const groups = []
  for (let i = 0; i < uids.length; i += capacity) groups.push(uids.slice(i, i + capacity))
  groups.forEach((group, gi) => {
    const first = students.find((s) => s.universityId === group[0])
    const pool = instructors.filter((i) => i.majorCode === first.majorCode)
    const roomsOfType = roomsFor(code, isLab, group.length)
    let done = false
    for (const { days, start, end } of slotsForCourse(c)) {
      if (done) break
      // مادة كلية: بس الدكاترة اللي بيقدروا يدرّسوها. غيرها (متطلبات جامعة) متل قبل: أي دكتور
      const allowed = isCollegeCourse(code) ? (i) => canTeach(i, code) : () => true
      for (const inst of [...pool, ...instructors.filter((i) => !pool.includes(i))].filter(allowed).sort((a, b) => (instrLoad.get(a.universityId) || 0) - (instrLoad.get(b.universityId) || 0))) {
        const r = roomsOfType.find((rm) => !clash(occupied.room.get(rm.name), days, start, end))
        if (!r || clash(occupied.instr.get(inst.universityId), days, start, end)) continue
        reserve(occupied.room, r.name, days, start, end)
        reserve(occupied.instr, inst.universityId, days, start, end)
        instrLoad.set(inst.universityId, (instrLoad.get(inst.universityId) || 0) + c.creditHours)
        sections.push({ courseCode: code, number: gi + 1, instructorUid: inst.universityId, roomName: r.name, days, start, end, studentUids: group })
        done = true
        break
      }
    }
    if (!done) throw new Error(`تعذر جدولة ${code}`)
  })
}

// ---------- امتحانات منتصف الفصل (مادة = موعد خاص فيها، فما في تعارض للطلاب) ----------
export const exams = []
{
  const times = [[9 * 60, 10 * 60], [11 * 60, 12 * 60], [13 * 60, 14 * 60]]
  const start = new Date(Date.UTC(2026, 11, 6)) // الأحد 2026-12-06
  let slot = 0
  const done = new Map()
  for (const s of sections) {
    if (!done.has(s.courseCode)) {
      const dayIndex = Math.floor(slot / 3)
      const d = new Date(start)
      d.setUTCDate(d.getUTCDate() + Math.floor(dayIndex / 5) * 7 + (dayIndex % 5))
      done.set(s.courseCode, { date: d, t: times[slot % 3] })
      slot++
    }
    const e = done.get(s.courseCode)
    exams.push({ courseCode: s.courseCode, number: s.number, type: 'MIDTERM', date: e.date, start: e.t[0], end: e.t[1], roomName: s.roomName })
  }
}

// ---------- لوحة الشرف: كل الفصول العادية الماضية (منشورة) ----------
// القاعدة: معدل فصلي ≥ 84 و ساعات مسجّلة بالفصل ≥ 15
// الساعات = كل مواد الفصل (حتى الراسبة ومواد النجاح والرسوب)
// المعدل الفصلي = المواد الرقمية بساعات > 0 (حتى الراسبة بعلامتها)
export const HONOR_MIN_HOURS = 15
export const honor = []
for (let si = 0; si < CUR; si++) {
  if (semesters[si].term === 'SUMMER') continue
  const bySt = new Map()
  for (const e of enrollments) {
    if (e.semIdx !== si) continue
    const c = courseMap.get(e.courseCode)
    const r = bySt.get(e.studentUid) ?? { hours: 0, ws: 0, gh: 0 }
    r.hours += c.creditHours
    if (c.gradeType === 'NUMERIC' && c.creditHours > 0 && e.grade !== null) {
      r.ws += e.grade * c.creditHours
      r.gh += c.creditHours
    }
    bySt.set(e.studentUid, r)
  }
  for (const [uid, r] of bySt) {
    const gpa = r.gh > 0 ? Math.round((r.ws / r.gh) * 100) / 100 : 0
    if (r.hours >= HONOR_MIN_HOURS && gpa >= EXCELLENT_FROM) {
      honor.push({ uid, semIdx: si, gpa, hours: r.hours, isPublished: true })
    }
  }
}

export const announcements = [
  {
    title: 'ورشة عمل: بناء تطبيقات الويب باستخدام React & Tailwind CSS',
    body: 'ورشة عمل مكثفة مخصصة لطلاب تكنولوجيا المعلومات لبناء واجهات مستخدم حديثة وتطبيقات تفاعلية مع إعطاء شهادة حضور معتمدة.',
    isPinned: true, location: 'مختبر 3 - كلية تكنولوجيا المعلومات',
    link: 'https://example.com/workshop-react', linkLabel: 'التسجيل في الورشة / التفاصيل',
    createdAt: new Date('2026-11-15T09:00:00Z'),
  },
  {
    title: 'بدء التسجيل للفصل الأول 2026/2027',
    body: 'يسر كلية تكنولوجيا المعلومات الإعلان عن فتح باب التسجيل للفصل الأول. يرجى مراجعة الجريدة المنشورة.',
    isPinned: true, location: 'بوابة الطلبة',
    createdAt: new Date('2026-11-20T09:00:00Z'),
  },
  {
    title: 'تنبيه هام: بدء فترة السحب والإضافة للفصل الدراسي الحالي',
    body: 'يرجى من جميع الطلبة الالتزام بالمواعيد المحددة في التقويم الأكاديمي لعمليات السحب والإضافة تجنباً للغرامات الأكاديمية.',
    isPinned: false, location: 'موقع التسجيل الإلكتروني',
    createdAt: new Date('2026-11-10T09:00:00Z'),
  },
  {
    title: 'موعد امتحانات منتصف الفصل',
    body: 'تبدأ امتحانات منتصف الفصل يوم الأحد 6/12/2026، والجدول متاح في صفحة الامتحانات.',
    isPinned: false, location: 'صفحة الامتحانات',
    createdAt: new Date('2026-11-25T09:00:00Z'),
  },
  {
    title: 'مسابقة البرمجة السنوية',
    body: 'سجّل فريقك (3 طلاب) للمشاركة في مسابقة البرمجة التنافسية، وجوائز قيّمة للفرق الفائزة.',
    isPinned: false, location: 'مختبرات الكلية',
    link: 'https://example.com/contest', linkLabel: 'التسجيل في المسابقة',
    createdAt: new Date('2026-11-12T09:00:00Z'),
  },
]

export const semGpaMap = semGpa
export const courseByCode = courseMap
export const planData = plans.map((p) => ({
  majorCode: p.major.code,
  courses: p.courses.map((c) => ({
    code: c.code, type: c.type, minHours: c.minHours ?? null,
    prereqs: c.prereqs, concurrent: c.concurrent || [],
  })),
}))

// =====================================================================
// الفصول المستقبلية + جريدة الفصل التالي (منشورة) لتجريب اقتراح الجدول
// ملاحظة: هذا القسم بآخر الملف وما بيستخدم المولّد العشوائي،
// فبيانات الطلاب والجريدة الحالية فوق ما بتتغير أبداً.
// =====================================================================

// سلسلة الفصول: أول ← ثاني ← صيفي ← أول (السنة الجاية). الصيفي يتبع سنة الثاني قبله.
// الترتيب هنا = ترتيب الإدخال بالداتا بيس = ترتيب الـ id (زمني)
export const futureSemesters = (() => {
  const out = [
    { academicYear: '2026/2027', term: 'SECOND' },
    { academicYear: '2026/2027', term: 'SUMMER' },
  ]
  for (let y = 2027; y <= 2035; y++)
    for (const term of ['FIRST', 'SECOND', 'SUMMER']) out.push({ academicYear: `${y}/${y + 1}`, term })
  return out.map((s) => ({ ...s, isCurrent: false }))
})()

// المواد المطروحة الفصل الجاي (مواد الكلية بس): من courses.json تبع الـ AI (offered مش موجودة = مطروحة)
export const nextOfferings = courses
  .filter((c) => c.scheduledByCollege)
  .map((c) => ({ courseCode: c.code, offered: aiByCode.get(c.code).offered !== false }))
const notOfferedNext = new Set(nextOfferings.filter((o) => !o.offered).map((o) => o.courseCode))

// قواعد التوليد والموارد: نفس القيم اللي زميلنا شغّال فيها
export const collegeRules = {
  minimumSectionFillPercent: AI_RULES.minimum_section_fill_percent,
  minimumCourseFillPercent: AI_RULES.minimum_course_fill_percent,
  extraOnlyAfterBaseFull: AI_RULES.extra_only_after_every_base_load_is_full,
  extraSharedEvenly: AI_RULES.extra_hours_shared_evenly,
  studentsMayMissCourses: AI_RULES.students_may_miss_courses,
  sectionsMayHaveNoTeacher: AI_RULES.sections_may_have_no_teacher,
}
export const collegeLimits = {
  kind: 'COLLEGE',
  cores: AI_LIMITS.college.cores,
  ramMb: AI_LIMITS.college.ram_mb,
  timeLimitSeconds: AI_LIMITS.college.time_limit_minutes * 60,
}

// طلب الفصل التالي: كل طالب بيختار مواد بافتراض إنه بينجح بمواد الفصل الحالي
// (المتطلب مستوفى إذا الطالب "أخذ" المادة، ناجح أو راسب؛ والمادة الراسبة بتضل مطلوبة = إعادة)
const nextDemand = new Map() // courseCode -> [studentUid]
for (const st of students) {
  const plan = plans.find((p) => p.major.code === st.majorCode)
  const mine = enrollments.filter((e) => e.studentUid === st.universityId)
  const attempted = new Set(mine.map((e) => e.courseCode))
  const passedOrCurrent = new Set(mine.filter((e) => e.status !== 'FAILED').map((e) => e.courseCode))
  const done =
    st.completedHours +
    mine.filter((e) => e.status === 'REGISTERED').reduce((s, e) => s + courseMap.get(e.courseCode).creditHours, 0)

  const typeHours = {}
  for (const code of passedOrCurrent) {
    const pc = plan.courses.find((c) => c.code === code)
    if (pc && pc.type in CAP) typeHours[pc.type] = (typeHours[pc.type] || 0) + pc.hours
  }

  // طالب بأول فصل: نتائج امتحانات المستوى لسا ما صدرت، فبنفترض إنه رح ينجح (عشان تنفتح المواد اللي بعدها)،
  // وبنطلب كمان شعب للاستدراكي للي رح يرسب
  const firstTimer = mine.length > 0 && mine.every((e) => e.semIdx === CUR)
  if (firstTimer) for (const r of Object.values(PLACEMENT_EXAMS)) { attempted.add(r); passedOrCurrent.add(r) }

  const eligible = plan.courses
    .filter((c) => !(c.code in PLACEMENT_EXAMS)) // امتحان المستوى مش مادة بتنسجّل
    .filter((c) => !notOfferedNext.has(c.code)) // مادة كلية مش مطروحة الفصل الجاي
    .filter((c) => !passedOrCurrent.has(c.code))
    .filter((c) => !(c.minHours && done < c.minHours))
    .sort((a, b) => level(a.code) - level(b.code) || a.code.localeCompare(b.code))

  const chosen = []
  let hours = 0
  for (let pass = 0; pass < 2; pass++) {
    // مرحلتين: عشان المتطلب المتزامن (مثل المختبر) ينضاف بعد مادته النظرية
    for (const c of eligible) {
      if (hours >= 15) break
      if (chosen.includes(c.code) || hours + c.hours > 18) continue
      if (c.type in CAP && (typeHours[c.type] || 0) + c.hours > CAP[c.type]) continue
      const ok = c.prereqs.every((p) => attempted.has(p) || (chosen.includes(p) && (c.concurrent || []).includes(p)))
      if (!ok) continue
      chosen.push(c.code)
      hours += c.hours
      if (c.type in CAP) typeHours[c.type] = (typeHours[c.type] || 0) + c.hours
    }
  }
  if (firstTimer) chosen.push(...Object.values(PLACEMENT_EXAMS).filter((r) => plan.courses.some((c) => c.code === r)))
  for (const code of chosen) {
    if (!nextDemand.has(code)) nextDemand.set(code, [])
    nextDemand.get(code).push(st.universityId)
  }
}

// جدولة شعب الفصل التالي (نفس منطق الجريدة الحالية، بدون تعارض قاعات/مدرسين)
const occupied2 = { room: new Map(), instr: new Map() }
const instrLoad2 = new Map()
export const nextSections = [] // { courseCode, number, instructorUid, roomName, days, start, end }
for (const [code, uids] of [...nextDemand].sort((a, b) => a[0].localeCompare(b[0]))) {
  const c = courseMap.get(code)
  const isLab = c.name.includes('مختبر')
  const capacity = MAX_GROUP[isLab ? 'LAB' : 'LECTURE_HALL']
  const groups = []
  for (let i = 0; i < uids.length; i += capacity) groups.push(uids.slice(i, i + capacity))
  groups.forEach((group, gi) => {
    const first = students.find((s) => s.universityId === group[0])
    const pool = instructors.filter((i) => i.majorCode === first.majorCode)
    const roomsOfType = roomsFor(code, isLab, group.length)
    let done = false
    for (const { days, start, end } of slotsForCourse(c)) {
      if (done) break
      const allowed = isCollegeCourse(code) ? (i) => canTeach(i, code) : () => true
      const candidates = [...pool, ...instructors.filter((i) => !pool.includes(i))].filter(allowed).sort(
        (a, b) => (instrLoad2.get(a.universityId) || 0) - (instrLoad2.get(b.universityId) || 0),
      )
      for (const inst of candidates) {
        const r = roomsOfType.find((rm) => !clash(occupied2.room.get(rm.name), days, start, end))
        if (!r || clash(occupied2.instr.get(inst.universityId), days, start, end)) continue
        reserve(occupied2.room, r.name, days, start, end)
        reserve(occupied2.instr, inst.universityId, days, start, end)
        instrLoad2.set(inst.universityId, (instrLoad2.get(inst.universityId) || 0) + c.creditHours)
        nextSections.push({ courseCode: code, number: gi + 1, instructorUid: inst.universityId, roomName: r.name, days, start, end })
        done = true
        break
      }
    }
    if (!done) throw new Error(`تعذر جدولة ${code} بالفصل التالي`)
  })
}

// =====================================================================
// الساعات المكتبية للدكاترة (الفصل الحالي + التالي)
// 2-3 فترات (ساعة لكل فترة) بأيام مختلفة من الأحد للخميس، بين 9:00 و16:00،
// ما بتتعارض مع محاضرات الدكتور بنفس الفصل. و4 دكاترة بدون ساعات بالفصل الحالي.
// مولّد أرقام مستقل (rnd3) فما بتتغير أي بيانات فوق.
// =====================================================================
const rnd3 = mulberry32(31337)
const EMPTY_CURRENT = new Set(instructors.filter((_, i) => i % 6 === 5).slice(0, 4).map((i) => i.universityId))

function buildOfficeHours(semKey, semSections, skip) {
  const out = []
  for (const inst of instructors) {
    if (skip.has(inst.universityId)) continue
    const teaching = semSections.filter((s) => s.instructorUid === inst.universityId)
    const busy = (day, start, end) => teaching.some((s) => s.days.includes(day) && start < s.end && s.start < end)
    const days = [0, 1, 2, 3, 4].sort(() => rnd3() - 0.5)
    const want = 2 + Math.floor(rnd3() * 2) // 2 أو 3
    for (const day of days) {
      if (out.filter((o) => o.instructorUid === inst.universityId && o.semIdx === semKey).length >= want) break
      const starts = [9, 10, 11, 12, 13, 14, 15].map((h) => h * 60).sort(() => rnd3() - 0.5)
      const start = starts.find((st) => !busy(day, st, st + 60))
      if (start !== undefined) out.push({ instructorUid: inst.universityId, semIdx: semKey, day, start, end: start + 60 })
    }
  }
  return out
}

export const officeHours = [
  ...buildOfficeHours('current', sections, EMPTY_CURRENT),
  ...buildOfficeHours('next', nextSections, new Set()),
]