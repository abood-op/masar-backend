import { Router } from "express";
import { authenticate } from '../middlewares/authenticate.js'
import { authorize } from '../middlewares/authorize.js'
import { getSection, publishGazette, draftGazette } from '../controllers/section.js';
const router = Router();
router.use(authenticate, authorize('ADMIN'));


router.get('/gazette', getSection);
router.patch('/gazette/publish', publishGazette);
router.patch('/gazette/unpublish', draftGazette);


export default router