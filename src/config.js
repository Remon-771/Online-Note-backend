import 'dotenv/config';
import crypto from 'node:crypto';
import { z } from 'zod';

const dev = (process.env.NODE_ENV || 'development') !== 'production';
const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(4000),
  MONGODB_URI: z.string().trim().default(''),
  JWT_ACCESS_SECRET: z.string().default(''),
  JWT_ACCESS_TTL: z.string().default('30m'),
  JWT_ISSUER: z.string().default('folio-api'),
  JWT_AUDIENCE: z.string().default('folio-web'),
  FRONTEND_ORIGINS: z.string().default('http://localhost:5173'),
  LOG_LEVEL: z.string().default('info'),
  // --- optional helpers (all have safe defaults) ---
  DB_FALLBACK: z.string().default('on'),            // dev only: if Atlas is unreachable, start a local MongoDB
  LOCAL_DB_PATH: z.string().default('.data/mongo'), // where the local MongoDB keeps its files
  ADMIN_NAME: z.string().default('Admin'),
  ADMIN_EMAIL: z.string().default(dev ? 'admin@folio.dev' : ''),
  ADMIN_PASSWORD: z.string().default(dev ? 'Admin@12345678' : ''),
  SEED_DEMO: z.string().default('false'),           // 'true' = add 50 demo users with notes/posts if DB is nearly empty
});
export const config = schema.parse(process.env);

if (config.JWT_ACCESS_SECRET.length < 32) {
  if (!dev) throw new Error('JWT_ACCESS_SECRET must be set (>= 32 chars) in production');
  config.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex'); // dev: sessions reset on restart
  console.warn('[config] JWT_ACCESS_SECRET missing/short -> using a temporary dev secret');
}
if (!dev && !config.MONGODB_URI) throw new Error('MONGODB_URI is required in production');
export const origins = config.FRONTEND_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
export const isDev = dev;
