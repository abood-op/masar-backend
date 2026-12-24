// يولّد ملف علامات تجريبي (CSV) لكل المواد المسجّلة (REGISTERED) بالفصل الحالي.
// الغرض: محاكاة "العلامات اللي بتجي من نظام الجامعة" لتجربة كبسة إنهاء الفصل.
// التشغيل:  node prisma/generate-grades.js
// الناتج:   prisma/data/grades-<السنة>-<الفصل>.csv  (تقدر تعدّله بإيدك قبل الاستيراد)
import 'dotenv/config'
import fs from 'node:fs'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { gradesFilePath } from '../src/utils/gradesFile.js'
import { PLACEMENT_EXAMS } from '../src/utils/placement.js'
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) })

const PASS_MARK = 50
const MIN_GRADE = 35

// مولّد أرقام ثابت: نفس الملف بكل مرة (لو بدك علامات مختلفة غيّر الرقم)
function mulberry32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rnd = mulberry32(4242)
const rndPlacement = mulberry32(9898) // مولّد لحاله لامتحانات المستوى (عشان علامات المواد تضل نفسها)
const normal = (mean, sd) => {
  const u = 1 - rnd(), v = rnd()
  return mean + sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

async function main() {
  const semester = await prisma.semester.findFirst({ where: { isCurrent: true } })

  const rows = await prisma.enrollment.findMany({
    where: { semesterId: semester.id, status: 'REGISTERED' },
    select: {
      student: { select: { gpa: true, user: { select: { universityId: true } } } },
      course: { select: { code: true, gradeType: true } },
    },
    orderBy: [{ studentId: 'asc' }, { courseId: 'asc' }],
  })

  const lines = ['universityId,courseCode,grade,result']
  let failed = 0
  for (const r of rows) {
    const universityId = r.student.user.universityId
    if (r.course.gradeType === 'PASS_FAIL') {
      // مواد النجاح والرسوب (ن): ما إلها علامة، النتيجة P أو F
      const result = rnd() < 0.97 ? 'P' : 'F'
      if (result === 'F') failed++
      lines.push(`${universityId},${r.course.code},,${result}`)
    } else {
      const gpa = Number(r.student.gpa)
      const mean = gpa >= PASS_MARK ? gpa : 68 // طالب بدون معدل سابق
      const grade = Math.round(Math.min(100, Math.max(MIN_GRADE, normal(mean, 11))))
      if (grade < PASS_MARK) failed++
      lines.push(`${universityId},${r.course.code},${grade},`)
    }
  }

  // امتحانات المستوى: لطلاب أول فصل إلهم (كل تسجيلاتهم بهاد الفصل)
  const firstTimers = await prisma.student.findMany({
    where: { enrollments: { some: { semesterId: semester.id }, every: { semesterId: semester.id } } },
    select: { user: { select: { universityId: true } } },
    orderBy: { userId: 'asc' },
  })
  let placementFailed = 0
  for (const st of firstTimers) {
    for (const exam of Object.keys(PLACEMENT_EXAMS)) {
      const result = rndPlacement() < 0.75 ? 'P' : 'F'
      if (result === 'F') placementFailed++
      lines.push(`${st.user.universityId},${exam},,${result}`)
    }
  }

  const file = gradesFilePath(semester)
  fs.writeFileSync(file, '﻿' + lines.join('\n') + '\n', 'utf8') // BOM عشان Excel يقرأه صح
  console.log(`✅ ${rows.length} صف علامات للفصل ${semester.academicYear} ${semester.term} (منها ${failed} رسوب)`)
  console.log(`✅ ${firstTimers.length * 3} نتيجة امتحان مستوى لـ ${firstTimers.length} طالب بأول فصل (منها ${placementFailed} رسوب)`)
  console.log(`   الملف: ${file}`)
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => prisma.$disconnect())