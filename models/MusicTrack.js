// ============================================
// models/MusicTrack.js — Piste de la bibliothèque musicale d'un utilisateur
// Persistante par utilisateur (pas par aventure) : le MJ retrouve sa bibliothèque d'une aventure à l'autre.
// ============================================
const mongoose = require('mongoose');

const musicTrackSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  // null = à la racine, sans dossier
  folder: { type: mongoose.Schema.Types.ObjectId, ref: 'MusicFolder', default: null, index: true },
  // Nom affiché, librement modifiable par le MJ (quelle que soit la source)
  title: { type: String, required: true, trim: true, maxlength: 120 },
  source: { type: String, enum: ['file', 'youtube'], required: true },

  // source === 'youtube' : identifiant de la vidéo (11 caractères) — rien n'est stocké sur le serveur
  youtubeId: { type: String, default: null },
  // Nom d'origine côté source (titre YouTube / nom du fichier) — conservé pour pouvoir le retrouver après un renommage
  originalTitle: { type: String, default: '' },

  // source === 'file' : fichier stocké dans uploads/_library/<ownerId>/
  filename: { type: String, default: null },
  mimeType: { type: String, default: null },
  size: { type: Number, default: 0 },

  duration: { type: Number, default: 0 }, // secondes, 0 = inconnue
  order: { type: Number, default: 0 }
}, { timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' } });

// Évite d'importer deux fois la même vidéo YouTube dans la bibliothèque d'un même utilisateur
musicTrackSchema.index({ owner: 1, youtubeId: 1 }, { unique: true, partialFilterExpression: { youtubeId: { $type: 'string' } } });

musicTrackSchema.set('toJSON', {
  virtuals: true,
  transform: (_doc, ret) => {
    ret.id = ret._id.toString();
    ret.folder = ret.folder ? ret.folder.toString() : null;
    delete ret._id;
    delete ret.__v;
    delete ret.owner;
    delete ret.filename; // jamais exposé : le client passe toujours par la route de stream
    return ret;
  }
});

module.exports = mongoose.model('MusicTrack', musicTrackSchema);
