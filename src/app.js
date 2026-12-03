import crypto from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import mongoSanitize from 'express-mongo-sanitize';
import mongoose from 'mongoose';
import { origins, isDev } from './config.js';
import routes from './routes/index.js';
import { errorHandler, notFoundHandler } from './middleware/error.js';
import { logger } from './logger.js';

export const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1); // Render sits behind one proxy
app.use((req, res, next) => { req.id = crypto.randomUUID(); res.setHeader('X-Request-Id', req.id); next(); });
app.use(helmet());
app.use(cors({
  origin: (o, cb) => cb(null, !o || origins.includes(o) || (isDev && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(o))),
  methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Authorization'], maxAge: 600,
}));
app.use(rateLimit({ windowMs: 15 * 60 * 1000, limit: 1000, standardHeaders: true, legacyHeaders: false, skip: (r) => r.path.startsWith('/health') }));
app.use(express.json({ limit: '50kb' }));
app.use(mongoSanitize());
app.use((req, res, next) => { const t = Date.now(); res.on('finish', () => logger.info({ requestId: req.id, method: req.method, url: req.path, status: res.statusCode, ms: Date.now() - t })); next(); });

app.get('/health/live', (_q, res) => res.json({ status: 'ok' }));
app.get('/health/ready', (_q, res) => (mongoose.connection.readyState === 1 ? res.json({ status: 'ready' }) : res.status(503).json({ status: 'db_unavailable' })));
app.use('/api/v1', routes);
app.use(notFoundHandler);
app.use(errorHandler);
