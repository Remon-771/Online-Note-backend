import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Note } from '../models/Note.js';
import { Post } from '../models/Post.js';
import { AppError, notFound } from '../errors.js';
import { meta } from '../middleware/validate.js';
import { hashPassword, publicUser } from './auth.service.js';
import { validateMemberships } from './interests.service.js';

const SORT = { createdAt: -1, _id: -1 };
const USER_LIST_INDEX = { createdAt: -1, _id: -1 };

export async function list({ page, limit }) {
  const [rows, total] = await Promise.all([
    User.find().hint(USER_LIST_INDEX).sort(SORT).skip((page - 1) * limit).limit(limit).lean(),
    User.estimatedDocumentCount(),
  ]);
  return { data: rows.map(publicUser), meta: meta(page, limit, total) };
}
export async function get(id) {
  const u = await User.findById(id).hint({ _id: 1 }).lean();
  if (!u) throw notFound('User');
  return publicUser(u);
}
export async function create({ password, ...rest }) {
  const interests = await validateMemberships(rest.interests || []);
  const u = await User.create({ ...rest, interests, passwordHash: await hashPassword(password) });
  return publicUser(u);
}

export async function updateOwnProfile(id, updates) {
  const changes = { ...updates };
  if (changes.interests) changes.interests = await validateMemberships(changes.interests);
  const u = await User.findByIdAndUpdate(id, { $set: changes }, { new: true, runValidators: true }).lean();
  if (!u) throw notFound('User');
  return publicUser(u);
}

// Guard: the system must always keep at least one admin. (admins are few; this tiny scan needs no role index)
async function assertNotLastAdmin() {
  if ((await User.countDocuments({ role: 'admin' }).limit(2)) < 2) throw new AppError(409, 'LAST_ADMIN', 'Cannot remove or demote the last admin');
}

export async function update(id, { password, ...rest }) {
  const u = await User.findById(id);
  if (!u) throw notFound('User');
  if (u.role === 'admin' && rest.role === 'user') await assertNotLastAdmin();
  if (rest.interests) rest.interests = await validateMemberships(rest.interests);
  Object.assign(u, rest);
  if (password) u.passwordHash = await hashPassword(password);
  await u.save();
  return publicUser(u);
}

export async function remove(id) {
  const u = await User.findById(id).lean();
  if (!u) throw notFound('User');
  if (u.role === 'admin') await assertNotLastAdmin();
  const run = async (s) => {
    const o = s ? { session: s } : {};
    await Note.deleteMany({ owner: id }, o); await Post.deleteMany({ author: id }, o); await User.deleteOne({ _id: id }, o);
  };
  const session = await mongoose.startSession();
  try { await session.withTransaction(() => run(session)); }
  catch (e) { // standalone local mongod has no transactions; Atlas does
    if (e.code === 20 || /replica set|Transaction numbers/i.test(e.message)) await run(null); else throw e;
  } finally { await session.endSession(); }
}

// Aggregation 1: users grouped by interests — exactly ONE User.aggregate() call.
export async function groupByInterests({ interest, page, limit }) {
  const skip = (page - 1) * limit;
  const [r] = await User.aggregate([
    { $match: interest ? { interests: interest } : {} },
    { $project: { name: 1, interests: 1 } },
    { $unwind: '$interests' },
    ...(interest ? [{ $match: { interests: interest } }] : []),
    { $group: { _id: '$interests', count: { $sum: 1 }, users: { $push: { _id: '$_id', name: '$name' } } } },
    { $project: { count: 1, users: { $slice: ['$users', 50] } } },
    { $sort: { count: -1, _id: 1 } },
    { $facet: { data: [{ $skip: skip }, { $limit: limit }], total: [{ $count: 'n' }] } },
  ], { hint: { interests: 1 } });
  const total = r.total[0]?.n ?? 0;
  return { data: r.data.map((g) => ({ interest: g._id, count: g.count, users: g.users })), meta: meta(page, limit, total) };
}
