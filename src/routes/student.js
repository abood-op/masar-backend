import { Router } from "express";
import { authenticate } from '../middlewares/authenticate.js';
import { authorize } from '../middlewares/authorize.js';
import { getSection } from '../controllers/section.js';
import { getHomePage } from '../controllers/homePage.js';
import { getAnnouncements } from '../controllers/announcements.js';
const router = Router();

router.use(authenticate, authorize('STUDENT'));

router.get('/gazette', getSection);
router.get('/homepage', getHomePage);
router.get('/announcements', getAnnouncements);



export default router