import mongoose from 'mongoose';

export const CATEGORIES = ['personal', 'work', 'ideas', 'journal', 'archive'];

const noteSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true, trim: true, maxlength: 150 },
  content: { type: String, required: true, maxlength: 10000 },
  category: { type: String, enum: CATEGORIES, default: 'personal' },
  tags: { type: [{ type: String, maxlength: 30 }], validate: (v) => v.length <= 10 },
  pinned: { type: Boolean, default: false },
  favorite: { type: Boolean, default: false },
}, { timestamps: true, strict: true });

// 4. User lists own notes (also admin ?ownerId filter and cascade delete by owner)
noteSchema.index({ owner: 1, createdAt: -1, _id: -1 });
// 5. Admin lists ALL notes without an owner filter
noteSchema.index({ createdAt: -1, _id: -1 });

export const Note = mongoose.model('Note', noteSchema);
