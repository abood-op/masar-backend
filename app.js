import 'dotenv/config';
//import { prisma } from './src/lib/prisma.js';
import express from 'express';
import cors from 'cors'
import cookieParser from 'cookie-parser'

import studentRoutes from './src/routes/student.js';
import instructorRoutes from './src/routes/instructor.js';
import adminRoutes from './src/routes/admin.js';
import { notFound, errorHandler } from './src/middlewares/errorHandler.js';
import authRoutes from './src/routes/auth.js';
import semesterRoutes from './src/routes/semester.js';

const app = express();

app.use(cors({
    origin: process.env.CLIENT_URL || 'http://localhost:5173',
    credentials: true,
}));
app.use(express.json());
app.use((req, res, next) => {
    if (req.body === undefined) req.body = {};
    next();
});
app.use(cookieParser());

app.use('/semester', semesterRoutes);
app.use('/auth', authRoutes);
app.use('/student', studentRoutes);
app.use('/instructor', instructorRoutes);
app.use('/admin', adminRoutes);

app.use(notFound);
app.use(errorHandler);

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Server on http://localhost:${PORT}`));