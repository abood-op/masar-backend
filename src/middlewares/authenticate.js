import jwt from 'jsonwebtoken'
import { AppError } from '../utils/AppError.js'

export const authenticate = (req, res, next) => {
    try {
        const token = req.cookies.token

        if (!token) {
            throw new AppError('غير مسجل دخول', 401)
        }

        let decoded
        try {
            decoded = jwt.verify(token, process.env.JWT_SECRET)
        } catch (err) {
            if (err.name === 'TokenExpiredError') {
                throw new AppError('انتهت الجلسة، سجّل الدخول من جديد', 401)
            }
            throw new AppError('توكن غير صالح', 401)
        }

        req.user = { userId: decoded.userId, role: decoded.role }
        next()
    } catch (err) {
        next(err)
    }
}