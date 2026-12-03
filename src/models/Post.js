import mongoose from 'mongoose';

const postSchema = new mongoose.Schema({
  author: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  interest: { type: String, required: true, trim: true, lowercase: true, maxlength: 30 },
  title: { type: String, required: true, trim: true, maxlength: 150 },
  body: { type: String, required: true, maxlength: 5000 },
}, { timestamps: true, strict: true });

// $lookup for one author's posts and cascade delete; author prefix supports both.
postSchema.index({ author: 1, createdAt: -1, _id: -1 });
// Paginated group feed sorted newest first.
postSchema.index({ interest: 1, createdAt: -1, _id: -1 });

export const Post = mongoose.model('Post', postSchema);
