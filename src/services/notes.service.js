import { Note } from '../models/Note.js';
import { meta } from '../middleware/validate.js';
import { notFound } from '../errors.js';

const SORT = { createdAt: -1, _id: -1 };
const OWNER_INDEX = { owner: 1, createdAt: -1, _id: -1 };
const ALL_NOTES_INDEX = { createdAt: -1, _id: -1 };
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function buildFilter(base, f) {
  const q = { ...base };
  if (f.category) q.category = f.category; else if (!f.includeArchive) q.category = { $ne: 'archive' };
  if (f.pinned) q.pinned = true;
  if (f.favorite) q.favorite = true;
  if (f.tag) q.tags = f.tag;
  if (f.q) { const re = new RegExp(esc(f.q), 'i'); q.$or = [{ title: re }, { content: re }, { tags: re }]; }
  return q;
}

async function page(filter, { page: p, limit }, populate) {
  const indexHint = filter.owner ? OWNER_INDEX : ALL_NOTES_INDEX;
  let query = Note.find(filter).hint(indexHint).sort(SORT).skip((p - 1) * limit).limit(limit).lean();
  if (populate) query = query.populate('owner', 'name email');
  const [data, total] = await Promise.all([query, Note.countDocuments(filter).hint(indexHint)]);
  return { data, meta: meta(p, limit, total) };
}

// Owner is always part of the DB condition -> uses index 4; other fields are residual filters.
export const listOwn = (userId, f) => page(buildFilter({ owner: userId }, f), f);
export const listAll = (f) => page(buildFilter(f.ownerId ? { owner: f.ownerId } : {}, { ...f, includeArchive: true }), f, true);

export const create = (userId, body) => Note.create({ ...body, owner: userId });

export async function getOwn(userId, id) {
  const n = await Note.findOne({ _id: id, owner: userId }).hint({ _id: 1 }).lean();
  if (!n) throw notFound('Note');
  return n;
}
export async function updateOwn(userId, id, body) {
  const n = await Note.findOneAndUpdate({ _id: id, owner: userId }, { $set: body }, { new: true, runValidators: true }).lean();
  if (!n) throw notFound('Note');
  return n;
}
export async function removeOwn(userId, id) {
  const r = await Note.deleteOne({ _id: id, owner: userId });
  if (!r.deletedCount) throw notFound('Note');
}
