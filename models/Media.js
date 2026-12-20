// ============================================
// models/Media.js — Fichier média uploadé pour une Aventure (carte/musique)
// ============================================
const mongoose = require('mongoose');

const mediaSchema = new mongoose.Schema({
  roleplay: { type: mongoose.Schema.Types.ObjectId, ref: 'Roleplay', required: true, index: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  kind: { type: String, enum: ['map', 'music', 'token', 'sprite', 'document', 'effect'], required: true },
  // Image d'effet : le personnage à qui elle appartient (sert à la retrouver et à la supprimer).
  entityId: { type: String, default: null },
  originalName: { type: String, required: true },
  filename: { type: String, required: true },
  mimeType: { type: String, required: true },
  size: { type: Number, required: true },
  chapterId: { type: String, default: null },
  // Carte importée d'un fichier Universal VTT (uvtt.js) : murs et portes en % de l'image, colonnes de la
  // grille, ratio, lumières. Recopié dans chaque nouvelle scène créée sur cette carte.
  mapData: { type: mongoose.Schema.Types.Mixed, default: null }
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
    // Les murs restent côté serveur : le client ne reçoit qu'un résumé.
    if (ret.mapData) {
      const walls = ret.mapData.walls || [];
      ret.uvtt = { walls: walls.filter(w => w.type !== 'door').length, doors: walls.filter(w => w.type === 'door').length, lights: (ret.mapData.lights || []).length, gridColumns: ret.mapData.gridColumns || null, ignoredSegments: ret.mapData.ignoredSegments || 0 };
    }
    delete ret.mapData;
    // Anciens champs (avant les scènes) encore présents sur des documents existants : jamais renvoyés.
    delete ret.tokenPositions;
    delete ret.fog;
    return ret;
  }
});

module.exports = mongoose.model('Media', mediaSchema);
