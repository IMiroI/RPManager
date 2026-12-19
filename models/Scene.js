// ============================================
// models/Scene.js — Scène d'une Aventure : une INSTANCE de carte, avec son propre placement
// ============================================
// Une scène pointe vers une image de carte (Media kind 'map') mais n'EST PAS cette image : la même
// image peut servir à plusieurs scènes (la taverne au calme, puis la taverne pendant l'embuscade),
// chacune avec ses propres tokens, son brouillard et sa grille. Le MJ ouvre les scènes en onglets
// pour les préparer pendant que les joueurs en voient une autre (seance.liveSceneId).
const mongoose = require('mongoose');

const tokenPositionSchema = new mongoose.Schema({
  // characterId contient soit l'id d'un AdventureCharacter (kind:'character'), soit l'id d'un PNJ
  // (kind:'npc'), soit un id d'instance généré côté serveur pour un décor posé (kind:'sprite') —
  // plusieurs instances du même sprite peuvent être posées, chacune avec son propre characterId.
  characterId: { type: String, required: true },
  kind: { type: String, enum: ['character', 'npc', 'sprite'], default: 'character' },
  // Média source à afficher, uniquement pour kind==='sprite' (le characterId est un id d'instance,
  // pas l'id du média — il faut donc le référencer séparément).
  spriteMediaId: { type: String, default: null },
  x: { type: Number, required: true },
  y: { type: Number, required: true },
  rotation: { type: Number, default: 0 }
}, { _id: false });

// Brouillard de guerre. Grille FIXE, propre au brouillard et totalement indépendante de la grille
// tactique des tokens (voir FOG_GRID_COLUMNS côté client) — redimensionner la grille des tokens n'a
// donc aucun effet sur le brouillard. On stocke les cases RÉVÉLÉES (pas les cases masquées) : ainsi
// on n'a jamais besoin de connaître le nombre total de lignes (dépendant du ratio de l'image) pour
// représenter "tout masqué", qui est simplement l'état par défaut de toute case absente de la liste
// tant que enabled=true.
const fogSchema = new mongoose.Schema({
  enabled: { type: Boolean, default: false },
  revealedCells: { type: [String], default: [] } // "col,row"
}, { _id: false });

const sceneSchema = new mongoose.Schema({
  roleplay: { type: mongoose.Schema.Types.ObjectId, ref: 'Roleplay', required: true, index: true },
  mapMediaId: { type: String, required: true },
  name: { type: String, required: true, maxlength: 80 },
  // Nombre de colonnes de la grille tactique (carrée), propre à chaque scène
  gridSize: { type: Number, default: 20 },
  // Onglet fermé : la scène reste en base et peut être rouverte depuis « Scènes fermées »
  archived: { type: Boolean, default: false },
  // Position de l'onglet dans la barre (croissant)
  order: { type: Number, default: 0 },
  tokenPositions: { type: [tokenPositionSchema], default: [] },
  fog: { type: fogSchema, default: () => ({}) }
}, { timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' } });

sceneSchema.index({ roleplay: 1, archived: 1, order: 1 });

sceneSchema.set('toJSON', {
  virtuals: true,
  transform: (_doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
    delete ret.roleplay;
    return ret;
  }
});

module.exports = mongoose.model('Scene', sceneSchema);
