// ============================================
// models/Media.js — Fichier média uploadé pour une Aventure (carte/musique)
// ============================================
const mongoose = require('mongoose');

const mediaSchema = new mongoose.Schema({
  roleplay: { type: mongoose.Schema.Types.ObjectId, ref: 'Roleplay', required: true, index: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: ['map', 'music', 'token', 'sprite', 'document'], required: true },
  originalName: { type: String, required: true },
  filename: { type: String, required: true },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true },
  chapterId: { type: String, default: null }
  // Les positions de tokens et le brouillard ne vivent plus sur l'image : ils appartiennent à une
  // scène (models/Scene.js), car la même image peut servir à plusieurs scènes.
}, { timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' } });

mediaSchema.index({ roleplay: 1, kind: 1 });

mediaSchema.set('toJSON', {
  virtuals: true,
  transform: (_doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
    delete ret.owner;
    delete ret.filename;
    // Anciens champs (avant les scènes) encore présents sur des documents existants : jamais renvoyés.
    delete ret.tokenPositions;
    delete ret.fog;
    return ret;
  }
});

module.exports = mongoose.model('Media', mediaSchema);
