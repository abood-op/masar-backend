import { Router } from "express";
import { authenticate } from '../middlewares/authenticate.js'
import { authorize } from '../middlewares/authorize.js'
import { getSection, publishGazette, draftGazette } from '../controllers/section.js';
import {
    getSectionFormData,
    getSectionTimes,
    createSection,
    getGazetteSection,
    getGazetteSectionTimes,
    updateGazetteSection,
    deleteGazetteSection,
} from '../controllers/gazetteSection.js';
import { getAnnouncements, createAnnouncements, deleteAnnouncements, editAnnouncements } from '../controllers/announcements.js';
import { closeCurrentSemester } from '../controllers/semesterClose.js';
import { getControlCenter, updateInstructorStatus } from '../controllers/adminControlCenter.js';
import {
    getAdminHonorBoard,
    generateHonorBoard,
    publishHonorBoard,
    unpublishHonorBoard,
} from '../controllers/honorBoard.js';
import {
    getExams,
    publishExams,
    unpublishExams
} from '../controllers/examSchedule.js';
import {
    getCourseOfferings,
    updateCourseOffering,
    getCollegeRules,
    updateCollegeRules,
    getCollegeLimits,
    updateCollegeLimits,
    getLatestGeneration,
} from '../controllers/aiGazette.js';


const router = Router();

router.use(authenticate, authorize('ADMIN'));


router.get('/gazette', getSection);
router.patch('/gazette/publish', publishGazette);
router.patch('/gazette/unpublish', draftGazette);

// إضافة شعبة (form-data و times لازم يكونوا قبل :sectionId)
router.get('/gazette/sections/form-data', getSectionFormData);
router.get('/gazette/sections/times', getSectionTimes);
router.post('/gazette/sections', createSection);

// تعديل شعبة
router.get('/gazette/sections/:sectionId', getGazetteSection);
router.get('/gazette/sections/:sectionId/times', getGazetteSectionTimes);
router.patch('/gazette/sections/:sectionId', updateGazetteSection);
router.delete('/gazette/sections/:sectionId', deleteGazetteSection);

router.get('/announcements', getAnnouncements);
router.post('/announcements', createAnnouncements);
router.patch('/announcements/:id', editAnnouncements);
router.delete('/announcements/:id', deleteAnnouncements);

// مركز التحكم: كل الصفحة، تفعيل وتعطيل الدكاترة، وإنهاء الفصل
router.get('/control-center', getControlCenter);
router.patch('/instructors/:id/status', updateInstructorStatus);
router.post('/semester/close', closeCurrentSemester);

router.get('/honor-board', getAdminHonorBoard);
router.post('/honor-board/generate', generateHonorBoard);
router.patch('/honor-board/publish', publishHonorBoard);
router.patch('/honor-board/unpublish', unpublishHonorBoard);
router.get('/exams', getExams);
router.patch('/exams/publish', publishExams);
router.patch('/exams/unpublish', unpublishExams);

// توليد الجريدة بالـ AI: تفضيلات الأدمن قبل التوليد + حالة آخر تشغيل
router.get('/course-offerings', getCourseOfferings);
router.patch('/course-offerings/:courseId', updateCourseOffering);
router.get('/college-rules', getCollegeRules);
router.patch('/college-rules', updateCollegeRules);
router.get('/ai-limits/college', getCollegeLimits);
router.patch('/ai-limits/college', updateCollegeLimits);
router.get('/gazette/generate/latest', getLatestGeneration);

export default router