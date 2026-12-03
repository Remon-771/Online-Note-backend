import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/app.js';
import { Note } from '../src/models/Note.js';
import { Post } from '../src/models/Post.js';
import { User } from '../src/models/User.js';
import { Interest } from '../src/models/Interest.js';
import { signToken } from '../src/services/auth.service.js';
import { groupByInterests } from '../src/services/users.service.js';
import { postsOfUser } from '../src/services/posts.service.js';

let mongo;
let server;
let baseUrl;
let admin;
let alice;
let bob;
let adminToken;
let aliceToken;
let bobToken;

const request = async (path, { token, method = 'GET', body } = {}) => {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { response, payload: response.status === 204 ? null : await response.json() };
};

const createUser = (fields) => User.create({
  name: 'Test User',
  email: `user-${new mongoose.Types.ObjectId()}@test.local`,
  passwordHash: 'test-only-hash',
  ...fields,
});

const walk = (value, visit) => {
  if (!value || typeof value !== 'object') return;
  visit(value);
  for (const child of Object.values(value)) walk(child, visit);
};

const expectIndexedPlan = (plan) => {
  const stages = [];
  walk(plan, (node) => {
    if (typeof node.stage === 'string') stages.push(node.stage);
  });
  expect(stages).toContain('IXSCAN');
  expect(stages).not.toContain('COLLSCAN');
};

const expectCountIndexPlan = (plan) => {
  const stages = [];
  walk(plan, (node) => {
    if (typeof node.stage === 'string') stages.push(node.stage);
  });
  expect(stages).toContain('COUNT_SCAN');
  expect(stages).not.toContain('COLLSCAN');
};

describe('REST pagination, indexed reads, and aggregation requirements', () => {
  beforeAll(async () => {
    mongo = await MongoMemoryServer.create({ binary: { version: '7.0.24' } });
    await mongoose.connect(mongo.getUri('folio-integration'));
    await Promise.all([User.init(), Note.init(), Post.init(), Interest.init()]);
    server = app.listen(0);
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  }, 240_000);

  afterAll(async () => {
    if (server) await new Promise((resolve) => server.close(resolve));
    await mongoose.disconnect();
    if (mongo) await mongo.stop();
  }, 30_000);

  beforeEach(async () => {
    await Promise.all([User.deleteMany({}), Note.deleteMany({}), Post.deleteMany({}), Interest.deleteMany({})]);
    await Interest.create([{ name: 'chess' }, { name: 'reading' }, { name: 'cycling' }]);
    admin = await createUser({ name: 'Admin', email: 'admin@test.local', role: 'admin', interests: [] });
    alice = await createUser({ name: 'Alice', email: 'alice@test.local', interests: ['chess', 'reading'] });
    bob = await createUser({ name: 'Bob', email: 'bob@test.local', interests: ['chess'] });
    adminToken = signToken(admin._id);
    aliceToken = signToken(alice._id);
    bobToken = signToken(bob._id);
  });

  it('paginates own notes, validates bounds, and keeps deterministic ordering', async () => {
    await Note.create(Array.from({ length: 25 }, (_, i) => ({
      owner: alice._id, title: `Alice note ${i}`, content: 'Private note',
    })));
    await Note.create({ owner: bob._id, title: 'Bob private note', content: 'Not visible to Alice' });

    const noteQueries = vi.spyOn(Note, 'find');
    const countQueries = vi.spyOn(Note, 'countDocuments');
    const first = await request('/api/v1/notes?page=1&limit=10', { token: aliceToken });
    expect(noteQueries.mock.results[0].value.getOptions().hint).toEqual({ owner: 1, createdAt: -1, _id: -1 });
    expect(countQueries.mock.results[0].value.getOptions().hint).toEqual({ owner: 1, createdAt: -1, _id: -1 });
    noteQueries.mockRestore();
    countQueries.mockRestore();
    const second = await request('/api/v1/notes?page=2&limit=10', { token: aliceToken });
    const third = await request('/api/v1/notes?page=3&limit=10', { token: aliceToken });
    expect(first.response.status).toBe(200);
    expect(first.payload.meta).toMatchObject({ page: 1, limit: 10, total: 25, totalPages: 3 });
    expect([first.payload.data.length, second.payload.data.length, third.payload.data.length]).toEqual([10, 10, 5]);

    const actualIds = [...first.payload.data, ...second.payload.data, ...third.payload.data].map((n) => n._id);
    const expected = await Note.find({ owner: alice._id }).sort({ createdAt: -1, _id: -1 }).select('_id').lean();
    expect(actualIds).toEqual(expected.map((n) => String(n._id)));
    expect([...first.payload.data, ...second.payload.data, ...third.payload.data].every((n) => String(n.owner) === String(alice._id))).toBe(true);

    const defaults = await request('/api/v1/notes', { token: aliceToken });
    const tooMany = await request('/api/v1/notes?limit=51', { token: aliceToken });
    const invalidPage = await request('/api/v1/notes?page=0', { token: aliceToken });
    expect(defaults.payload.meta).toMatchObject({ page: 1, limit: 20, total: 25 });
    expect(tooMany.response.status).toBe(400);
    expect(invalidPage.response.status).toBe(400);
  });

  it('paginates admin user/note lists and filters notes by owner', async () => {
    await Note.create([
      { owner: alice._id, title: 'Alice note', content: 'A' },
      { owner: bob._id, title: 'Bob note', content: 'B' },
    ]);

    const userQueries = vi.spyOn(User, 'find');
    const usersPage = await request('/api/v1/admin/users?page=1&limit=1', { token: adminToken });
    expect(userQueries.mock.results[0].value.getOptions().hint).toEqual({ createdAt: -1, _id: -1 });
    const nextUsersPage = await request('/api/v1/admin/users?page=2&limit=1', { token: adminToken });
    userQueries.mockRestore();
    expect(usersPage.payload.meta).toMatchObject({ page: 1, limit: 1, total: 3, totalPages: 3 });
    expect(nextUsersPage.payload.data[0].id).not.toBe(usersPage.payload.data[0].id);
    expect(JSON.stringify(usersPage.payload)).not.toContain('passwordHash');

    const noteQueries = vi.spyOn(Note, 'find');
    const countQueries = vi.spyOn(Note, 'countDocuments');
    const allNotes = await request('/api/v1/admin/notes?limit=1', { token: adminToken });
    expect(noteQueries.mock.results[0].value.getOptions().hint).toEqual({ createdAt: -1, _id: -1 });
    expect(countQueries.mock.results[0].value.getOptions().hint).toEqual({ createdAt: -1, _id: -1 });
    const aliceNotes = await request(`/api/v1/admin/notes?ownerId=${alice._id}&limit=10`, { token: adminToken });
    expect(noteQueries.mock.results[1].value.getOptions().hint).toEqual({ owner: 1, createdAt: -1, _id: -1 });
    expect(countQueries.mock.results[1].value.getOptions().hint).toEqual({ owner: 1, createdAt: -1, _id: -1 });
    noteQueries.mockRestore();
    countQueries.mockRestore();
    expect(allNotes.payload.meta).toMatchObject({ page: 1, limit: 1, total: 2, totalPages: 2 });
    expect(aliceNotes.payload.meta.total).toBe(1);
    expect(String(aliceNotes.payload.data[0].owner._id)).toBe(String(alice._id));
  });

  it('groups interests in exactly one aggregation call and paginates groups', async () => {
    const aggregate = vi.spyOn(User, 'aggregate');
    try {
      const result = await groupByInterests({ page: 1, limit: 1 });
      expect(aggregate).toHaveBeenCalledTimes(1);
      expect(aggregate.mock.calls[0][1]).toMatchObject({ hint: { interests: 1 } });
      expect(result.meta).toMatchObject({ page: 1, limit: 1, total: 2, totalPages: 2 });
      expect(result.data).toEqual([{ interest: 'chess', count: 2, users: expect.any(Array) }]);

      aggregate.mockClear();
      const filtered = await groupByInterests({ interest: 'reading', page: 1, limit: 20 });
      expect(aggregate).toHaveBeenCalledTimes(1);
      expect(filtered.data).toEqual([{ interest: 'reading', count: 1, users: expect.any(Array) }]);
    } finally {
      aggregate.mockRestore();
    }

    const response = await request('/api/v1/users/by-interests?limit=1', { token: aliceToken });
    expect(response.response.status).toBe(200);
    expect(response.payload.meta.total).toBe(2);
    expect(JSON.stringify(response.payload)).not.toContain('email');
  });

  it('lets admins create groups and members manage only approved interests', async () => {
    const anonymousCatalog = await request('/api/v1/interests');
    const userCreate = await request('/api/v1/admin/interests', { token: aliceToken, method: 'POST', body: { name: 'gardening' } });
    const created = await request('/api/v1/admin/interests', { token: adminToken, method: 'POST', body: { name: ' Gardening ' } });
    const duplicate = await request('/api/v1/admin/interests', { token: adminToken, method: 'POST', body: { name: 'gardening' } });
    const join = await request('/api/v1/me', { token: aliceToken, method: 'PATCH', body: { interests: ['chess', 'gardening'] } });
    const invalidMembership = await request('/api/v1/me', { token: aliceToken, method: 'PATCH', body: { interests: ['not-created'] } });
    const catalog = await request('/api/v1/interests?page=1&limit=2', { token: aliceToken });

    expect(anonymousCatalog.response.status).toBe(401);
    expect(userCreate.response.status).toBe(403);
    expect(created.response.status).toBe(201);
    expect(duplicate.response.status).toBe(409);
    expect(duplicate.payload.error.message).toBe('Interest already exists');
    expect(join.payload.data.interests).toEqual(['chess', 'gardening']);
    expect(invalidMembership.response.status).toBe(400);
    expect(catalog.payload.meta).toMatchObject({ page: 1, limit: 2, total: 4, totalPages: 2 });
  });

  it('restricts group posts to members and applies the admin read bypass', async () => {
    await Post.create([
      { author: alice._id, interest: 'chess', title: 'Chess 1', body: 'Members only' },
      { author: alice._id, interest: 'reading', title: 'Reading 1', body: 'Members only' },
      { author: bob._id, interest: 'chess', title: 'Chess 2', body: 'Members only' },
    ]);
    await Post.collection.insertOne({
      author: alice._id, title: 'Legacy post', body: 'Unassigned archive',
      createdAt: new Date(), updatedAt: new Date(),
    });

    const publicFeed = await request(`/api/v1/users/${alice._id}/posts?page=1&limit=10`);
    const aliceReading = await request('/api/v1/interests/reading/posts', { token: aliceToken });
    const bobReading = await request('/api/v1/interests/reading/posts', { token: bobToken });
    const adminReading = await request('/api/v1/interests/reading/posts', { token: adminToken });
    const bobAuthorView = await request(`/api/v1/users/${alice._id}/posts?page=1&limit=10`, { token: bobToken });
    const adminAuthorView = await request(`/api/v1/users/${alice._id}/posts?page=1&limit=10`, { token: adminToken });

    const aggregate = vi.spyOn(User, 'aggregate');
    try {
      expect(publicFeed.response.status).toBe(401);
      expect(aliceReading.payload.meta.total).toBe(1);
      expect(aliceReading.payload.data[0].title).toBe('Reading 1');
      expect(bobReading.response.status).toBe(403);
      expect(adminReading.payload.meta.total).toBe(1);
      expect(bobAuthorView.payload.meta.total).toBe(1);
      expect(bobAuthorView.payload.data.posts[0].interest).toBe('chess');
      expect(adminAuthorView.payload.meta.total).toBe(2);
      expect(adminAuthorView.payload.data.posts.some((post) => post.title === 'Legacy post')).toBe(false);

      const createPost = await request('/api/v1/posts', {
        token: aliceToken, method: 'POST', body: { title: 'New chess post', body: 'Hello group', interest: 'chess' },
      });
      const forbiddenPost = await request('/api/v1/posts', {
        token: bobToken, method: 'POST', body: { title: 'Private group', body: 'No membership', interest: 'reading' },
      });
      expect(createPost.response.status).toBe(201);
      expect(createPost.payload.data.interest).toBe('chess');
      expect(forbiddenPost.response.status).toBe(403);

      const response = await request(`/api/v1/users/${alice._id}/posts?page=1&limit=2`, { token: aliceToken });
      expect(response.response.status).toBe(200);
      expect(response.payload.meta).toMatchObject({ page: 1, limit: 2, total: 3, totalPages: 2 });
      expect(response.payload.data.user).toEqual({ id: String(alice._id), name: 'Alice' });
      expect(response.payload.data.posts).toHaveLength(2);
      expect(aggregate).toHaveBeenCalledTimes(1);
      expect(aggregate.mock.calls[0][0].filter((stage) => stage.$lookup).length).toBeGreaterThan(0);
      expect(aggregate.mock.calls[0][0].some((stage) => stage.$lookup?.from === 'posts')).toBe(true);
    } finally {
      aggregate.mockRestore();
    }
  });

  it('serves a paginated feed containing only the viewer joined groups', async () => {
    await Post.create([
      { author: alice._id, interest: 'chess', title: 'Chess 1', body: 'For chess members' },
      { author: bob._id, interest: 'chess', title: 'Chess 2', body: 'For chess members' },
      { author: alice._id, interest: 'reading', title: 'Reading 1', body: 'For reading members' },
      { author: bob._id, interest: 'cycling', title: 'Cycling 1', body: 'Not in Alice feed' },
    ]);

    const postQueries = vi.spyOn(Post, 'find');
    const countQueries = vi.spyOn(Post, 'countDocuments');
    const aliceFeed = await request('/api/v1/posts/feed?page=1&limit=2', { token: aliceToken });
    expect(postQueries.mock.results[0].value.getOptions().hint).toEqual({ interest: 1, createdAt: -1, _id: -1 });
    expect(countQueries.mock.results[0].value.getOptions().hint).toEqual({ interest: 1, createdAt: -1, _id: -1 });
    postQueries.mockRestore();
    countQueries.mockRestore();

    const aliceNextPage = await request('/api/v1/posts/feed?page=2&limit=2', { token: aliceToken });
    const bobFeed = await request('/api/v1/posts/feed', { token: bobToken });
    const adminFeed = await request('/api/v1/posts/feed', { token: adminToken });
    const clientSelectedGroup = await request('/api/v1/posts/feed?interest=cycling', { token: aliceToken });

    expect(aliceFeed.response.status).toBe(200);
    expect(aliceFeed.payload.meta).toMatchObject({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(aliceNextPage.payload.data).toHaveLength(1);
    expect([...aliceFeed.payload.data, ...aliceNextPage.payload.data].map((post) => post.interest).sort()).toEqual(['chess', 'chess', 'reading']);
    expect(aliceFeed.payload.data[0].author).toMatchObject({ name: expect.any(String) });
    expect(JSON.stringify(aliceFeed.payload)).not.toContain('email');
    expect(bobFeed.payload.meta.total).toBe(2);
    expect(bobFeed.payload.data.every((post) => post.interest === 'chess')).toBe(true);
    expect(adminFeed.payload.meta.total).toBe(0);
    expect(clientSelectedGroup.response.status).toBe(400);

    await request('/api/v1/me', { token: aliceToken, method: 'PATCH', body: { interests: ['chess'] } });
    const feedAfterLeave = await request('/api/v1/posts/feed', { token: aliceToken });
    expect(feedAfterLeave.payload.meta.total).toBe(2);
    expect(feedAfterLeave.payload.data.every((post) => post.interest === 'chess')).toBe(true);
  });

  it('serves profile/note reads and readiness through the connected database', async () => {
    const note = await Note.create({ owner: alice._id, title: 'Readable', content: 'Content' });
    const profile = await request('/api/v1/me', { token: aliceToken });
    const ownNote = await request(`/api/v1/notes/${note._id}`, { token: aliceToken });
    const ready = await request('/health/ready');
    const crossUser = await request(`/api/v1/notes/${note._id}`, { token: adminToken });
    expect(profile.response.status).toBe(200);
    expect(profile.payload.data.id).toBe(String(alice._id));
    expect(ownNote.response.status).toBe(200);
    expect(ready.payload.status).toBe('ready');
    expect(crossUser.response.status).toBe(404);
  });

  it('uses declared indexes for list/read query plans and both aggregations', async () => {
    const note = await Note.create({ owner: alice._id, title: 'Plan note', content: 'Content' });
    await Post.create({ author: alice._id, interest: 'chess', title: 'Plan post', body: 'Content' });

    const plans = await Promise.all([
      User.find({}).hint({ createdAt: -1, _id: -1 }).sort({ createdAt: -1, _id: -1 }).limit(20).explain('executionStats'),
      User.findOne({ _id: alice._id }).hint({ _id: 1 }).explain('executionStats'),
      Note.find({ owner: alice._id }).hint({ owner: 1, createdAt: -1, _id: -1 }).sort({ createdAt: -1, _id: -1 }).limit(20).explain('executionStats'),
      Note.find({}).hint({ createdAt: -1, _id: -1 }).sort({ createdAt: -1, _id: -1 }).limit(20).explain('executionStats'),
      Note.findOne({ _id: note._id, owner: alice._id }).hint({ _id: 1 }).explain('executionStats'),
      Interest.find({}).hint({ name: 1 }).sort({ name: 1, _id: 1 }).limit(20).explain('executionStats'),
      Post.find({ interest: 'chess' }).hint({ interest: 1, createdAt: -1, _id: -1 }).sort({ createdAt: -1, _id: -1 }).limit(20).explain('executionStats'),
      Post.find({ interest: { $in: ['chess', 'reading'] } }).hint({ interest: 1, createdAt: -1, _id: -1 })
        .sort({ createdAt: -1, _id: -1 }).limit(20).explain('executionStats'),
    ]);
    plans.forEach(expectIndexedPlan);

    const countPlans = await Promise.all([
      Note.collection.aggregate([
        { $match: { owner: alice._id } },
        { $count: 'total' },
      ], { hint: { owner: 1, createdAt: -1, _id: -1 } }).explain('executionStats'),
      Note.collection.aggregate([
        { $match: {} },
        { $count: 'total' },
      ], { hint: { createdAt: -1, _id: -1 } }).explain('executionStats'),
      Interest.collection.aggregate([
        { $match: {} },
        { $count: 'total' },
      ], { hint: { name: 1 } }).explain('executionStats'),
      Post.collection.aggregate([
        { $match: { interest: 'chess' } },
        { $count: 'total' },
      ], { hint: { interest: 1, createdAt: -1, _id: -1 } }).explain('executionStats'),
    ]);
    countPlans.forEach(expectCountIndexPlan);

    const aggregate = vi.spyOn(User, 'aggregate');
    try {
      await groupByInterests({ page: 1, limit: 20 });
      const [interestPipeline, interestOptions] = aggregate.mock.calls[0];
      expect(interestOptions).toMatchObject({ hint: { interests: 1 } });
      const interestPlan = await User.aggregate(interestPipeline, interestOptions).explain('executionStats');
      expectIndexedPlan(interestPlan);

      aggregate.mockClear();
      await groupByInterests({ interest: 'chess', page: 1, limit: 20 });
      const [filteredPipeline, filteredOptions] = aggregate.mock.calls[0];
      const filteredInterestPlan = await User.aggregate(filteredPipeline, filteredOptions).explain('executionStats');
      expectIndexedPlan(filteredInterestPlan);

      aggregate.mockClear();
      await postsOfUser(String(alice._id), { role: 'admin', interests: [] }, { page: 1, limit: 20 });
      const [postsPipeline, postsOptions] = aggregate.mock.calls[0];
      const postsPlan = await User.aggregate(postsPipeline, postsOptions).explain('executionStats');
      expectIndexedPlan(postsPlan);
      const serialized = JSON.stringify(postsPlan);
      const authorIndex = (await Post.collection.indexes()).find((index) => index.key.author === 1);
      expect(serialized).toContain(authorIndex.name);
      expect(serialized).not.toContain('"stage":"COLLSCAN"');
    } finally {
      aggregate.mockRestore();
    }
  });
});
