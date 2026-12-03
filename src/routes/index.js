import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { validate, objectId, paging } from '../middleware/validate.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { CATEGORIES } from '../models/Note.js';
import { audit } from '../logger.js';
import * as auth from '../services/auth.service.js';
import * as notes from '../services/notes.service.js';
import * as users from '../services/users.service.js';
import * as posts from '../services/posts.service.js';
import * as interestsService from '../services/interests.service.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);
const COMMON = new Set(['password123', '1234567890', 'qwertyuiop', 'password1234', 'iloveyou123', 'admin12345', '0123456789']);
const password = z.string().min(10, 'At least 10 characters').max(128).refine((p) => !COMMON.has(p.toLowerCase()), 'Password is too common');
const name = z.string().trim().min(2).max(60);
const email = z.string().trim().toLowerCase().email().max(254);
const interests = z.array(z.string().trim().toLowerCase().min(1).max(30)).max(20);
const id = z.object({ id: objectId }).strict();
const tag = z.string().trim().toLowerCase().min(1).max(30);
const interestName = z.string().trim().toLowerCase().min(1).max(30);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.email || '').toLowerCase().slice(0, 100)}`,
  handler: (_q, res) => res.status(429).json({ error: { code: 'RATE_LIMITED', message: 'Too many attempts, try again later' } }),
});
const adminLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: true, legacyHeaders: false });

const r = Router();

// ---- auth & profile
r.post('/auth/register', authLimiter, validate({ body: z.object({ name, email, password, interests: interests.optional() }).strict() }),
  wrap(async (req, res) => res.status(201).json({ data: await auth.register(req.valid.body) })));
r.post('/auth/login', authLimiter, validate({ body: z.object({ email, password: z.string().min(1).max(128) }).strict() }),
  wrap(async (req, res) => res.json({ data: await auth.login(req.valid.body) })));
r.get('/me', requireAuth, wrap(async (req, res) => res.json({ data: await users.get(req.user.id) })));
r.patch('/me', requireAuth, validate({ body: z.object({ name: name.optional(), interests: interests.optional() }).strict() }),
  wrap(async (req, res) => {
    res.json({ data: await users.updateOwnProfile(req.user.id, req.valid.body) });
  }));

// ---- interest groups
r.get('/interests', requireAuth, validate({ query: paging.strict() }),
  wrap(async (req, res) => res.json(await interestsService.list(req.valid.query))));
r.get('/users/by-interests', requireAuth, validate({ query: paging.extend({ interest: tag.optional() }).strict() }),
  wrap(async (req, res) => res.json(await users.groupByInterests(req.valid.query))));
r.get('/interests/:interest/posts', requireAuth, validate({
  params: z.object({ interest: interestName }).strict(), query: paging.strict(),
}), wrap(async (req, res) => res.json(await posts.listGroup(req.user, req.valid.params.interest, req.valid.query))));

// ---- notes (own)
const noteBody = z.object({
  title: z.string().trim().min(1).max(150), content: z.string().min(1).max(10000),
  category: z.enum(CATEGORIES), tags: z.array(tag).max(10).transform((a) => [...new Set(a)]),
  pinned: z.boolean(), favorite: z.boolean(),
}).strict();
const flag = z.enum(['true']).optional();
const noteFilters = { category: z.enum(CATEGORIES).optional(), pinned: flag, favorite: flag, tag: tag.optional(), q: z.string().trim().min(1).max(100).optional() };

r.get('/notes', requireAuth, validate({ query: paging.extend(noteFilters).strict() }),
  wrap(async (req, res) => res.json(await notes.listOwn(req.user.id, req.valid.query))));
r.post('/notes', requireAuth, validate({ body: noteBody.partial().required({ title: true, content: true }) }),
  wrap(async (req, res) => res.status(201).json({ data: await notes.create(req.user.id, req.valid.body) })));
r.get('/notes/:id', requireAuth, validate({ params: id }), wrap(async (req, res) => res.json({ data: await notes.getOwn(req.user.id, req.valid.params.id) })));
r.patch('/notes/:id', requireAuth, validate({ params: id, body: noteBody.partial() }),
  wrap(async (req, res) => res.json({ data: await notes.updateOwn(req.user.id, req.valid.params.id, req.valid.body) })));
r.delete('/notes/:id', requireAuth, validate({ params: id }), wrap(async (req, res) => { await notes.removeOwn(req.user.id, req.valid.params.id); res.status(204).end(); }));

// ---- posts
r.get('/posts/feed', requireAuth, validate({ query: paging.strict() }),
  wrap(async (req, res) => res.json(await posts.listFeed(req.user, req.valid.query))));
r.post('/posts', requireAuth, validate({ body: z.object({
  title: z.string().trim().min(1).max(150), body: z.string().trim().min(1).max(5000), interest: interestName,
}).strict() }),
  wrap(async (req, res) => res.status(201).json({ data: await posts.create(req.user, req.valid.body) })));
r.delete('/posts/:id', requireAuth, validate({ params: id }), wrap(async (req, res) => { await posts.remove(req.user, req.valid.params.id); res.status(204).end(); }));
r.get('/users/:id/posts', requireAuth, validate({ params: id, query: paging.strict() }),
  wrap(async (req, res) => res.json(await posts.postsOfUser(req.valid.params.id, req.user, req.valid.query))));

// ---- admin
const admin = Router();
admin.use(requireAuth, requireRole('admin'), adminLimiter);
admin.get('/notes', validate({ query: paging.extend({ ...noteFilters, ownerId: objectId.optional() }).strict() }),
  wrap(async (req, res) => res.json(await notes.listAll(req.valid.query))));
admin.post('/interests', validate({ body: z.object({ name: interestName }).strict() }),
  wrap(async (req, res) => {
    const interest = await interestsService.create(req.valid.body.name);
    audit(req.user.id, 'interest.create', interest.name);
    res.status(201).json({ data: interest });
  }));
admin.get('/users', validate({ query: paging.strict() }), wrap(async (req, res) => res.json(await users.list(req.valid.query))));
admin.post('/users', validate({ body: z.object({ name, email, password, role: z.enum(['user', 'admin']).default('user'), interests: interests.default([]) }).strict() }),
  wrap(async (req, res) => {
    const u = await users.create(req.valid.body); audit(req.user.id, 'user.create', u.id); res.status(201).json({ data: u });
  }));
admin.get('/users/:id', validate({ params: id }), wrap(async (req, res) => res.json({ data: await users.get(req.valid.params.id) })));
admin.patch('/users/:id', validate({ params: id, body: z.object({ name: name.optional(), role: z.enum(['user', 'admin']).optional(), interests: interests.optional(), password: password.optional() }).strict() }),
  wrap(async (req, res) => {
    const u = await users.update(req.valid.params.id, req.valid.body); audit(req.user.id, 'user.update', u.id); res.json({ data: u });
  }));
admin.delete('/users/:id', validate({ params: id }), wrap(async (req, res) => {
  await users.remove(req.valid.params.id); audit(req.user.id, 'user.delete', req.valid.params.id); res.status(204).end();
}));
r.use('/admin', admin);

export default r;
