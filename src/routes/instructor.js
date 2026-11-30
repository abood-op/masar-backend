import Router from "express";
import { authenticate } from '../middlewares/authenticate.js'
import { authorize } from '../middlewares/authorize.js'
const router = Router();
router.use(authenticate, authorize('INSTRUCTOR'));
router.get('/ping', (req, res) => {
    res.json({ message: 'أهلاً دكتور', user: req.user });
});
router.get('',);


export default router