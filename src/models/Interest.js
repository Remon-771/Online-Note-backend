import mongoose from 'mongoose';

const interestSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, lowercase: true, maxlength: 30 },
}, { timestamps: true, strict: true });

interestSchema.index({ name: 1 }, { unique: true });

export const Interest = mongoose.model('Interest', interestSchema);
