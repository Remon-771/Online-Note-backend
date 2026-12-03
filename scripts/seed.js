// Optional: node scripts/seed.js  -> adds demo data (use only with an Atlas/URI DB; with the local fallback use SEED_DEMO=true)
import mongoose from 'mongoose';
import { connectDb, closeDb } from '../src/db.js';
import { ensureAdmin, seedDemo } from '../src/bootstrap.js';
import { syncExistingMemberships } from '../src/services/interests.service.js';
import '../src/models/User.js'; import '../src/models/Note.js'; import '../src/models/Post.js'; import '../src/models/Interest.js';
await connectDb();
await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
await ensureAdmin(); await seedDemo();
await syncExistingMemberships();
await closeDb();
