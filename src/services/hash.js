// Argon2id (preferred). Falls back to bcrypt (cost 12) only if the argon2 native module cannot load.
let argon2 = null, bcrypt = null;
try { argon2 = (await import('argon2')).default; } catch { /* native build missing */ }
if (!argon2) bcrypt = (await import('bcryptjs')).default;

const OPTS = argon2 && { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 };
export const hashPassword = (pw) => (argon2 ? argon2.hash(pw, OPTS) : bcrypt.hash(pw, 12));
export async function verifyPassword(hash, pw) {
  try {
    if (hash.startsWith('$argon2')) return argon2 ? await argon2.verify(hash, pw) : false;
    return bcrypt ? await bcrypt.compare(pw, hash) : (await import('bcryptjs')).default.compare(pw, hash);
  } catch { return false; }
}
