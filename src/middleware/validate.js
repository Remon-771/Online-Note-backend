import { z } from 'zod';
import mongoose from 'mongoose';
import { AppError } from '../errors.js';

export const objectId = z.string().refine((v) => v.length === 24 && mongoose.isValidObjectId(v), 'Invalid id');
export const paging = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export const meta = (page, limit, total) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });

// validate({ body, query, params }) -> req.valid.{body,query,params}; schemas should be .strict()
export const validate = (schemas) => (req, _res, next) => {
  req.valid = {};
  for (const key of ['params', 'query', 'body']) {
    if (!schemas[key]) continue;
    const r = schemas[key].safeParse(req[key] ?? {});
    if (!r.success) return next(new AppError(400, 'VALIDATION_ERROR', 'Invalid input', r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message }))));
    req.valid[key] = r.data;
  }
  next();
};
