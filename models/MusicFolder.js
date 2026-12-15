// ============================================
// models/MusicFolder.js — Dossier de la bibliothèque musicale d'un utilisateur (ex: "Épique", "Triste")
// ============================================
const mongoose = require('mongoose');

const musicFolderSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 60 },
  order: { type: Number, default: 0 }
}, { timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' } });

musicFolderSchema.set('toJSON', {
  virtuals: true,
  transform: (_doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
    delete ret.owner;
    return ret;
  }
});

module.exports = mongoose.model('MusicFolder', musicFolderSchema);
