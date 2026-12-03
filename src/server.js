import mongoose from 'mongoose';
import { config } from './config.js';
import { app } from './app.js';
import { logger } from './logger.js';
import { connectDb, closeDb } from './db.js';
import { ensureAdmin, seedDemo } from './bootstrap.js';
import { syncExistingMemberships } from './services/interests.service.js';
import './models/User.js'; import './models/Note.js'; import './models/Post.js';
import './models/Interest.js';

try {
  await connectDb();
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()));
  await ensureAdmin();
  if (config.SEED_DEMO === 'true' && config.NODE_ENV !== 'production') await seedDemo();
  await syncExistingMemberships();
} catch (e) {
  logger.error(`Startup failed: ${e.message}`);
  process.exit(1);
}
const server = app.listen(config.PORT, () => logger.info(`API ready on http://localhost:${config.PORT}  (health: /health/ready)`));

let closing = false;
async function shutdown(sig) {
  if (closing) return; closing = true; logger.info({ sig }, 'shutting down');
  server.close(async () => { await closeDb(); process.exit(0); });
  setTimeout(() => process.exit(1), 10000).unref();
}
['SIGTERM', 'SIGINT'].forEach((s) => process.on(s, () => shutdown(s)));
