import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { User } from '../models/User.js';
import { AppError } from '../errors.js';

export async function requireAuth(req, _res, next) {
  try {
    const h = req.headers.authorization || '';
    if (!h.startsWith('Bearer ')) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');
    let p;
    try {
      p = jwt.verify(h.slice(7), config.JWT_ACCESS_SECRET, { algorithms: ['HS256'], issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE });
    } catch { throw new AppError(401, 'UNAUTHENTICATED', 'Invalid or expired token'); }
    const u = await User.findById(p.sub).hint({ _id: 1 }).select('name email role interests').lean();
    if (!u) throw new AppError(401, 'UNAUTHENTICATED', 'Invalid or expired token');
    req.user = { id: String(u._id), role: u.role, name: u.name, email: u.email, interests: u.interests };
    next();
  } catch (e) { next(e); }
}
export const requireRole = (role) => (req, _res, next) =>
  req.user?.role === role ? next() : next(new AppError(403, 'FORBIDDEN', 'You are not allowed to do that'));
