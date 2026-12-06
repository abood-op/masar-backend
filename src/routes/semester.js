import { Router } from 'express';
import { authenticate } from '../middlewares/authenticate.js';
import { getCurrentSemester } from '../controllers/semester.js';

const router = Router();

router.use(authenticate);

router.get('/current', getCurrentSemester);

export default router;