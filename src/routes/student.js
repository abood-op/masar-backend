import { Router } from "express";
import { authenticate } from '../middlewares/authenticate.js';
import { authorize } from '../middlewares/authorize.js';
import { getSection } from '../controllers/section.js';
import { getHomePage } from '../controllers/homePage.js';
import { getAnnouncements } from '../controllers/announcements.js';
import { getStudyPlanProgress } from '../controllers/studyPlan.js';
import { getHonorBoard } from '../controllers/honorBoard.js';
import {
    confirmSchedule,
    getStudentSchedule,
    getScheduleOptions,
    addDraftItem,
    replaceDraftItem,
    removeDraftItem,
} from '../controllers/studentSchedule.js';
const router = Router();

router.use(authenticate, authorize('STUDENT'));

router.get('/gazette', getSection);
router.get('/homepage', getHomePage);
router.get('/announcements', getAnnouncements);
router.get('/study-plan', getStudyPlanProgress);
router.get('/honor-board', getHonorBoard);

router.get('/schedule', getStudentSchedule);
router.get('/schedule/options', getScheduleOptions);
router.post('/schedule/draft/items', addDraftItem);
router.patch('/schedule/draft/items/:sectionId', replaceDraftItem);
router.delete('/schedule/draft/items/:sectionId', removeDraftItem);
router.post('/schedule/confirm', confirmSchedule);

export default router