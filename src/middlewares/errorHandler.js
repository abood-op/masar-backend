export function notFound(req, res, next) {
    res.status(404).json({ message: 'المسار غير موجود' })
}

export function errorHandler(err, req, res, next) {
    console.error(err)
    const status = err.statusCode || 500
    res.status(status).json({
        message: status === 500 ? 'حدث خطأ في الخادم' : err.message,
        data: err.data,
    })
}