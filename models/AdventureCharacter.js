// ============================================
// models/AdventureCharacter.js — Personnage persistant d'un joueur sur une Aventure
// ============================================
const mongoose = require('mongoose');

const journalEntrySchema = new mongoose.Schema({
  id: { type: String, required: true },
  text: { type: String, default: '' },
  authorRole: { type: String, enum: ['player', 'gm'], required: true },
  createdAt: { type: Date, default: Date.now },
  // Document texte (.txt) facultatif attaché par le MJ (ex: une lettre trouvée) — voir models/Media.js
  // kind:'document'. Une entrée a toujours au moins l'un des deux : text ou documentMediaId.
  documentMediaId: { type: String, default: null },
  documentName: { type: String, default: '' }
}, { _id: false });

const inventoryDocumentSchema = new mongoose.Schema({
  id: { type: String, required: true },
  mediaId: { type: String, required: true },
  name: { type: String, default: 'Document' }
}, { _id: false });

const skillSchema = new mongoose.Schema({
  id: { type: String, required: true },
  name: { type: String, required: true },
  description: { type: String, default: '' },
  // Formule de dés libre (public/js/dice-formula.js), ex : « 1d20+5 ». Vide sur une compétence d'avant
  // les formules : elle se lance alors en 1d100 + 1d(diceSides).
  formula: { type: String, default: '' },
  // Jets séparés et nommés (« Toucher 5d100 », « Dégâts 5d8 »), voir dice-formula.js. Vide pour une
  // compétence à un seul jet sans nom : formula suffit. Sinon formula = formule du premier jet.
  rolls: { type: [new mongoose.Schema({ name: { type: String, default: '' }, formula: { type: String, required: true } }, { _id: false })], default: [] },
  diceSides: { type: Number, default: 6 },
  // Effet visuel lancé avec la compétence (id dans character.effects), facultatif.
  effectId: { type: String, default: null }
}, { _id: false });

// Effet visuel sur la carte (public/js/effets.js) : forme, couleur, taille, et image facultative
// (Media de type « effect » de cette aventure) qui vole vers la cible ou apparaît dessus.
const effectSchema = new mongoose.Schema({
  id: { type: String, required: true },
  name: { type: String, required: true },
  shape: { type: String, enum: Object.keys(require('../public/js/effets').SHAPES), required: true },
  theme: { type: String, default: 'feu' },
  color: { type: String, default: '#ff5a1f' },
  size: { type: Number, default: 2 },
  imageMediaId: { type: String, default: null },
  // Animation WebM (déduit du fichier envoyé, jamais du client) plutôt qu'une image fixe.
  imageVideo: { type: Boolean, default: false },
  imageMode: { type: String, enum: ['fly', 'target', 'stretch'], default: 'fly' },
  imageAngle: { type: Number, default: 0 },
  imageSize: { type: Number, default: 1 }
}, { _id: false });

// Une image de la galerie du personnage (voir adventuresManager.js, « Galerie d'images »).
const tokenImageSchema = new mongoose.Schema({
  mediaId: { type: String, required: true },
  name: { type: String, default: 'Image' }
}, { _id: false });

const privateMessageSchema = new mongoose.Schema({
  id: { type: String, required: true },
  text: { type: String, required: true },
  from: { type: String, enum: ['player', 'gm'], required: true },
  createdAt: { type: Date, default: Date.now }
}, { _id: false });

const adventureCharacterSchema = new mongoose.Schema({
  roleplay: { type: mongoose.Schema.Types.ObjectId, ref: 'Roleplay', required: true, index: true },
  player: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true },
  icon: { type: String, default: '' },
  tokenMediaId: { type: String, default: null }, // image active, prise dans tokenImages
  tokenImages: { type: [tokenImageSchema], default: [] },
  tokenColor: { type: String, default: '#c9a227' }, // couleur du contour du token sur la carte
  ko: { type: Boolean, default: false }, // KO/mort — affiche une croix rouge sur le token, géré par le MJ
  backstory: { type: String, default: '' },
  // Bloc-notes du joueur sur son personnage : écrit par le joueur, lu aussi par le MJ, jamais envoyé
  // aux autres joueurs (listPartyMembers n'en expose rien).
  playerNotes: { type: String, default: '' },
  skills: { type: [skillSchema], default: [] },
  effects: { type: [effectSchema], default: [] },
  // Statistiques libres : clés définies par le MJ (roleplay.statDefinitions), valeurs numériques.
  stats: { type: mongoose.Schema.Types.Mixed, default: {} },
  // Modificateurs facultatifs par statistique (même clés que `stats`) — voir Roleplay.statModifiersEnabled.
  statModifiers: { type: mongoose.Schema.Types.Mixed, default: {} },
  inventory: { type: [String], default: [] },
  // Documents texte déposés par le MJ dans l'inventaire (distincts des objets en texte libre
  // ci-dessus) — ouverts en popup côté joueur via models/Media.js kind:'document'.
  inventoryDocuments: { type: [inventoryDocumentSchema], default: [] },
  journal: { type: [journalEntrySchema], default: [] },
  messages: { type: [privateMessageSchema], default: [] }
// minimize:false — sans ça, Mongoose supprime silencieusement `stats` du document
// quand une aventure n'a aucune statistique configurée (objet vide {}), ce qui ferait
// planter les futures écritures sur doc.stats[key] (doc.stats deviendrait undefined).
}, { timestamps: { createdAt: 'createdAt', updatedAt: 'updatedAt' }, minimize: false });

// Non-unique : un joueur peut créer plusieurs personnages sur une même aventure.
adventureCharacterSchema.index({ roleplay: 1, player: 1 });

adventureCharacterSchema.set('toJSON', {
  virtuals: true,
  transform: (_doc, ret) => {
    ret.id = ret._id.toString();
    delete ret._id;
    delete ret.__v;
    return ret;
  }
});

module.exports = mongoose.model('AdventureCharacter', adventureCharacterSchema);
