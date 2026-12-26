import 'dotenv/config'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import bcrypt from 'bcryptjs'
import * as D from './seed-data.js'

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) })
const time = (min) => new Date(Date.UTC(1970, 0, 1, Math.floor(min / 60), min % 60))

// تاريخ إنهاء تقريبي للفصول الماضية: الأول بأواخر كانون الثاني، الثاني بحزيران، الصيفي بأيلول
// (كلهم بالسنة الثانية من السنة الدراسية: الأول 2025/2026 بيسكّر 2026-01-24)
const CLOSE_DATES = { FIRST: '01-24', SECOND: '06-18', SUMMER: '09-10' }
const closedAtOf = (academicYear, term) =>
  new Date(`${Number(academicYear.slice(0, 4)) + 1}-${CLOSE_DATES[term]}T10:00:00Z`)

async function main() {
  console.log('🧹 تفريغ الجداول...')
  // الترتيب مهم بسبب العلاقات؛ TRUNCATE ... CASCADE يضمن نظافة كاملة ويصفّر العدّادات
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE ai_runs, course_offerings, college_rules, optimizer_limits,
      instructor_office_hours, honor_board_entries, announcements, exam_rooms, exams, schedule_draft_items,
      schedule_drafts, enrollments, sections, instructor_course_preferences,
      instructor_semester_settings, rooms, semesters, prerequisites, study_plan_courses,
      courses, admins, instructors, students, majors, users RESTART IDENTITY CASCADE`)

  const passwordHash = await bcrypt.hash(D.DEFAULT_PASSWORD, 10)

  // --- التخصصات والمواد والخطط ---
  await prisma.major.createMany({ data: D.majors })
  const majorId = Object.fromEntries((await prisma.major.findMany()).map((m) => [m.code, m.id]))

  await prisma.course.createMany({ data: D.courses })
  const courseId = Object.fromEntries((await prisma.course.findMany()).map((c) => [c.code, c.id]))

  await prisma.studyPlanCourse.createMany({
    data: D.planData.flatMap((p) =>
      p.courses.map((c) => ({
        majorId: majorId[p.majorCode], courseId: courseId[c.code], type: c.type, minCompletedHours: c.minHours,
      })),
    ),
  })
  await prisma.prerequisite.createMany({
    data: D.planData.flatMap((p) =>
      p.courses.flatMap((c) =>
        c.prereqs.map((pr) => ({
          majorId: majorId[p.majorCode], courseId: courseId[c.code], prerequisiteId: courseId[pr],
          canBeConcurrent: c.concurrent.includes(pr),
        })),
      ),
    ),
  })
  console.log(`📚 ${D.majors.length} تخصصات، ${D.courses.length} مادة`)

  // --- الفصول والقاعات ---
  await prisma.semester.createMany({
    // الفصول الماضية + الحالي + المستقبلية (بترتيب السلسلة، فالـ id زمني)
    data: [...D.semesters, ...D.futureSemesters].map(({ academicYear, term, isCurrent }) => ({
      academicYear, term, isCurrent,
      // الفصول الماضية بس إلها تاريخ إنهاء (الحالي والمستقبلية فاضيين)
      closedAt: D.semesters.some((s) => s.academicYear === academicYear && s.term === term) && !isCurrent
        ? closedAtOf(academicYear, term)
        : null,
    })),
  })
  const sems = await prisma.semester.findMany({ orderBy: { id: 'asc' } }) // نفس ترتيب الإدخال
  const curIdx = D.semesters.length - 1 // فهرس الفصل الحالي (الفصول المستقبلية بعده)
  await prisma.room.createMany({ data: D.rooms })
  const roomId = Object.fromEntries((await prisma.room.findMany()).map((r) => [r.name, r.id]))

  // --- المستخدمون ---
  const uid = {}
  const mkUser = async (universityId, role) => {
    const u = await prisma.user.create({ data: { universityId, passwordHash, role } })
    uid[universityId] = u.id
    return u.id
  }
  await prisma.admin.create({ data: { userId: await mkUser(D.admin.universityId, 'ADMIN'), name: D.admin.name } })
  for (const i of D.instructors)
    await prisma.instructor.create({
      data: { userId: await mkUser(i.universityId, 'INSTRUCTOR'), name: i.name, majorId: majorId[i.majorCode], academicRank: i.academicRank },
    })
  for (const s of D.students)
    await prisma.student.create({
      data: {
        userId: await mkUser(s.universityId, 'STUDENT'), name: s.name, majorId: majorId[s.majorCode],
        entryYear: s.entryYear, gpa: s.gpa, completedHours: s.completedHours, batchRank: s.batchRank,
      },
    })
  console.log(`👤 ${D.students.length} طالب، ${D.instructors.length} مدرس، 1 أدمن`)

  const cur = sems[curIdx]
  const nextSem = sems[curIdx + 1] // الفصل التالي (2026/2027 الثاني)
  // إعدادات المدرسين (متاح + بيقبل إضافي) للفصل الحالي والجاي، من teachers.json
  await prisma.instructorSemesterSetting.createMany({
    data: [cur, nextSem].flatMap((sem) =>
      D.instructors.map((i) => ({
        instructorId: uid[i.universityId], semesterId: sem.id, isAvailable: i.isAvailable, acceptsExtraLoad: i.acceptsExtraLoad,
      })),
    ),
  })
  // «المواد اللي بقدر أدرّسها»: الفصل الجاي = قائمة الدكتور (هي اللي بتنبعت للـ AI)
  // الفصل الحالي = نفس القائمة + أي مادة بيدرّسها فعلاً بجريدة الفصل الحالي (متطلبات الجامعة)
  const prefs = new Map()
  const addPref = (instructorUid, sem, code) =>
    prefs.set(`${instructorUid}|${sem.id}|${code}`, { instructorId: uid[instructorUid], semesterId: sem.id, courseId: courseId[code] })
  for (const i of D.instructors) for (const code of i.canTeach) { addPref(i.universityId, cur, code); addPref(i.universityId, nextSem, code) }
  for (const s of D.sections) addPref(s.instructorUid, cur, s.courseCode)
  await prisma.instructorCoursePreference.createMany({ data: [...prefs.values()] })

  // --- جريدة الفصل الحالي (DRAFT: جريدة الفصل التالي هي المنشورة، وبأي لحظة جريدة وحدة بس منشورة) ---
  const sectionId = {}
  for (const s of D.sections) {
    const created = await prisma.section.create({
      data: {
        semesterId: cur.id, courseId: courseId[s.courseCode], number: s.number, instructorId: uid[s.instructorUid],
        roomId: roomId[s.roomName], days: s.days, startTime: time(s.start), endTime: time(s.end), status: 'DRAFT',
      },
    })
    sectionId[`${s.courseCode}|${s.number}|${s.studentUids.join(',')}`] = created.id
    s.id = created.id
  }
  const sectionOf = new Map() // `${studentUid}|${courseCode}` -> sectionId
  for (const s of D.sections) for (const u of s.studentUids) sectionOf.set(`${u}|${s.courseCode}`, s.id)

  // --- جريدة الفصل التالي (منشورة) لتجريب اقتراح الجدول ---
  await prisma.section.createMany({
    data: D.nextSections.map((s) => ({
      semesterId: nextSem.id, courseId: courseId[s.courseCode], number: s.number, instructorId: uid[s.instructorUid],
      roomId: roomId[s.roomName], days: s.days, startTime: time(s.start), endTime: time(s.end), status: 'PUBLISHED',
    })),
  })
  console.log(`📅 ${sems.length} فصل، وجريدة ${nextSem.academicYear} ${nextSem.term}: ${D.nextSections.length} شعبة منشورة`)

  // --- تفضيلات الأدمن لتوليد الجريدة بالـ AI ---
  await prisma.courseOffering.createMany({
    data: D.nextOfferings.map((o) => ({ semesterId: nextSem.id, courseId: courseId[o.courseCode], offered: o.offered })),
  })
  await prisma.collegeRules.create({ data: { id: 1, ...D.collegeRules } })
  await prisma.optimizerLimit.create({ data: D.collegeLimits })
  console.log(`🤖 طرح الفصل الجاي: ${D.nextOfferings.filter((o) => o.offered).length} من ${D.nextOfferings.length} مادة كلية، وقواعد التوليد والموارد`)

  // --- الساعات المكتبية (الفصل الحالي + التالي) ---
  await prisma.instructorOfficeHour.createMany({
    data: D.officeHours.map((o) => ({
      instructorId: uid[o.instructorUid], semesterId: o.semIdx === 'current' ? cur.id : nextSem.id,
      dayOfWeek: o.day, startTime: time(o.start), endTime: time(o.end),
    })),
  })
  console.log(`🕐 ${D.officeHours.length} فترة ساعات مكتبية`)

  // --- التسجيلات ---
  await prisma.enrollment.createMany({
    data: D.enrollments.map((e) => ({
      studentId: uid[e.studentUid], courseId: courseId[e.courseCode], semesterId: sems[e.semIdx].id,
      sectionId: e.semIdx === curIdx ? sectionOf.get(`${e.studentUid}|${e.courseCode}`) ?? null : null,
      status: e.status, grade: e.grade,
    })),
  })

  // --- الامتحانات ---
  for (const e of D.exams) {
    const sec = D.sections.find((s) => s.courseCode === e.courseCode && s.number === e.number)
    const exam = await prisma.exam.create({
      data: { semesterId: cur.id, sectionId: sec.id, type: e.type, date: e.date, startTime: time(e.start), endTime: time(e.end), status: 'PUBLISHED' },
    })
    await prisma.examRoom.create({ data: { examId: exam.id, roomId: roomId[e.roomName] } })
  }

  // --- لوحة الشرف والإعلانات ---
  await prisma.honorBoardEntry.createMany({
    data: D.honor.map((h) => ({ semesterId: sems[h.semIdx].id, studentId: uid[h.uid], semesterGpa: h.gpa, semesterHours: h.hours, isPublished: h.isPublished })),
  })
  await prisma.announcement.createMany({ data: D.announcements.map((a) => ({ ...a, createdById: uid[D.admin.universityId] })) })

  console.log('✅ انتهى الـ seed')
  console.log(`   الأدمن: admin / ${D.DEFAULT_PASSWORD}`)
  console.log(`   مثال طالب: ${D.students[0].universityId} / ${D.DEFAULT_PASSWORD}`)
  console.log(`   مثال مدرس: ${D.instructors[0].universityId} / ${D.DEFAULT_PASSWORD}`)
}

main()
  .catch((e) => { console.error(e); process.exit(1) })
  .finally(() => prisma.$disconnect())