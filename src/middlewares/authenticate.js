import jwt from 'jsonwebtoken'
import { prisma } from '../lib/prisma.js'
import { AppError } from '../utils/AppError.js'

export const authenticate = async (req, res, next) => {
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

        // التوكن صالح، بس لازم نتأكد إنه الحساب لسا موجود وفعّال
        // (الأدمن ممكن يعطّل الحساب وصاحبه داخل، فبيطلع من أول طلب بعدها)
        const user = await prisma.user.findUnique({
            where: { id: decoded.userId },
            select: { isActive: true },
        })
        if (!user || !user.isActive) {
            throw new AppError('الحساب معطّل أو غير موجود', 401)
        }

        req.user = { userId: decoded.userId, role: decoded.role }
        next()
    } catch (err) {
        next(err)
    }
}