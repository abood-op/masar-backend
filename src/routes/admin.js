import { Router } from "express";
import { authenticate } from '../middlewares/authenticate.js'
import { authorize } from '../middlewares/authorize.js'
import { getSection, publishGazette, draftGazette } from '../controllers/section.js';
import { getAnnouncements, createAnnouncements, deleteAnnouncements, editAnnouncements } from '../controllers/announcements.js';
import { closeCurrentSemester } from '../controllers/semesterClose.js';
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

const router = Router();

router.use(authenticate, authorize('ADMIN'));


router.get('/gazette', getSection);
router.patch('/gazette/publish', publishGazette);
router.patch('/gazette/unpublish', draftGazette);
router.get('/announcements', getAnnouncements);
router.post('/announcements', createAnnouncements);
router.patch('/announcements/:id', editAnnouncements);
router.delete('/announcements/:id', deleteAnnouncements);
router.post('/semester/close', closeCurrentSemester);
router.get('/honor-board', getAdminHonorBoard);
router.post('/honor-board/generate', generateHonorBoard);
router.patch('/honor-board/publish', publishHonorBoard);
router.patch('/honor-board/unpublish', unpublishHonorBoard);
router.get('/exams', getExams);
router.patch('/exams/publish', publishExams);
router.patch('/exams/unpublish', unpublishExams);
export default router