import Router from "express";
import { authenticate } from '../middlewares/authenticate.js'
import { authorize } from '../middlewares/authorize.js'
import {
    getInstructorSchedule,
    getSectionStudents,
    getOfficeHours,
    saveOfficeHours,
} from '../controllers/instructorSchedule.js';
import { getInstructorProfile, saveInstructorProfile } from '../controllers/instructorProfile.js';
const router = Router();


router.use(authenticate, authorize('INSTRUCTOR'));
router.get('/schedule', getInstructorSchedule);
router.get('/sections/:sectionId/students', getSectionStudents);
router.get('/office-hours', getOfficeHours);
router.put('/office-hours', saveOfficeHours);
router.get('/profile', getInstructorProfile);
router.put('/profile', saveInstructorProfile);

export default router