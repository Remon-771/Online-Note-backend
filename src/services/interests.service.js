import { AppError } from '../errors.js';
import { meta } from '../middleware/validate.js';
import { Interest } from '../models/Interest.js';
import { User } from '../models/User.js';

const SORT = { name: 1, _id: 1 };
const INDEX = { name: 1 };

export async function list({ page, limit }) {
  const [data, total] = await Promise.all([
    Interest.find().hint(INDEX).sort(SORT).skip((page - 1) * limit).limit(limit).lean(),
    Interest.countDocuments({}).hint(INDEX),
  ]);
  return { data, meta: meta(page, limit, total) };
}

export async function create(name) {
  return Interest.create({ name: name.trim().toLowerCase() });
}

export async function validateMemberships(names = []) {
  const normalized = [...new Set(names.map((name) => name.trim().toLowerCase()))];
  if (!normalized.length) return normalized;
  const known = await Interest.find({ name: { $in: normalized } }).select('name').lean();
  const knownNames = new Set(known.map((interest) => interest.name));
  const unknown = normalized.filter((name) => !knownNames.has(name));
  if (unknown.length) {
    throw new AppError(400, 'UNKNOWN_INTEREST', 'Choose only interests created by an admin', [
      { path: 'interests', message: `Unknown interests: ${unknown.join(', ')}` },
    ]);
  }
  return normalized;
}

export async function syncExistingMemberships() {
  const names = await User.distinct('interests');
  const operations = [...new Set(names.map((name) => String(name).trim().toLowerCase()).filter(Boolean))]
    .map((name) => ({
      updateOne: {
        filter: { name },
        update: { $setOnInsert: { name } },
        upsert: true,
      },
    }));
  if (operations.length) await Interest.bulkWrite(operations, { ordered: false });
}
