import { describe, it, expect } from 'vitest';
import { User } from '../src/models/User.js';
import { Note } from '../src/models/Note.js';
import { Post } from '../src/models/Post.js';
import { Interest } from '../src/models/Interest.js';

const keys = (M) => M.schema.indexes().map(([k]) => JSON.stringify(k)).sort();
describe('declared indexes (exactly those in DATABASE_DESIGN_AND_INDEXES.md)', () => {
  it('users', () => expect(keys(User)).toEqual([{ createdAt: -1, _id: -1 }, { email: 1 }, { interests: 1 }].map((k) => JSON.stringify(k)).sort()));
  it('notes', () => expect(keys(Note)).toEqual([{ owner: 1, createdAt: -1, _id: -1 }, { createdAt: -1, _id: -1 }].map((k) => JSON.stringify(k)).sort()));
  it('posts', () => expect(keys(Post)).toEqual([
    { author: 1, createdAt: -1, _id: -1 },
    { interest: 1, createdAt: -1, _id: -1 },
  ].map((k) => JSON.stringify(k)).sort()));
  it('interests', () => expect(keys(Interest)).toEqual([JSON.stringify({ name: 1 })]));
});
