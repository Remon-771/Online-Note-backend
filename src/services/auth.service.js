import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { config } from '../config.js';
import { User } from '../models/User.js';
import { validateMemberships } from './interests.service.js';
import { AppError } from '../errors.js';
import { hashPassword, verifyPassword } from './hash.js';
export { hashPassword };

let dummy; // used to equalise timing when the email does not exist
const getDummy = async () => (dummy ??= await hashPassword('dummy-password-for-timing'));

export const signToken = (userId) =>
  jwt.sign({}, config.JWT_ACCESS_SECRET, {
    algorithm: 'HS256', subject: String(userId), expiresIn: config.JWT_ACCESS_TTL,
    issuer: config.JWT_ISSUER, audience: config.JWT_AUDIENCE, jwtid: crypto.randomUUID(),
  });

export const publicUser = (u) => ({ id: String(u._id), name: u.name, email: u.email, role: u.role, interests: u.interests, createdAt: u.createdAt });

export async function register({ name, email, password, interests }) {
  const memberships = await validateMemberships(interests || []);
  const u = await User.create({ name, email, interests: memberships, role: 'user', passwordHash: await hashPassword(password) });
  return { token: signToken(u._id), user: publicUser(u) };
}

export async function login({ email, password }) {
  const u = await User.findOne({ email }).select('+passwordHash'); // index 1
  const ok = await verifyPassword(u?.passwordHash ?? (await getDummy()), password);
  if (!u || !ok) throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  return { token: signToken(u._id), user: publicUser(u) };
}
