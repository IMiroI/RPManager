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
  rotation: { type: Number, default: 0 },
  // Distance de vision de ce jeton de nuit, en cases, sur cette scène ; null = celle de la scène.
  vision: { type: Number, default: null }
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

// Lumière dynamique (voir public/js/visibilite.js). Un segment de mur, en % de l'image de la carte.
// type wall : bloque la vue et le passage ; door : comme un mur fermée, comme rien ouverte ;
// window : laisse voir, bloque le passage. locked : la porte ne s'ouvre pas d'un clic sur la carte.
const wallSchema = new mongoose.Schema({
  id: { type: String, required: true },
  x1: { type: Number, required: true },
  y1: { type: Number, required: true },
  x2: { type: Number, required: true },
  y2: { type: Number, required: true },
  type: { type: String, enum: ['wall', 'door', 'window'], default: 'wall' },
  open: { type: Boolean, default: false },
  locked: { type: Boolean, default: false }
}, { _id: false });

// mode fog : brouillard peint à la main (fogSchema) ; dynamic : les joueurs voient ce que voient
// les jetons de leurs personnages, jusqu'aux murs. explorer : les zones déjà vues restent affichées
// en grisé (scene.explored).
// night : de nuit, les jetons ne voient que dans leur distance de vision (vision, en cases de la
// grille tactique, sauf exception sur le jeton) et les zones éclairées par les lumières.
// shared : vision partagée, chaque joueur voit ce que voit tout le groupe ; sinon chacun ne voit que
// par les jetons de ses propres personnages, avec sa propre mémoire des zones explorées.
const lightingSchema = new mongoose.Schema({
  mode: { type: String, enum: ['fog', 'dynamic'], default: 'fog' },
  explorer: { type: Boolean, default: true },
  night: { type: Boolean, default: false },
  vision: { type: Number, default: 6, min: 0, max: 60 },
  shared: { type: Boolean, default: true }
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
  fog: { type: fogSchema, default: () => ({}) },
  lighting: { type: lightingSchema, default: () => ({}) },
  walls: { type: [wallSchema], default: [] },
  // Cases de la grille d'exploration (30 colonnes, comme le brouillard) déjà vues par le groupe : "col,row"
  explored: { type: [String], default: [] },
  // Mêmes cases, vues par les personnages de chaque joueur (id du joueur → cases) : la mémoire de
  // chacun quand la vision n'est pas partagée. Tenue à jour dans les deux modes.
  exploredByPlayer: { type: Map, of: [String], default: () => new Map() },
  // Ratio largeur / hauteur de l'image, signalé par le navigateur du MJ : le serveur en a besoin pour
  // calculer les lignes de vue comme les navigateurs (0 = inconnu, compté comme une carte carrée).
  mapAspect: { type: Number, default: 0 },
  // Sources de lumière, actives de nuit : { id, x, y en %, rayon en cases, couleur, ombres }.
  // Les scènes créées avant les lumières peuvent garder le format importé d'Universal VTT
  // ({ x, y, range en % de la largeur, color, shadows }) : adventuresManager les convertit à la lecture.
  lights: { type: [mongoose.Schema.Types.Mixed], default: [] },
  // Zones de départ (rectangles en % de l'image, x1 < x2, y1 < y2) : là où un joueur dépose son jeton
  // la première fois sur la scène, sans rien découvrir du brouillard.
  spawnZones: { type: [new mongoose.Schema({ id: String, x1: Number, y1: Number, x2: Number, y2: Number }, { _id: false })], default: [] }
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
