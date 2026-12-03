import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import mongoose from 'mongoose';
import { config, isDev } from './config.js';
import { logger } from './logger.js';

let embedded = null;
const OPTS = { maxPoolSize: 10, serverSelectionTimeoutMS: 8000, socketTimeoutMS: 45000 };

function hint(e) {
  const m = String(e?.message || e);
  if (/querySrv|ENOTFOUND|ECONNREFUSED.*_mongodb/i.test(m)) return 'DNS/SRV lookup failed. Use the "standard" (non-SRV) connection string from Atlas, or switch your DNS to 8.8.8.8.';
  if (/bad auth|Authentication failed/i.test(m)) return 'Wrong database username/password. In Atlas: Database Access -> edit user -> reset password. Special characters in the password must be URL-encoded (@ -> %40).';
  if (/whitelist|not allowed|ReplicaSetNoPrimary|Server selection timed out|ETIMEDOUT/i.test(m)) return 'Atlas is not reachable. In Atlas: Network Access -> Add IP Address -> "Allow access from anywhere" (0.0.0.0/0), wait ~1 minute, and check your internet/VPN.';
  return 'Check MONGODB_URI in backend/.env.';
}

async function connectUri(uri) {
  try { await mongoose.connect(uri, OPTS); }
  catch (e) {
    if (/querySrv/i.test(String(e?.message))) { // common ISP DNS problem -> retry once with public DNS
      logger.warn('SRV DNS lookup failed, retrying with public DNS (8.8.8.8 / 1.1.1.1)');
      dns.setServers(['8.8.8.8', '1.1.1.1']);
      await mongoose.disconnect().catch(() => {});
      await mongoose.connect(uri, OPTS);
    } else throw e;
  }
}

async function startEmbedded() {
  let MongoMemoryServer;
  try { ({ MongoMemoryServer } = await import('mongodb-memory-server')); }
  catch { throw new Error('Local MongoDB fallback is not installed. Run `npm install` in backend/ or fix MONGODB_URI.'); }
  const dbPath = path.resolve(config.LOCAL_DB_PATH);
  fs.mkdirSync(dbPath, { recursive: true });
  logger.warn('Starting a LOCAL MongoDB (first run downloads the MongoDB binary, ~1-3 min)…');
  embedded = await MongoMemoryServer.create({ instance: { dbPath, port: 27018, storageEngine: 'wiredTiger' } });
  await mongoose.connect(embedded.getUri('folio'), OPTS);
  logger.warn(`Connected to LOCAL MongoDB (data in ${dbPath}). Set a valid MONGODB_URI to use Atlas.`);
}

export async function connectDb() {
  const canFallback = isDev && config.DB_FALLBACK !== 'off';
  if (config.MONGODB_URI) {
    try { await connectUri(config.MONGODB_URI); logger.info('Connected to MongoDB'); return; }
    catch (e) {
      logger.error(`MongoDB connection failed: ${e.message}`);
      logger.error(`HINT: ${hint(e)}`);
      if (!canFallback) throw e;
      logger.warn('Falling back to a local MongoDB for development…');
      await mongoose.disconnect().catch(() => {});
    }
  } else if (!canFallback) throw new Error('MONGODB_URI is not set');
  await startEmbedded();
}

export async function closeDb() {
  await mongoose.connection.close().catch(() => {});
  if (embedded) await embedded.stop().catch(() => {});
}
