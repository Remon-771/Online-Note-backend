import mongoose from 'mongoose';

const norm = (arr) => [...new Set((arr || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean))];

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
  email: { type: String, required: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['user', 'admin'], default: 'user' },
  interests: {
    type: [{ type: String, maxlength: 30 }], set: norm,
    validate: { validator: (v) => v.length <= 20, message: 'Max 20 interests' },
  },
}, { timestamps: true, strict: true });

// 1. Login lookup + email uniqueness
userSchema.index({ email: 1 }, { unique: true });
// 2. Admin lists users newest first (deterministic with _id tiebreaker)
userSchema.index({ createdAt: -1, _id: -1 });
// 3. Group membership check and filtered/full index scan for interest grouping
userSchema.index({ interests: 1 });

export const User = mongoose.model('User', userSchema);
