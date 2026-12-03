import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Interest } from '../models/Interest.js';
import { Post } from '../models/Post.js';
import { AppError, notFound } from '../errors.js';
import { meta } from '../middleware/validate.js';

const SORT = { createdAt: -1, _id: -1 };
const GROUP_INDEX = { interest: 1, createdAt: -1, _id: -1 };

export async function create(user, { interest, ...body }) {
  if (!(user.interests || []).includes(interest)) {
    throw new AppError(403, 'NOT_A_GROUP_MEMBER', 'Join this interest group before posting');
  }
  if (!(await Interest.exists({ name: interest }))) throw notFound('Interest');
  return Post.create({ ...body, interest, author: user.id });
}

export async function remove(user, id) {
  const cond = user.role === 'admin' ? { _id: id } : { _id: id, author: user.id };
  const r = await Post.deleteOne(cond);
  if (!r.deletedCount) throw notFound('Post');
}

// Aggregation 2: all posts of one user — ONE User.aggregate() with $lookup (index 6 on posts.author).
export async function postsOfUser(userId, viewer, { page, limit }) {
  const memberInterests = viewer.role === 'admin' ? null : viewer.interests || [];
  const membershipFilter = [
    { $match: { interest: { $type: 'string' } } },
    ...(memberInterests === null ? [] : [{ $match: { interest: { $in: memberInterests } } }]),
  ];
  const [r] = await User.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(userId) } },
    { $project: { name: 1 } },
    { $lookup: {
        from: 'posts', localField: '_id', foreignField: 'author', as: 'posts',
        pipeline: [...membershipFilter, { $sort: SORT }, { $skip: (page - 1) * limit }, { $limit: limit },
          { $project: { title: 1, body: 1, interest: 1, createdAt: 1 } }],
    } },
    { $lookup: {
        from: 'posts', localField: '_id', foreignField: 'author', as: 'stats',
        pipeline: [...membershipFilter, { $count: 'n' }],
    } },
  ], { hint: { _id: 1 } });
  if (!r) throw notFound('User');
  return { data: { user: { id: r._id, name: r.name }, posts: r.posts }, meta: meta(page, limit, r.stats[0]?.n ?? 0) };
}

export async function listGroup(user, interest, { page, limit }) {
  if (!(await Interest.exists({ name: interest }))) throw notFound('Interest');
  if (user.role !== 'admin' && !(user.interests || []).includes(interest)) {
    throw new AppError(403, 'NOT_A_GROUP_MEMBER', 'Join this interest group to view its posts');
  }
  const filter = { interest };
  const [data, total] = await Promise.all([
    Post.find(filter).hint(GROUP_INDEX).sort(SORT).skip((page - 1) * limit).limit(limit).lean(),
    Post.countDocuments(filter).hint(GROUP_INDEX),
  ]);
  return { data, meta: meta(page, limit, total) };
}

export async function listFeed(user, { page, limit }) {
  const memberships = user.interests || [];
  if (!memberships.length) return { data: [], meta: meta(page, limit, 0) };

  const filter = { interest: { $in: memberships } };
  const [data, total] = await Promise.all([
    Post.find(filter).hint(GROUP_INDEX).sort(SORT).skip((page - 1) * limit).limit(limit)
      .populate('author', 'name').lean(),
    Post.countDocuments(filter).hint(GROUP_INDEX),
  ]);
  return { data, meta: meta(page, limit, total) };
}
