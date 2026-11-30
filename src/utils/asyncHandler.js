// بيلف الدالة async وبيمرر أي خطأ لـ next تلقائياً (بدل try/catch بكل controller)
export const asyncHandler = (fn) => (req, res, next) =>
    Promise.resolve(fn(req, res, next)).catch(next)