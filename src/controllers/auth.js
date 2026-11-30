import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { prisma } from '../lib/prisma.js'
import { AppError } from '../utils/AppError.js'

const COOKIE_OPTIONS = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: 60 * 60 * 1000,
}

export const login = async (req, res, next) => {
    try {
        const { universityId, password } = req.body

        if (!universityId || !password) {
            throw new AppError('الرقم الجامعي وكلمة المرور مطلوبان', 400)
        }

        const user = await prisma.user.findUnique({
            where: { universityId: String(universityId) },
            include: { student: true, instructor: true, admin: true },
        })

        const passwordOk = user ? await bcrypt.compare(password, user.passwordHash) : false

        if (!user || !passwordOk) {
            throw new AppError('الرقم الجامعي أو كلمة المرور غير صحيحة', 401)
        }

        if (!user.isActive) {
            throw new AppError('الحساب معطّل', 403)
        }

        const token = jwt.sign(
            { userId: user.id, role: user.role },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRES_IN }
        )

        res.cookie('token', token, COOKIE_OPTIONS)

        const profile = user.student ?? user.instructor ?? user.admin
        res.json({
            user: {
                id: user.id,
                universityId: user.universityId,
                role: user.role,
                name: profile.name,
            },
        })
    } catch (err) {
        next(err)
    }
}

export const logout = (req, res) => {
    res.clearCookie('token', { ...COOKIE_OPTIONS, maxAge: undefined })
    res.json({ message: 'تم تسجيل الخروج' })
}


export const me = async (req, res, next) => {
    try {
        const user = await prisma.user.findUnique({
            where: { id: req.user.userId },
            include: { student: true, instructor: true, admin: true },
        })

        if (!user || !user.isActive) {
            throw new AppError('المستخدم غير موجود أو معطّل', 401)
        }

        const profile = user.student ?? user.instructor ?? user.admin
        res.json({
            user: {
                id: user.id,
                universityId: user.universityId,
                role: user.role,
                name: profile.name,
            },
        })
    } catch (err) {
        next(err)
    }
}