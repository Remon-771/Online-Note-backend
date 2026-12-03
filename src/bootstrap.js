import { config } from './config.js';
import { User } from './models/User.js';
import { Note, CATEGORIES } from './models/Note.js';
import { Post } from './models/Post.js';
import { Interest } from './models/Interest.js';
import { hashPassword } from './services/auth.service.js';
import { logger } from './logger.js';

// Creates the first admin if none exists (so you can log in right away).
export async function ensureAdmin() {
  if (await User.exists({ role: 'admin' })) return;
  if (!config.ADMIN_EMAIL || !config.ADMIN_PASSWORD) return logger.warn('No admin exists. Set ADMIN_EMAIL and ADMIN_PASSWORD to create one.');
  await User.create({ name: config.ADMIN_NAME, email: config.ADMIN_EMAIL, passwordHash: await hashPassword(config.ADMIN_PASSWORD), role: 'admin', interests: ['chess', 'reading'] });
  logger.warn(`First admin created: ${config.ADMIN_EMAIL}  (change the password after logging in!)`);
}

// Demo data: 50 users (5 notes + 3 posts each). Only runs when the DB has <= 1 user, never wipes anything.
export async function seedDemo() {
  if ((await User.estimatedDocumentCount()) > 1) return;
  const hash = await hashPassword('Passw0rd!Demo');
  const pool = ['chess', 'reading', 'cycling', 'cooking', 'music', 'hiking', 'coding', 'photography', 'gaming', 'travel'];
  await Interest.bulkWrite(pool.map((name) => ({
    updateOne: { filter: { name }, update: { $setOnInsert: { name } }, upsert: true },
  })), { ordered: false });
  const pick = (n) => [...pool].sort(() => Math.random() - 0.5).slice(0, n);
  const us = await User.insertMany(Array.from({ length: 50 }, (_, i) => ({ name: `Demo User ${i + 1}`, email: `user${i + 1}@folio.dev`, passwordHash: hash, interests: pick(1 + (i % 3)) })));
  const notes = [], posts = [];
  for (const u of us) {
    for (let i = 1; i <= 5; i++) notes.push({ owner: u._id, title: `Note ${i} of ${u.name}`, content: 'Sample content for testing pagination and search.', category: CATEGORIES[i % 5], tags: ['demo', pool[i]], pinned: i === 1, favorite: i === 2 });
    for (let i = 1; i <= 3; i++) posts.push({ author: u._id, interest: u.interests[(i - 1) % u.interests.length], title: `Post ${i}`, body: 'Sample group post body.' });
  }
  await Note.insertMany(notes); await Post.insertMany(posts);
  logger.warn('Demo data added: user1@folio.dev … user50@folio.dev, password Passw0rd!Demo');
}
