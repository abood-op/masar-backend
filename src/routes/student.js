import { Router } from "express";
import { authenticate } from '../middlewares/authenticate.js';
import { authorize } from '../middlewares/authorize.js';
import { getSection } from '../controllers/section.js';
const router = Router();

router.use(authenticate, authorize('STUDENT'));

router.get('/gazette', getSection);


export default router