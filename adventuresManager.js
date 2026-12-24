// ============================================
// adventuresManager.js — CRUD chapitres/PNJ/médias pour les roleplays de type "aventure"
// ============================================
const fs = require('fs');
const path = require('path');
const { randomBytes } = require('crypto');
const Roleplay = require('./models/Roleplay');
const Media = require('./models/Media');
const Scene = require('./models/Scene');
const AdventureCharacter = require('./models/AdventureCharacter');
const MusicTrack = require('./models/MusicTrack');
const MusicLibrary = require('./musicLibrary');
const { UPLOAD_ROOT, EFFECT_LIMITS } = require('./uploadStorage');
const DiceFormula = require('./public/js/dice-formula');
const Visibilite = require('./public/js/visibilite');
const Effets = require('./public/js/effets');

function newId() {
  return randomBytes(6).toString('hex');
}

// Valide une couleur hex #RGB/#RRGGBB pour le contour du token — retombe sur le doré par défaut
// si absente/invalide (jamais de valeur non fiable injectée dans un attribut style côté client).
function sanitizeTokenColor(color) {
  if (typeof color === 'string' && /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(color.trim())) return color.trim();
  return '#c9a227';
}

async function getOwnedAdventure(roleplayId, ownerId) {
  const doc = await Roleplay.findOne({ _id: roleplayId, owner: ownerId, type: 'aventure' }).catch(() => null);
  return doc;
}

// Propriétaire, OU membre de l'aventure (a résolu le lien d'invitation, avec ou sans personnage —
// un joueur peut désormais rejoindre une séance avant même d'en avoir créé un), OU joueur ayant au
// moins un personnage (filet de sécurité pour d'anciens comptes ajoutés avant l'introduction de
// `members`).
async function isOwnerOrMember(roleplayId, userId) {
  const rp = await Roleplay.findOne({ _id: roleplayId, type: 'aventure' }).select('owner members').catch(() => null);
  if (!rp) return false;
  if (rp.owner.toString() === userId.toString()) return true;
  if (rp.members.some(m => m.toString() === userId.toString())) return true;
  const character = await AdventureCharacter.exists({ roleplay: roleplayId, player: userId });
  return !!character;
}

async function resolveByInviteCode(code, userId) {
  const doc = await Roleplay.findOne({ inviteCode: code, type: 'aventure' }).catch(() => null);
  if (!doc) return null;

  // Première connexion : le joueur devient membre de l'aventure (visible dans sa liste),
  // même avant d'avoir créé son personnage.
  if (userId && doc.owner.toString() !== userId.toString() && !doc.members.some(m => m.toString() === userId.toString())) {
    doc.members.push(userId);
    await doc.save();
  }

  const rp = doc.toJSON();
  return { id: rp.id, name: rp.name, description: rp.description, themeColor: rp.themeColor, pointBudget: rp.pointBudget, statDefinitions: rp.statDefinitions, statModifiersEnabled: rp.statModifiersEnabled };
}

// Piste de la bibliothèque du MJ (propriétaire de l'aventure), écoutable par le MJ et par les membres
// de cette aventure — jamais par quelqu'un d'extérieur, ni pour la piste d'un autre utilisateur.
async function getMusicTrackForListener(roleplayId, trackId, userId) {
  if (!MusicLibrary.validId(trackId)) return null;
  const rp = await Roleplay.findOne({ _id: roleplayId, type: 'aventure' }).select('owner').catch(() => null);
  if (!rp) return null;
  if (!(await isOwnerOrMember(roleplayId, userId))) return null;
  return MusicTrack.findOne({ _id: trackId, owner: rp.owner }).catch(() => null);
}

// ─── Chapitres ───────────────────────────────────────
async function listChapters(roleplayId, ownerId) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  return doc.chapters || [];
}

async function createChapter(roleplayId, ownerId, data) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const chapter = {
    id: newId(),
    title: data.title || 'Nouveau chapitre',
    order: doc.chapters.length,
    gmNotes: data.gmNotes || '',
    npcIds: data.npcIds || [],
    mediaIds: data.mediaIds || [],
    isCurrent: false
  };
  doc.chapters.push(chapter);
  await doc.save();
  return chapter;
}

async function updateChapter(roleplayId, ownerId, chapterId, data) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const chapter = doc.chapters.find(c => c.id === chapterId);
  if (!chapter) return null;

  if (data.title !== undefined) chapter.title = data.title;
  if (data.gmNotes !== undefined) chapter.gmNotes = data.gmNotes;
  if (data.npcIds !== undefined) chapter.npcIds = data.npcIds;
  if (data.mediaIds !== undefined) chapter.mediaIds = data.mediaIds;

  doc.markModified('chapters');
  await doc.save();
  return chapter;
}

async function deleteChapter(roleplayId, ownerId, chapterId) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return false;
  const before = doc.chapters.length;
  doc.chapters = doc.chapters.filter(c => c.id !== chapterId);
  if (doc.chapters.length === before) return false;
  await doc.save();
  return true;
}

async function setCurrentChapter(roleplayId, ownerId, chapterId) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  let found = false;
  doc.chapters.forEach(c => {
    c.isCurrent = c.id === chapterId;
    if (c.isCurrent) found = true;
  });
  if (!found) return null;
  doc.markModified('chapters');
  await doc.save();
  return doc.chapters;
}

// ─── PNJ ─────────────────────────────────────────────
async function listNpcs(roleplayId, ownerId) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  return doc.npcs || [];
}

async function createNpc(roleplayId, ownerId, data) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const npc = {
    id: newId(),
    name: data.name || 'Nouveau PNJ',
    icon: data.icon || '',
    role: data.role || '',
    disposition: data.disposition || 'neutre',
    backstory: data.backstory || '',
    stats: data.stats || {},
    statModifiers: data.statModifiers || {},
    visibleSkills: skillsWithOwnEffects(sanitizeSkills(data.visibleSkills), []),
    hiddenSkills: skillsWithOwnEffects(sanitizeSkills(data.hiddenSkills), []),
    tokenColor: sanitizeTokenColor(data.tokenColor),
    effects: [],
    ko: false
  };
  doc.npcs.push(npc);
  await doc.save();
  return npc;
}

async function updateNpc(roleplayId, ownerId, npcId, data) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const npc = doc.npcs.find(n => n.id === npcId);
  if (!npc) return null;

  if (data.name !== undefined) npc.name = data.name;
  if (data.icon !== undefined) npc.icon = data.icon;
  if (data.role !== undefined) npc.role = data.role;
  if (data.disposition !== undefined) npc.disposition = data.disposition;
  if (data.backstory !== undefined) npc.backstory = data.backstory;
  if (data.stats !== undefined) npc.stats = data.stats;
  if (data.statModifiers !== undefined) npc.statModifiers = data.statModifiers;
  if (data.visibleSkills !== undefined) npc.visibleSkills = skillsWithOwnEffects(sanitizeSkills(data.visibleSkills), npc.effects);
  if (data.hiddenSkills !== undefined) npc.hiddenSkills = skillsWithOwnEffects(sanitizeSkills(data.hiddenSkills), npc.effects);
  if (data.tokenColor !== undefined) npc.tokenColor = sanitizeTokenColor(data.tokenColor);

  doc.markModified('npcs');
  await doc.save();
  return npc;
}

// Mise à jour rapide des statistiques d'un PNJ en pleine séance (fiche détail MJ) — mêmes bornes
// que les personnages joueurs (0-99), restreinte aux clés définies pour cette aventure. Les
// modificateurs (facultatifs, -99 à 99) suivent le même appel — `statModifiers` peut être omis
// sans toucher aux valeurs déjà enregistrées.
async function updateNpcStatsById(roleplayId, ownerId, npcId, stats, statModifiers) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const npc = doc.npcs.find(n => n.id === npcId);
  if (!npc) return null;
  const keys = doc.statDefinitions.map(d => d.key);
  if (!npc.stats) npc.stats = {};
  if (!npc.statModifiers) npc.statModifiers = {};
  for (const key of keys) {
    if (stats?.[key] !== undefined) npc.stats[key] = Math.min(99, Math.max(0, parseInt(stats[key]) || 0));
    if (statModifiers?.[key] !== undefined) npc.statModifiers[key] = Math.min(99, Math.max(-99, parseInt(statModifiers[key]) || 0));
  }
  doc.markModified('npcs');
  await doc.save();
  return npc;
}

async function deleteNpc(roleplayId, ownerId, npcId) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return false;
  const before = doc.npcs.length;
  doc.npcs = doc.npcs.filter(n => n.id !== npcId);
  if (doc.npcs.length === before) return false;
  await doc.save();
  await purgeEffectImages(roleplayId, npcId, [], 'all').catch(() => {});
  return true;
}

// Convertit un PNJ existant en personnage jouable par un joueur (ex: un allié rencontré en jeu
// rejoint le groupe). Le PNJ disparaît de la liste MJ ; ses stats/compétences/apparence sont
// reprises telles quelles pour le nouveau personnage. Les compétences visibles ET cachées sont
// fusionnées (elles n'ont plus de raison de rester cachées d'un joueur qui joue désormais ce
// personnage lui-même). Les positions de token existantes sur les cartes sont retirées plutôt que
// migrées — le joueur replace simplement son nouveau personnage, plus simple et plus sûr qu'une
// migration entre collections.
async function convertNpcToCharacter(roleplayId, ownerId, npcId, playerId) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const npcIndex = doc.npcs.findIndex(n => n.id === npcId);
  if (npcIndex === -1) return null;
  const npc = doc.npcs[npcIndex];

  const isMember = doc.owner.toString() === playerId.toString() || doc.members.some(m => m.toString() === playerId.toString());
  if (!isMember) return { error: 'not_member' };

  const mergedSkills = sanitizeSkills([...(npc.visibleSkills || []), ...(npc.hiddenSkills || [])]);

  const character = await AdventureCharacter.create({
    roleplay: roleplayId,
    player: playerId,
    name: npc.name,
    icon: npc.icon || '',
    tokenMediaId: npc.tokenMediaId || null,
    tokenImages: tokenImagesOf(npc),
    tokenColor: sanitizeTokenColor(npc.tokenColor),
    ko: !!npc.ko,
    backstory: npc.backstory || '',
    skills: mergedSkills,
    effects: plainEffects(npc),
    stats: npc.stats || {},
    statModifiers: npc.statModifiers || {}
  });
  await Media.updateMany({ roleplay: roleplayId, kind: 'effect', entityId: String(npcId) }, { $set: { entityId: String(character._id) } });

  doc.npcs.splice(npcIndex, 1);
  doc.markModified('npcs');
  await doc.save();
  await Scene.updateMany({ roleplay: roleplayId }, { $pull: { tokenPositions: { characterId: npcId } } });

  return { character: character.toJSON(), npcId, npcName: npc.name };
}

// ─── Médias ──────────────────────────────────────────
async function createMedia(roleplayId, ownerId, kind, file, mapData = null) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const media = await Media.create({
    roleplay: roleplayId,
    owner: ownerId,
    kind,
    originalName: file.originalname,
    filename: file.filename,
    mimeType: file.mimetype,
    size: file.size,
    mapData: kind === 'map' ? mapData : null
  });
  return media.toJSON();
}

async function listMedia(roleplayId, requesterId, kind) {
  const allowed = await isOwnerOrMember(roleplayId, requesterId);
  if (!allowed) return null;
  const filter = { roleplay: roleplayId };
  if (kind) filter.kind = kind;
  const docs = await Media.find(filter).sort({ createdAt: -1 });
  return docs.map(d => d.toJSON());
}

// Type MIME d'une carte (la page des joueurs choisit image ou vidéo) ; '' si introuvable.
async function getMediaMime(roleplayId, mediaId) {
  if (!/^[a-f0-9]{24}$/i.test(String(mediaId))) return '';
  const m = await Media.findOne({ _id: mediaId, roleplay: roleplayId }).select('mimeType').lean();
  return m?.mimeType || '';
}

async function getMediaFile(roleplayId, mediaId, requesterId) {
  const allowed = await isOwnerOrMember(roleplayId, requesterId);
  if (!allowed) return null;
  const media = await Media.findOne({ _id: mediaId, roleplay: roleplayId }).catch(() => null);
  return media;
}

async function deleteMedia(roleplayId, ownerId, mediaId) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return false;
  const media = await Media.findOne({ _id: mediaId, roleplay: roleplayId }).catch(() => null);
  if (!media) return false;
  const filePath = path.join(UPLOAD_ROOT, roleplayId, media.filename);
  await Media.deleteOne({ _id: mediaId });
  // Une carte supprimée emporte les scènes construites dessus (elles n'ont plus d'image à montrer).
  if (media.kind === 'map') await Scene.deleteMany({ roleplay: roleplayId, mapMediaId: mediaId });
  fs.unlink(filePath, () => {});
  return true;
}

// ─── Personnage persistant du joueur ────────────────
// Les statistiques sont librement définies par le MJ (roleplay.statDefinitions) —
// toutes facultatives, y compris des stats inventées. On ne valide/ne garde que ces clés-là.
function sanitizeAndValidateStats(stats, statDefinitions, pointBudget) {
  if (!stats || typeof stats !== 'object') return { error: 'Statistiques manquantes' };
  const sanitized = {};
  let sum = 0;
  for (const def of statDefinitions || []) {
    const v = stats[def.key];
    if (!Number.isInteger(v) || v < 1 || v > 10) {
      return { error: `Statistique "${def.label}" invalide (doit être un entier entre 1 et 10)` };
    }
    sanitized[def.key] = v;
    sum += v;
  }
  if (sum > pointBudget) return { error: `Le total des statistiques (${sum}) dépasse le budget de points (${pointBudget})` };
  return { stats: sanitized };
}

// ─── Compétences ──────────────────────────────────────
// Une compétence : un nom, une description et une formule de dés libre (« 1d20+5 », « 2d6+1d4 »…),
// comme sur Roll20. Les compétences d'avant les formules gardent leur jet d'origine, 1d100 + 1dX.
const MAX_SKILLS = 30;
const SKILL_NAME_MAX = 60;
const SKILL_DESC_MAX = 300;

function skillFormula(skill) {
  return DiceFormula.skillRolls(skill)[0].formula;
}

// Valide une compétence venue du client. Garde son id s'il est propre (une compétence modifiée reste
// la même, pour les boutons de jet déjà affichés). Renvoie { skill } ou { error }.
function sanitizeSkill(s) {
  if (!s || typeof s !== 'object') return { error: 'Compétence invalide.' };
  const name = typeof s.name === 'string' ? s.name.trim().replace(/\s+/g, ' ').slice(0, SKILL_NAME_MAX) : '';
  if (!name) return { error: 'Le nom de la compétence est obligatoire.' };
  // Jets : la liste envoyée (rolls), sinon la formule seule, sinon le jet d'avant les formules.
  const saisis = Array.isArray(s.rolls) && s.rolls.length
    ? s.rolls
    : [{ name: '', formula: s.formula !== undefined && s.formula !== '' ? s.formula : DiceFormula.legacyFormula(s.diceSides) }];
  const { rolls, error } = DiceFormula.parseRolls(saisis);
  if (error) return { error };
  const simple = rolls.length === 1 && !rolls[0].name;
  const effectId = typeof s.effectId === 'string' && /^[\w-]{1,40}$/.test(s.effectId) ? s.effectId : null;
  return {
    skill: {
      effectId,
      id: typeof s.id === 'string' && /^[\w-]{1,40}$/.test(s.id) ? s.id : newId(),
      name,
      description: typeof s.description === 'string' ? s.description.trim().slice(0, SKILL_DESC_MAX) : '',
      formula: rolls[0].formula,
      rolls: simple ? [] : rolls
    }
  };
}

// Liste complète (création de personnage, fiche PNJ de l'éditeur) : les compétences invalides sont
// écartées (le client valide déjà les formules avec le même code), les ids en double sont refaits.
function sanitizeSkills(skills) {
  if (!Array.isArray(skills)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of skills) {
    const { skill } = sanitizeSkill(raw);
    if (!skill) continue;
    if (seen.has(skill.id)) skill.id = newId();
    seen.add(skill.id);
    out.push(skill);
    if (out.length >= MAX_SKILLS) break;
  }
  return out;
}

// Charge un PJ si `userId` peut gérer ses compétences : son joueur, ou le MJ de l'aventure.
async function loadSkillOwner(roleplayId, userId, characterId) {
  const character = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId }).catch(() => null);
  if (!character) return null;
  if (character.player.toString() === String(userId)) return character;
  return (await getOwnedAdventure(roleplayId, userId)) ? character : null;
}

// Les compétences d'avant les formules reçoivent la leur au premier enregistrement.
function normalizedSkills(character) {
  return (character.skills || []).map(s => ({
    id: s.id, name: s.name, description: s.description || '', formula: skillFormula(s),
    rolls: (s.rolls || []).map(r => ({ name: r.name || '', formula: r.formula })),
    effectId: s.effectId || null
  }));
}

async function addCharacterSkill(roleplayId, userId, characterId, data) {
  const character = await loadSkillOwner(roleplayId, userId, characterId);
  if (!character) return null;
  const skills = normalizedSkills(character);
  if (skills.length >= MAX_SKILLS) return { error: `${MAX_SKILLS} compétences au plus par personnage.` };
  const { skill, error } = sanitizeSkill({ ...data, id: undefined });
  if (error) return { error };
  if (skill.effectId && !(character.effects || []).some(e => e.id === skill.effectId)) skill.effectId = null;
  skills.push(skill);
  character.skills = skills;
  await character.save();
  return { entity: character.toJSON(), skill };
}

async function updateCharacterSkill(roleplayId, userId, characterId, skillId, data) {
  const character = await loadSkillOwner(roleplayId, userId, characterId);
  if (!character) return null;
  const skills = normalizedSkills(character);
  const index = skills.findIndex(s => s.id === skillId);
  if (index === -1) return null;
  // Une formule seule remplace aussi les jets précédents.
  const jets = data.formula !== undefined && data.rolls === undefined ? { rolls: [] } : {};
  const { skill, error } = sanitizeSkill({ ...skills[index], ...data, ...jets, id: skillId });
  if (error) return { error };
  if (skill.effectId && !(character.effects || []).some(e => e.id === skill.effectId)) skill.effectId = null;
  skills[index] = skill;
  character.skills = skills;
  await character.save();
  return { entity: character.toJSON(), skill };
}

// ─── Effets visuels d'un PJ (public/js/effets.js) : le joueur du personnage ou le MJ ──────
function plainEffects(character) {
  return (character.effects || []).map(e => ({
    id: e.id, name: e.name, shape: e.shape, theme: e.theme, color: e.color, size: e.size,
    imageMediaId: e.imageMediaId || null, imageVideo: !!e.imageVideo, imageMode: e.imageMode || 'fly', imageAngle: e.imageAngle || 0, imageSize: e.imageSize || 1
  }));
}

// Un effet lié à une compétence doit appartenir au même personnage.
function skillsWithOwnEffects(skills, effects) {
  const ids = new Set((effects || []).map(e => e.id));
  return skills.map(s => (s.effectId && !ids.has(s.effectId) ? { ...s, effectId: null } : s));
}

// Propriétaire d'effets : un PJ (son joueur ou le MJ) ou un PNJ (le MJ seul). `save(effects, retire)`
// enregistre la liste ; `retire` est l'id d'un effet supprimé, retiré aussi des compétences.
async function loadEffectOwner(roleplayId, userId, kind, id) {
  if (kind === 'npc') {
    const doc = await getOwnedAdventure(roleplayId, userId);
    const npc = doc && (doc.npcs || []).find(n => n.id === id);
    if (!npc) return null;
    return {
      id: String(id),
      effects: () => plainEffects(npc),
      async save(effects, retire) {
        npc.effects = effects;
        if (retire) {
          const sans = (list) => (list || []).map(s => (s.effectId === retire ? { ...s, effectId: null } : s));
          npc.visibleSkills = sans(npc.visibleSkills);
          npc.hiddenSkills = sans(npc.hiddenSkills);
        }
        doc.markModified('npcs');
        await doc.save();
      },
      entity: () => ({ ...npc })
    };
  }
  const character = await loadSkillOwner(roleplayId, userId, id);
  if (!character) return null;
  return {
    id: String(character._id),
    effects: () => plainEffects(character),
    async save(effects, retire) {
      character.effects = effects;
      if (retire) character.skills = normalizedSkills(character).map(s => (s.effectId === retire ? { ...s, effectId: null } : s));
      await character.save();
    },
    entity: () => character.toJSON()
  };
}

// L'image d'un effet doit être une image d'effet envoyée pour ce personnage dans cette aventure.
async function checkEffectImage(roleplayId, characterId, effect) {
  if (!effect.imageMediaId) return { ...effect, imageVideo: false };
  const media = await Media.findOne({ _id: effect.imageMediaId, roleplay: roleplayId, kind: 'effect', entityId: String(characterId) }).catch(() => null);
  if (media) return { ...effect, imageVideo: String(media.mimeType).startsWith('video/') };
  if (effect.shape === 'none') return { error: 'L\'image de l\'effet est introuvable : choisissez-en une autre.' };
  return { ...effect, imageMediaId: null, imageVideo: false };
}

// Supprime les images d'effet du personnage qu'aucun effet n'utilise plus. Une image envoyée depuis
// moins d'une heure est gardée : son formulaire n'est peut-être pas encore enregistré.
// Efface les images d'effet que plus aucun effet n'utilise. Sans `onlyIds` : seulement celles de plus
// d'une heure (une image tout juste envoyée attend que son formulaire soit enregistré). Avec `onlyIds` :
// exactement ces images-là, quel que soit leur âge (l'image d'un effet modifié ou supprimé).
async function purgeEffectImages(roleplayId, characterId, effects, onlyIds = null) {
  const used = new Set(effects.map(e => e.imageMediaId).filter(Boolean));
  const filter = { roleplay: roleplayId, kind: 'effect', entityId: String(characterId) };
  if (onlyIds === 'all') { /* toutes : le propriétaire n'existe plus */ }
  else if (onlyIds) filter._id = { $in: onlyIds.filter(id => /^[a-f0-9]{24}$/i.test(String(id))) };
  else filter.createdAt = { $lt: new Date(Date.now() - 60 * 60 * 1000) };
  const docs = await Media.find(filter).catch(() => []);
  for (const doc of docs) {
    if (used.has(String(doc._id))) continue;
    await Media.deleteOne({ _id: doc._id });
    fs.unlink(path.join(UPLOAD_ROOT, roleplayId, doc.filename), () => {});
  }
}

async function addEffectImageFor(roleplayId, userId, kind, id, file) {
  const discard = () => fs.unlink(file.path || path.join(UPLOAD_ROOT, roleplayId, file.filename), () => {});
  const owner = await loadEffectOwner(roleplayId, userId, kind, id);
  if (!owner) { discard(); return null; }
  const video = String(file.mimetype).startsWith('video/');
  if (!video && file.size > EFFECT_LIMITS.image) { discard(); return { error: 'Image trop lourde : 3 Mo au plus (8 Mo pour une animation WebM).' }; }
  await purgeEffectImages(roleplayId, owner.id, owner.effects());
  const count = await Media.countDocuments({ roleplay: roleplayId, kind: 'effect', entityId: owner.id });
  if (count >= Effets.MAX_EFFECTS + 10) { discard(); return { error: 'Trop d\'images d\'effet pour ce personnage : supprimez des effets d\'abord.' }; }
  const media = await Media.create({
    roleplay: roleplayId, owner: userId, kind: 'effect', entityId: owner.id,
    originalName: file.originalname, filename: file.filename, mimeType: file.mimetype, size: file.size
  });
  return { mediaId: media._id.toString(), video };
}

async function addEffectFor(roleplayId, userId, kind, id, data) {
  const owner = await loadEffectOwner(roleplayId, userId, kind, id);
  if (!owner) return null;
  const effects = owner.effects();
  if (effects.length >= Effets.MAX_EFFECTS) return { error: `${Effets.MAX_EFFECTS} effets au plus par personnage.` };
  const clean = Effets.sanitize({ ...data, id: undefined }, newId);
  if (clean.error) return { error: clean.error };
  const effect = await checkEffectImage(roleplayId, owner.id, clean.effect);
  if (effect.error) return { error: effect.error };
  effects.push(effect);
  await owner.save(effects);
  return { entity: owner.entity(), effect };
}

async function updateEffectFor(roleplayId, userId, kind, id, effectId, data) {
  const owner = await loadEffectOwner(roleplayId, userId, kind, id);
  if (!owner) return null;
  const effects = owner.effects();
  const index = effects.findIndex(e => e.id === effectId);
  if (index === -1) return null;
  const clean = Effets.sanitize({ ...effects[index], ...data, id: effectId }, newId);
  if (clean.error) return { error: clean.error };
  const effect = await checkEffectImage(roleplayId, owner.id, clean.effect);
  if (effect.error) return { error: effect.error };
  const ancienne = effects[index].imageMediaId;
  effects[index] = effect;
  await owner.save(effects);
  if (ancienne && ancienne !== effect.imageMediaId) await purgeEffectImages(roleplayId, owner.id, effects, [ancienne]).catch(() => {});
  return { entity: owner.entity(), effect };
}

// Supprimer un effet le retire aussi des compétences qui l'utilisaient.
async function deleteEffectFor(roleplayId, userId, kind, id, effectId) {
  const owner = await loadEffectOwner(roleplayId, userId, kind, id);
  if (!owner) return null;
  const effects = owner.effects();
  const remaining = effects.filter(e => e.id !== effectId);
  if (remaining.length === effects.length) return null;
  await owner.save(remaining, effectId);
  const imageSupprimee = effects.find(e => e.id === effectId)?.imageMediaId;
  if (imageSupprimee) await purgeEffectImages(roleplayId, owner.id, remaining, [imageSupprimee]).catch(() => {});
  return { entity: owner.entity() };
}

const addEffectImage = (rp, user, characterId, file) => addEffectImageFor(rp, user, 'character', characterId, file);
const addCharacterEffect = (rp, user, characterId, data) => addEffectFor(rp, user, 'character', characterId, data);
const updateCharacterEffect = (rp, user, characterId, effectId, data) => updateEffectFor(rp, user, 'character', characterId, effectId, data);
const deleteCharacterEffect = (rp, user, characterId, effectId) => deleteEffectFor(rp, user, 'character', characterId, effectId);

// ─── Inventaire, histoire et notes modifiés depuis la fiche ──────
// L'inventaire (objets en texte libre) se modifie par opérations, chacune vérifiée contre l'objet
// attendu : si le joueur et le MJ touchent la liste en même temps, la seconde opération est refusée
// au lieu d'écraser la première. Les documents déposés par le MJ ne sont pas concernés.
const MAX_INVENTORY = 100;
const ITEM_MAX = 200;
const BACKSTORY_MAX = 5000;
const NOTES_MAX = 10000;

function cleanItem(text) {
  return typeof text === 'string' ? text.trim().replace(/\s+/g, ' ').slice(0, ITEM_MAX) : '';
}

async function editCharacterInventory(roleplayId, userId, characterId, op) {
  const character = await loadSkillOwner(roleplayId, userId, characterId);
  if (!character) return null;
  const items = [...(character.inventory || [])];
  const index = Number.isInteger(op?.index) ? op.index : -1;
  const conflit = { error: 'L\'inventaire vient d\'être modifié par ailleurs : vérifiez la liste et recommencez.', conflict: true };
  const verifier = () => index >= 0 && index < items.length && items[index] === op.expected;
  switch (op?.op) {
    case 'add': {
      const text = cleanItem(op.text);
      if (!text) return { error: 'Nommez l\'objet.' };
      if (items.length >= MAX_INVENTORY) return { error: `${MAX_INVENTORY} objets au plus.` };
      items.push(text);
      break;
    }
    case 'rename': {
      const text = cleanItem(op.text);
      if (!text) return { error: 'Nommez l\'objet.' };
      if (!verifier()) return conflit;
      items[index] = text;
      break;
    }
    case 'remove':
      if (!verifier()) return conflit;
      items.splice(index, 1);
      break;
    case 'move': {
      const to = Number.isInteger(op.to) ? op.to : -1;
      if (!verifier() || to < 0 || to >= items.length) return conflit;
      const [item] = items.splice(index, 1);
      items.splice(to, 0, item);
      break;
    }
    default:
      return { error: 'Opération inconnue.' };
  }
  character.inventory = items;
  await character.save();
  return { entity: character.toJSON() };
}

// Histoire et notes : écrites par le joueur du personnage seulement (le MJ les lit).
async function updateCharacterWriting(roleplayId, userId, characterId, data) {
  const character = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId, player: userId }).catch(() => null);
  if (!character) return null;
  if (typeof data?.backstory === 'string') character.backstory = data.backstory.slice(0, BACKSTORY_MAX);
  if (typeof data?.playerNotes === 'string') character.playerNotes = data.playerNotes.slice(0, NOTES_MAX);
  await character.save();
  return { entity: character.toJSON() };
}

async function deleteCharacterSkill(roleplayId, userId, characterId, skillId) {
  const character = await loadSkillOwner(roleplayId, userId, characterId);
  if (!character) return null;
  const skills = normalizedSkills(character);
  const remaining = skills.filter(s => s.id !== skillId);
  if (remaining.length === skills.length) return null;
  character.skills = remaining;
  await character.save();
  return { entity: character.toJSON() };
}

// Un joueur peut avoir plusieurs personnages sur une même aventure — toujours retourné en liste.
async function listCharactersForPlayer(roleplayId, playerId) {
  const docs = await AdventureCharacter.find({ roleplay: roleplayId, player: playerId }).catch(() => []);
  return docs.map(d => d.toJSON());
}

async function createCharacter(roleplayId, playerId, data) {
  const rp = await Roleplay.findOne({ _id: roleplayId, type: 'aventure' }).catch(() => null);
  if (!rp) return { error: 'not_found' };

  const { error: validationError, stats } = sanitizeAndValidateStats(data.stats, rp.statDefinitions, rp.pointBudget);
  if (validationError) return { error: 'invalid_stats', message: validationError };

  const doc = await AdventureCharacter.create({
    roleplay: roleplayId,
    player: playerId,
    name: data.name,
    icon: (data.icon || '').trim().slice(0, 4),
    tokenColor: sanitizeTokenColor(data.tokenColor),
    backstory: data.backstory || '',
    skills: sanitizeSkills(data.skills),
    stats
  });
  return { character: doc.toJSON() };
}

async function updateCharacterProfile(roleplayId, playerId, characterId, data) {
  const doc = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId, player: playerId }).catch(() => null);
  if (!doc) return null;
  if (data.name !== undefined) doc.name = data.name;
  if (data.icon !== undefined) doc.icon = (data.icon || '').trim().slice(0, 4);
  if (data.tokenColor !== undefined) doc.tokenColor = sanitizeTokenColor(data.tokenColor);
  if (data.backstory !== undefined) doc.backstory = data.backstory;
  if (data.skills !== undefined) doc.skills = sanitizeSkills(data.skills);
  await doc.save();
  return doc.toJSON();
}

// Vue "Gestion de mes personnages" (dashboard) : tous les personnages du joueur, toutes aventures
// confondues, avec de quoi les relier (nom/couleur/lien d'invitation de l'aventure).
async function listCharactersAcrossAdventures(userId) {
  const docs = await AdventureCharacter.find({ player: userId }).populate('roleplay', 'name themeColor inviteCode').catch(() => []);
  return docs
    .filter(c => c.roleplay && c.roleplay.inviteCode)
    .map(c => ({
      id: c._id.toString(),
      name: c.name,
      icon: c.icon,
      tokenMediaId: c.tokenMediaId,
      backstory: c.backstory,
      roleplayId: c.roleplay._id.toString(),
      roleplayName: c.roleplay.name,
      roleplayThemeColor: c.roleplay.themeColor,
      roleplayInviteCode: c.roleplay.inviteCode
    }));
}

// ─── Vue MJ sur les personnages (toutes, hors budget) ────
async function listCharacters(roleplayId, ownerId) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const chars = await AdventureCharacter.find({ roleplay: roleplayId }).populate('player', 'username');
  return chars.map(c => {
    const json = c.toJSON();
    json.playerUsername = c.player?.username;
    return json;
  });
}

async function updateCharacterStatsById(roleplayId, characterId, stats, statModifiers) {
  const doc = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId }).catch(() => null);
  if (!doc) return null;
  const rp = await Roleplay.findById(roleplayId).select('statDefinitions').catch(() => null);
  const keys = rp ? rp.statDefinitions.map(d => d.key) : Object.keys(stats || {});
  if (!doc.stats) doc.stats = {};
  if (!doc.statModifiers) doc.statModifiers = {};
  for (const key of keys) {
    if (stats[key] !== undefined) doc.stats[key] = Math.min(99, Math.max(0, parseInt(stats[key]) || 0));
    if (statModifiers?.[key] !== undefined) doc.statModifiers[key] = Math.min(99, Math.max(-99, parseInt(statModifiers[key]) || 0));
  }
  doc.markModified('stats');
  doc.markModified('statModifiers');
  await doc.save();
  return doc.toJSON();
}

async function updateCharacterInventoryById(roleplayId, characterId, inventory) {
  const doc = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId }).catch(() => null);
  if (!doc) return null;
  doc.inventory = Array.isArray(inventory) ? inventory.map(String) : [];
  await doc.save();
  return doc.toJSON();
}

async function updateCharacterSkillsById(roleplayId, characterId, skills) {
  const doc = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId }).catch(() => null);
  if (!doc) return null;
  doc.skills = sanitizeSkills(skills);
  await doc.save();
  return doc.toJSON();
}

// `documentMediaId`/`documentName` facultatifs (voir models/Media.js kind:'document') — une entrée
// de journal MJ peut porter un document texte attaché, avec ou sans texte d'accompagnement.
async function appendJournalEntry(roleplayId, characterId, text, authorRole, documentMediaId, documentName) {
  const doc = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId }).catch(() => null);
  if (!doc) return null;
  const entry = {
    id: newId(), text: text || '', authorRole, createdAt: new Date(),
    documentMediaId: documentMediaId || null,
    documentName: documentMediaId ? (documentName || 'Document').slice(0, 120) : ''
  };
  doc.journal.push(entry);
  await doc.save();
  return doc.toJSON();
}

// ─── Documents texte de l'inventaire (distincts des objets en texte libre) ──────
async function addInventoryDocument(roleplayId, characterId, mediaId, name) {
  const doc = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId }).catch(() => null);
  if (!doc) return null;
  doc.inventoryDocuments.push({ id: newId(), mediaId, name: (name || 'Document').slice(0, 120) });
  await doc.save();
  return doc.toJSON();
}

async function removeInventoryDocument(roleplayId, characterId, docId) {
  const doc = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId }).catch(() => null);
  if (!doc) return null;
  doc.inventoryDocuments = doc.inventoryDocuments.filter(d => d.id !== docId);
  await doc.save();
  return doc.toJSON();
}

async function getCharacterById(roleplayId, characterId) {
  const doc = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId }).catch(() => null);
  if (!doc) return null;
  return doc.toJSON();
}

// Résout un pseudo de compte joueur (pas un nom de personnage) vers son premier personnage sur
// cette aventure — utilisé par la commande "/mp NomDuJoueur message" du MJ dans le journal global.
async function findCharacterByPlayerUsername(roleplayId, username) {
  if (!username) return null;
  const docs = await AdventureCharacter.find({ roleplay: roleplayId }).populate('player', 'username').catch(() => []);
  const match = docs.find(d => d.player?.username?.toLowerCase() === username.toLowerCase());
  return match ? match.toJSON() : null;
}

// ─── Messagerie privée (persistée, source de vérité = Mongo) ────
async function appendPrivateMessage(roleplayId, characterId, text, from) {
  const doc = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId }).catch(() => null);
  if (!doc) return null;
  const msg = { id: newId(), text, from, createdAt: new Date() };
  doc.messages.push(msg);
  await doc.save();
  return doc.toJSON();
}

// ─── Galerie d'images d'un personnage (PJ ou PNJ) ──────────
// Chaque personnage a plusieurs images nommées (ex : « Normal », « Blessé », « Loup-garou ») et une
// seule active, `tokenMediaId`, qui sert partout : jeton sur toutes les scènes, initiative, fiche,
// nouveaux messages du chat. Une image est identifiée par l'id de son média.
// Droits : le joueur qui possède le PJ et le MJ de l'aventure gèrent la galerie d'un PJ ; seul le MJ
// gère celle d'un PNJ.
const MAX_TOKEN_IMAGES = 12;
const TOKEN_IMAGE_NAME_MAX = 40;

function cleanImageName(name, fallback) {
  const n = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ').slice(0, TOKEN_IMAGE_NAME_MAX) : '';
  return n || fallback;
}

// Nom par défaut : le nom du fichier sans extension.
function imageNameFromFile(file) {
  return cleanImageName(String(file.originalname || '').replace(/\.[^.]+$/, ''), 'Image');
}

// Galerie d'un personnage. Un personnage d'avant les galeries n'a qu'un tokenMediaId : il devient
// sa première image, pour que rien ne disparaisse.
function tokenImagesOf(entity) {
  const images = Array.isArray(entity.tokenImages) ? entity.tokenImages.filter(i => i && i.mediaId) : [];
  if (!images.length && entity.tokenMediaId) return [{ mediaId: entity.tokenMediaId, name: 'Image' }];
  return images.map(i => ({ mediaId: String(i.mediaId), name: cleanImageName(i.name, 'Image') }));
}

// Charge le personnage visé si `userId` a le droit de gérer sa galerie. Renvoie de quoi le lire et
// l'enregistrer, quel que soit son type (document AdventureCharacter, ou entrée de Roleplay.npcs).
async function loadImageOwner(roleplayId, userId, kind, entityId) {
  if (kind === 'npc') {
    const doc = await getOwnedAdventure(roleplayId, userId);
    const npc = doc && doc.npcs.find(n => n.id === entityId);
    if (!npc) return null;
    return {
      entity: npc,
      save: async () => { doc.markModified('npcs'); await doc.save(); },
      view: () => npc
    };
  }
  if (kind !== 'character') return null;
  const character = await AdventureCharacter.findOne({ _id: entityId, roleplay: roleplayId }).catch(() => null);
  if (!character) return null;
  const isPlayer = character.player.toString() === String(userId);
  const isGm = !isPlayer && !!(await getOwnedAdventure(roleplayId, userId));
  if (!isPlayer && !isGm) return null;
  return { entity: character, save: () => character.save(), view: () => character.toJSON() };
}

function removeMediaFile(roleplayId, media) {
  fs.unlink(path.join(UPLOAD_ROOT, roleplayId, media.filename), () => {});
  return Media.deleteOne({ _id: media._id });
}

// Ajoute une image (fichier déjà écrit par multer) et la rend active. Le fichier est supprimé si
// l'ajout est refusé, pour ne pas laisser d'orphelin sur le disque.
async function addTokenImage(roleplayId, userId, kind, entityId, file, name) {
  const discard = () => fs.unlink(file.path || path.join(UPLOAD_ROOT, roleplayId, file.filename), () => {});
  const owner = await loadImageOwner(roleplayId, userId, kind, entityId);
  if (!owner) { discard(); return null; }
  const images = tokenImagesOf(owner.entity);
  if (images.length >= MAX_TOKEN_IMAGES) { discard(); return { error: 'limit', max: MAX_TOKEN_IMAGES }; }

  const media = await Media.create({
    roleplay: roleplayId,
    owner: userId,
    kind: 'token',
    originalName: file.originalname,
    filename: file.filename,
    mimeType: file.mimetype,
    size: file.size
  });
  const mediaId = media._id.toString();
  images.push({ mediaId, name: cleanImageName(name, imageNameFromFile(file)) });
  owner.entity.tokenImages = images;
  owner.entity.tokenMediaId = mediaId;
  await owner.save();
  return { entity: owner.view() };
}

async function renameTokenImage(roleplayId, userId, kind, entityId, mediaId, name) {
  const owner = await loadImageOwner(roleplayId, userId, kind, entityId);
  if (!owner) return null;
  const images = tokenImagesOf(owner.entity);
  const image = images.find(i => i.mediaId === mediaId);
  if (!image) return null;
  image.name = cleanImageName(name, image.name);
  owner.entity.tokenImages = images;
  await owner.save();
  return { entity: owner.view() };
}

async function activateTokenImage(roleplayId, userId, kind, entityId, mediaId) {
  const owner = await loadImageOwner(roleplayId, userId, kind, entityId);
  if (!owner) return null;
  const images = tokenImagesOf(owner.entity);
  if (!images.some(i => i.mediaId === mediaId)) return null;
  owner.entity.tokenImages = images;
  owner.entity.tokenMediaId = mediaId;
  await owner.save();
  return { entity: owner.view() };
}

// Supprime une image et son fichier. Si c'était l'image active, la première restante prend le relais
// (ou l'initiale sur la couleur du jeton s'il n'en reste aucune).
async function deleteTokenImage(roleplayId, userId, kind, entityId, mediaId) {
  const owner = await loadImageOwner(roleplayId, userId, kind, entityId);
  if (!owner) return null;
  const images = tokenImagesOf(owner.entity);
  const remaining = images.filter(i => i.mediaId !== mediaId);
  if (remaining.length === images.length) return null;
  owner.entity.tokenImages = remaining;
  if (owner.entity.tokenMediaId === mediaId) owner.entity.tokenMediaId = remaining[0]?.mediaId || null;
  await owner.save();
  const media = await Media.findOne({ _id: mediaId, roleplay: roleplayId, kind: 'token' }).catch(() => null);
  if (media) await removeMediaFile(roleplayId, media);
  return { entity: owner.view() };
}

async function listPartyMembers(roleplayId) {
  const chars = await AdventureCharacter.find({ roleplay: roleplayId }).select('name icon tokenMediaId tokenColor ko');
  return chars.map(c => ({ id: c._id.toString(), name: c.name, icon: c.icon, tokenMediaId: c.tokenMediaId, tokenColor: c.tokenColor, ko: !!c.ko }));
}

// Vue publique des PNJ (nom/icône/token) — sans stats/compétences/notes MJ — envoyée aux joueurs
// pour qu'ils voient les tokens des PNJ sur la carte sans révéler leurs infos.
async function listNpcRoster(roleplayId) {
  const doc = await Roleplay.findById(roleplayId).select('npcs').catch(() => null);
  if (!doc) return [];
  return (doc.npcs || []).map(n => ({ id: n.id, name: n.name, icon: n.icon, tokenMediaId: n.tokenMediaId || null, tokenColor: n.tokenColor || '#c9a227', ko: !!n.ko }));
}

// ─── Marqueur KO/mort sur un token — bascule en un clic, réservé au MJ ──────
async function setCharacterKo(roleplayId, ownerId, characterId, ko) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const character = await AdventureCharacter.findOne({ _id: characterId, roleplay: roleplayId });
  if (!character) return null;
  character.ko = !!ko;
  await character.save();
  return character.toJSON();
}

async function setNpcKo(roleplayId, ownerId, npcId, ko) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const npc = doc.npcs.find(n => n.id === npcId);
  if (!npc) return null;
  npc.ko = !!ko;
  doc.markModified('npcs');
  await doc.save();
  return npc;
}

// ─── Scènes : instances de cartes, chacune avec son placement ───────────────
// Une scène pointe vers une image de carte mais porte ses PROPRES tokens, brouillard et grille
// (voir models/Scene.js) : la même image peut servir à plusieurs scènes indépendantes. Le MJ les
// ouvre en onglets ; la séance pointe vers celle que voient les joueurs (seance.liveSceneId).
const MAX_SCENE_NAME = 80;

function sanitizeSceneName(name) {
  return String(name || '').replace(/\s+/g, ' ').trim().slice(0, MAX_SCENE_NAME);
}

// Nom par défaut : celui de l'image (sans extension), suffixé « (2) », « (3) »… si d'autres scènes
// utilisent déjà cette image — pour distinguer les onglets d'un coup d'œil.
function defaultSceneName(originalName, alreadyUsed) {
  const base = sanitizeSceneName(String(originalName || 'Carte').replace(/\.[a-z0-9]{2,5}$/i, '')) || 'Carte';
  return alreadyUsed > 0 ? sanitizeSceneName(`${base} (${alreadyUsed + 1})`) : base;
}

async function nextSceneOrder(roleplayId) {
  const last = await Scene.findOne({ roleplay: roleplayId, archived: false }).sort({ order: -1 }).select('order');
  return last ? last.order + 1 : 0;
}

// Toutes les scènes de l'aventure, ouvertes puis fermées. Pour le MJ uniquement (contient tout le
// placement, y compris les PNJ et décors cachés dans le brouillard).
async function listScenes(roleplayId) {
  const scenes = await Scene.find({ roleplay: roleplayId }).sort({ archived: 1, order: 1, createdAt: 1 }).catch(() => []);
  return scenes.map(s => ({ ...s.toJSON(), lights: sceneLights(s), exploredByPlayer: exploredByPlayer(s) }));
}

async function getScene(roleplayId, sceneId) {
  if (!sceneId) return null;
  return Scene.findOne({ _id: sceneId, roleplay: roleplayId }).catch(() => null);
}

async function createScene(roleplayId, ownerId, mapMediaId) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const media = await Media.findOne({ _id: mapMediaId, roleplay: roleplayId, kind: 'map' }).catch(() => null);
  if (!media) return null;
  const alreadyUsed = await Scene.countDocuments({ roleplay: roleplayId, mapMediaId: media._id.toString() });
  // Carte importée d'un fichier Universal VTT : la scène part avec ses murs, ses portes, sa grille et
  // ses lumières, en lumière dynamique s'il y a des murs.
  const data = media.mapData || null;
  const walls = (data?.walls || []).slice(0, MAX_WALLS).map(w => ({
    id: `w_${randomBytes(5).toString('hex')}`, x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2,
    type: Visibilite.TYPES.includes(w.type) ? w.type : 'wall', open: w.type === 'door' && !!w.open, locked: false
  }));
  const scene = await Scene.create({
    roleplay: roleplayId,
    mapMediaId: media._id.toString(),
    name: defaultSceneName(media.originalName, alreadyUsed),
    order: await nextSceneOrder(roleplayId),
    ...(data ? {
      walls,
      lighting: { mode: walls.length ? 'dynamic' : 'fog', explorer: true },
      gridSize: Math.min(60, Math.max(5, Math.round(data.gridColumns) || 20)),
      mapAspect: Number(data.aspect) > 0.05 && Number(data.aspect) < 20 ? Math.round(data.aspect * 10000) / 10000 : 0,
      lights: (Array.isArray(data.lights) ? data.lights : []).map(l => normalizeLight(l, Math.round(data.gridColumns) || 20)).filter(Boolean)
    } : {})
  });
  return scene.toJSON();
}

async function renameScene(roleplayId, ownerId, sceneId, name) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const safe = sanitizeSceneName(name);
  if (!safe) return null;
  const scene = await getScene(roleplayId, sceneId);
  if (!scene) return null;
  scene.name = safe;
  await scene.save();
  return scene.toJSON();
}

// Fermer un onglet ARCHIVE la scène (rien n'est perdu) ; la rouvrir la replace au bout de la barre.
async function setSceneArchived(roleplayId, ownerId, sceneId, archived) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  const scene = await getScene(roleplayId, sceneId);
  if (!scene) return null;
  if (!archived && scene.archived) scene.order = await nextSceneOrder(roleplayId);
  scene.archived = !!archived;
  await scene.save();
  return scene.toJSON();
}

// Suppression définitive — réservée aux scènes déjà fermées (vérifié ici, pas seulement côté client).
async function deleteScene(roleplayId, ownerId, sceneId) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return false;
  const result = await Scene.deleteOne({ _id: sceneId, roleplay: roleplayId, archived: true }).catch(() => ({ deletedCount: 0 }));
  return result.deletedCount > 0;
}

// Les fonctions de placement ci-dessous n'ont pas de contrôle de propriétaire : l'autorisation
// (MJ, ou joueur sur son propre personnage et sur la scène en direct uniquement) est faite par
// server.js avant l'appel.
// Deux déplacements simultanés sur la même scène (deux joueurs, ou un joueur et le MJ) : le second
// save() échoue sur un conflit de version. On relit la scène et on réessaie, sans faire tomber le serveur.
async function retryOnVersionError(fn) {
  for (let essai = 0; ; essai++) {
    try { return await fn(); } catch (err) {
      if (err?.name !== 'VersionError' || essai >= 3) { console.error('[scène] écriture abandonnée :', err.message); return null; }
    }
  }
}

function setTokenPosition(...args) { return retryOnVersionError(() => setTokenPositionOnce(...args)); }
function setTokenRotation(...args) { return retryOnVersionError(() => setTokenRotationOnce(...args)); }
function removeTokenPosition(...args) { return retryOnVersionError(() => removeTokenPositionOnce(...args)); }

async function setTokenPositionOnce(roleplayId, sceneId, characterId, x, y, kind, spriteMediaId) {
  const scene = await getScene(roleplayId, sceneId);
  if (!scene) return null;
  const safeX = Math.min(100, Math.max(0, Number(x) || 0));
  const safeY = Math.min(100, Math.max(0, Number(y) || 0));
  const safeKind = ['npc', 'sprite'].includes(kind) ? kind : 'character';
  const existing = scene.tokenPositions.find(p => p.characterId === characterId);
  if (existing) {
    existing.x = safeX; existing.y = safeY; existing.kind = safeKind;
    if (safeKind === 'sprite' && spriteMediaId) existing.spriteMediaId = spriteMediaId;
  } else {
    const entry = { characterId, kind: safeKind, x: safeX, y: safeY, rotation: 0 };
    if (safeKind === 'sprite') entry.spriteMediaId = spriteMediaId || null;
    scene.tokenPositions.push(entry);
  }
  scene.markModified('tokenPositions');
  await scene.save();
  return scene.tokenPositions;
}

async function setTokenRotationOnce(roleplayId, sceneId, characterId, rotation) {
  const scene = await getScene(roleplayId, sceneId);
  if (!scene) return null;
  const existing = scene.tokenPositions.find(p => p.characterId === characterId);
  if (!existing) return null;
  existing.rotation = ((Number(rotation) || 0) % 360 + 360) % 360;
  scene.markModified('tokenPositions');
  await scene.save();
  return scene.tokenPositions;
}

async function removeTokenPositionOnce(roleplayId, sceneId, characterId) {
  const scene = await getScene(roleplayId, sceneId);
  if (!scene) return null;
  const before = scene.tokenPositions.length;
  scene.tokenPositions = scene.tokenPositions.filter(p => p.characterId !== characterId);
  if (scene.tokenPositions.length === before) return scene.tokenPositions;
  scene.markModified('tokenPositions');
  await scene.save();
  return scene.tokenPositions;
}

// ─── Brouillard de guerre (par scène) ───────────────────────────────────────
// Grille FIXE et propre au brouillard (voir FOG_GRID_COLUMNS côté client), totalement indépendante
// de la grille tactique des tokens — redimensionner celle-ci n'affecte donc jamais le brouillard.
// On stocke uniquement les cases révélées (voir models/Scene.js) — masquer/révéler une case ou une
// zone se ramène donc à ajouter/retirer des clés "col,row" d'un Set, jamais à énumérer tout ce qui
// doit rester masqué.
function toFogState(scene) {
  return { enabled: !!scene.fog?.enabled, revealedCells: scene.fog?.revealedCells || [] };
}

async function getOwnedScene(roleplayId, ownerId, sceneId) {
  const doc = await getOwnedAdventure(roleplayId, ownerId);
  if (!doc) return null;
  return getScene(roleplayId, sceneId);
}

async function setFogEnabled(roleplayId, ownerId, sceneId, enabled) {
  const scene = await getOwnedScene(roleplayId, ownerId, sceneId);
  if (!scene) return null;
  scene.fog.enabled = !!enabled;
  scene.markModified('fog');
  await scene.save();
  return toFogState(scene);
}

async function setFogCells(roleplayId, ownerId, sceneId, cells, revealed) {
  const scene = await getOwnedScene(roleplayId, ownerId, sceneId);
  if (!scene) return null;
  const set = new Set(scene.fog.revealedCells);
  for (const cell of (cells || []).slice(0, 5000)) {
    const col = parseInt(cell?.col), row = parseInt(cell?.row);
    if (!Number.isInteger(col) || !Number.isInteger(row) || col < 0 || row < 0) continue;
    const key = `${col},${row}`;
    if (revealed) set.add(key); else set.delete(key);
  }
  scene.fog.revealedCells = [...set];
  scene.markModified('fog');
  await scene.save();
  return toFogState(scene);
}

async function resetFog(roleplayId, ownerId, sceneId) {
  const scene = await getOwnedScene(roleplayId, ownerId, sceneId);
  if (!scene) return null;
  scene.fog.revealedCells = [];
  scene.markModified('fog');
  await scene.save();
  return toFogState(scene);
}

// Révélation automatique par proximité (le joueur "découvre" en approchant son personnage) — un
// rayon circulaire de cases autour de (col,row) est ajouté aux cases révélées. Retourne null si le
// brouillard n'est pas actif sur cette scène ou si rien de nouveau n'a été révélé (évite de
// rediffuser un état identique à chaque petit mouvement).
async function autoRevealFog(roleplayId, sceneId, col, row, radius) {
  const scene = await getScene(roleplayId, sceneId);
  if (!scene || !scene.fog.enabled) return null;
  const set = new Set(scene.fog.revealedCells);
  let changed = false;
  const r2 = radius * radius + 0.5;
  for (let dc = -radius; dc <= radius; dc++) {
    for (let dr = -radius; dr <= radius; dr++) {
      if (dc * dc + dr * dr > r2) continue;
      const c = col + dc, r = row + dr;
      if (c < 0 || r < 0) continue;
      const key = `${c},${r}`;
      if (!set.has(key)) { set.add(key); changed = true; }
    }
  }
  if (!changed) return null;
  scene.fog.revealedCells = [...set];
  scene.markModified('fog');
  await scene.save();
  return toFogState(scene);
}

// Nombre de colonnes de la grille tactique (carrée) de la scène — le MJ en règle la taille via un
// curseur, les tokens sont ensuite toujours affichés à la taille d'une case (calculée côté client).
async function setGridSize(roleplayId, ownerId, sceneId, gridSize) {
  const scene = await getOwnedScene(roleplayId, ownerId, sceneId);
  if (!scene) return null;
  scene.gridSize = Math.min(60, Math.max(5, parseInt(gridSize) || 20));
  await scene.save();
  return scene.gridSize;
}

// ─── Lumière dynamique (voir public/js/visibilite.js et models/Scene.js) ───
const MAX_WALLS = 1500;

function isDynamic(scene) { return scene?.lighting?.mode === 'dynamic'; }

const MAX_LIGHTS = 200;
const DEFAULT_VISION = 6;

function cleanCells(v, max = 60) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(Math.min(max, Math.max(0, n)) * 10) / 10 : null;
}
// Distance saisie par le MJ : un nombre de 0 à 60 cases, sinon null (refusée, jamais ramenée dans les bornes).
function strictCells(v) {
  if (v === null || v === '' || typeof v === 'boolean') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 60 ? Math.round(n * 10) / 10 : null;
}

// Une lumière au format courant { id, x, y, rayon (cases), couleur, ombres }. Accepte aussi le
// format importé d'Universal VTT (range en % de la largeur de l'image), converti avec la grille.
function normalizeLight(l, gridSize) {
  if (!l || typeof l !== 'object') return null;
  const x = cleanPercent(l.x), y = cleanPercent(l.y);
  if (x === null || y === null) return null;
  let rayon = cleanCells(l.rayon);
  if (rayon === null && Number.isFinite(Number(l.range))) rayon = cleanCells(Number(l.range) * (gridSize || 20) / 100);
  if (!rayon) return null;
  const couleur = /^#[0-9a-f]{6}$/i.test(l.couleur || '') ? l.couleur.toLowerCase()
    : /^#[0-9a-f]{6}$/i.test(l.color || '') ? l.color.toLowerCase() : '#ffd27a';
  const ombres = l.ombres !== undefined ? l.ombres !== false : l.shadows !== false;
  return { id: typeof l.id === 'string' && /^l_[0-9a-f]{10}$/.test(l.id) ? l.id : `l_${randomBytes(5).toString('hex')}`, x, y, rayon, couleur, ombres };
}
// Lumières de la scène, normalisées. Les anciennes lumières sans id en reçoivent un, stable tant
// qu'elles ne sont pas réécrites (dérivé de leur position) : la première modification les enregistre.
function sceneLights(scene) {
  return (scene?.lights || []).map((l, i) => {
    const n = normalizeLight(l, scene?.gridSize || 20);
    if (n && !(typeof l.id === 'string' && /^l_[0-9a-f]{10}$/.test(l.id))) n.id = `l_${(i + 1).toString(16).padStart(10, '0')}`;
    return n;
  }).filter(Boolean);
}

// Options de vision de la scène pour public/js/visibilite.js (nuit, distance par défaut, lumières).
function visionOptions(scene) {
  return {
    nuit: !!scene?.lighting?.night,
    colonnes: scene?.gridSize || 20,
    visionDefaut: cleanCells(scene?.lighting?.vision) ?? DEFAULT_VISION,
    lumieres: sceneLights(scene)
  };
}

// État de la lumière d'une scène, tel qu'envoyé au MJ et aux joueurs.
function toLightingState(scene) {
  return {
    mode: isDynamic(scene) ? 'dynamic' : 'fog',
    explorer: scene?.lighting?.explorer !== false,
    night: !!scene?.lighting?.night,
    vision: cleanCells(scene?.lighting?.vision) ?? DEFAULT_VISION,
    lights: sceneLights(scene),
    walls: (scene?.walls || []).map(w => ({ id: w.id, x1: w.x1, y1: w.y1, x2: w.x2, y2: w.y2, type: w.type, open: !!w.open, locked: !!w.locked })),
    explored: scene?.explored || [],
    aspect: scene?.mapAspect || 0
  };
}

function isShared(scene) { return scene?.lighting?.shared !== false; }

// Mémoire d'exploration de chaque joueur, en objet simple (id du joueur → cases).
function exploredByPlayer(scene) {
  const m = scene?.exploredByPlayer;
  if (!m) return {};
  return m instanceof Map ? Object.fromEntries(m) : { ...m };
}

// État de la lumière tel que le reçoit un spectateur : le MJ (viewer absent) reçoit aussi la mémoire de
// chaque joueur, pour son aperçu ; un joueur, en vision séparée, ne reçoit que la sienne.
// viewer : { userId, characterIds: Set } d'un joueur connecté.
function lightingStateFor(scene, viewer) {
  const state = { ...toLightingState(scene), shared: isShared(scene) };
  if (!viewer) return { ...state, exploredByPlayer: exploredByPlayer(scene) };
  if (!state.shared) state.explored = exploredByPlayer(scene)[String(viewer.userId)] || [];
  return state;
}

// Jetons de personnages joueurs qui servent d'yeux : tous ceux du groupe, ou seulement ceux de ids.
function pcObservers(scene, ids = null) {
  return (scene?.tokenPositions || []).filter(p => (p.kind || 'character') === 'character' && (!ids || ids.has(p.characterId)))
    .map(p => ({ x: p.x, y: p.y, vision: p.vision ?? null }));
}
// Personnages par lesquels voit ce spectateur : null = tout le groupe (vision partagée, ou le MJ).
function observerIds(scene, viewer) {
  return viewer && !isShared(scene) ? viewer.characterIds : null;
}

// Jetons tels que les joueurs ont le droit de les recevoir. En lumière dynamique, un PNJ qu'aucun
// jeton de personnage joueur ne voit n'est pas envoyé du tout : le joueur ne peut pas le retrouver
// dans le code de la page. Les décors restent toujours envoyés (le navigateur les cache dans le
// noir). Les personnages joueurs aussi, sauf en vision séparée : un joueur ne reçoit alors les jetons
// des autres joueurs que si ses propres personnages les voient.
function playerTokenPositions(scene, viewer = null) {
  const positions = (scene?.tokenPositions || []).map(p => (typeof p.toObject === 'function' ? p.toObject() : { ...p }));
  if (!isDynamic(scene)) return positions;
  const ids = observerIds(scene, viewer);
  const observers = pcObservers(scene, ids);
  const walls = scene.walls || [];
  const options = visionOptions(scene);
  return positions.filter(p => {
    const kind = p.kind || 'character';
    if (kind === 'sprite' || (kind === 'character' && (!ids || ids.has(p.characterId)))) return true;
    return Visibilite.vuParUnDes(observers, p, walls, scene.mapAspect, options);
  });
}

// Le PNJ characterId est-il vu sur cette scène, par le groupe ou (vision séparée) par ce joueur ?
function isNpcVisibleToPlayers(scene, characterId, viewer = null) {
  if (!isDynamic(scene)) return true;
  const p = (scene.tokenPositions || []).find(t => t.characterId === characterId);
  return !!p && Visibilite.vuParUnDes(pcObservers(scene, observerIds(scene, viewer)), p, scene.walls || [], scene.mapAspect, visionOptions(scene));
}

// Déplacement d'un jeton par un joueur : arrêté contre le premier mur, fenêtre ou porte fermée.
function limitPlayerMove(scene, characterId, x, y) {
  const to = { x: Math.min(100, Math.max(0, Number(x) || 0)), y: Math.min(100, Math.max(0, Number(y) || 0)) };
  if (!isDynamic(scene)) return { ...to, bloque: false };
  const from = (scene.tokenPositions || []).find(p => p.characterId === characterId);
  if (!from) return { ...to, bloque: false }; // premier placement : pas de trajet à vérifier
  return Visibilite.limiterDeplacement({ x: from.x, y: from.y }, to, scene.walls || [], scene.mapAspect);
}

// Les écritures de la lumière passent par des mises à jour atomiques (et non doc.save()) : un joueur
// qui bouge son jeton pendant que le MJ ouvre une porte écrit la même scène au même moment, et
// save() échouerait alors sur un conflit de version.
function sceneFilter(roleplayId, sceneId) { return { _id: sceneId, roleplay: roleplayId }; }
async function updateScene(roleplayId, sceneId, filter, update) {
  return Scene.findOneAndUpdate({ ...sceneFilter(roleplayId, sceneId), ...filter }, update, { new: true }).catch(() => null);
}

// Ajoute aux cases explorées celles que voient maintenant les personnages joueurs : la mémoire du
// groupe, et celle de chaque joueur (par les seuls jetons de ses personnages), dans les deux modes
// pour que le MJ puisse passer de l'un à l'autre sans rien perdre.
// Renvoie { scene, players: [ids des joueurs dont la mémoire a changé], shared: booléen } si quelque
// chose a changé, sinon null.
async function updateExplored(roleplayId, sceneId) {
  const scene = await getScene(roleplayId, sceneId);
  if (!scene || !isDynamic(scene) || scene.lighting.explorer === false) return null;
  const walls = scene.walls || [], options = visionOptions(scene);
  const add = {};
  const nouvelles = Visibilite.nouvellesCasesVues(pcObservers(scene), walls, scene.mapAspect, new Set(scene.explored || []), options);
  if (nouvelles.length) add.explored = { $each: nouvelles };
  // Jetons de personnages regroupés par joueur
  const pcIds = [...new Set((scene.tokenPositions || []).filter(p => (p.kind || 'character') === 'character').map(p => p.characterId))]
    .filter(id => /^[0-9a-f]{24}$/.test(id));
  const players = [];
  if (pcIds.length) {
    const owners = await AdventureCharacter.find({ roleplay: roleplayId, _id: { $in: pcIds } }).select('player').lean().catch(() => []);
    const byPlayer = new Map();
    for (const c of owners) {
      const uid = String(c.player);
      if (!byPlayer.has(uid)) byPlayer.set(uid, new Set());
      byPlayer.get(uid).add(String(c._id));
    }
    const memoire = exploredByPlayer(scene);
    for (const [uid, ids] of byPlayer) {
      if (!/^[0-9a-f]{24}$/.test(uid)) continue;
      const n = Visibilite.nouvellesCasesVues(pcObservers(scene, ids), walls, scene.mapAspect, new Set(memoire[uid] || []), options);
      if (n.length) { add[`exploredByPlayer.${uid}`] = { $each: n }; players.push(uid); }
    }
  }
  if (!Object.keys(add).length) return null;
  const updated = await updateScene(roleplayId, sceneId, {}, { $addToSet: add });
  return updated ? { scene: updated, players, shared: nouvelles.length > 0 } : null;
}

async function setLighting(roleplayId, ownerId, sceneId, { mode, explorer, night, vision, shared } = {}) {
  if (!await getOwnedScene(roleplayId, ownerId, sceneId)) return null;
  const set = {};
  if (mode === 'fog' || mode === 'dynamic') set['lighting.mode'] = mode;
  if (typeof explorer === 'boolean') set['lighting.explorer'] = explorer;
  if (typeof night === 'boolean') set['lighting.night'] = night;
  if (typeof shared === 'boolean') set['lighting.shared'] = shared;
  if (vision !== undefined && strictCells(vision) !== null) set['lighting.vision'] = strictCells(vision);
  if (!Object.keys(set).length) return null;
  return updateScene(roleplayId, sceneId, {}, { $set: set });
}

function cleanPercent(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(Math.min(100, Math.max(0, n)) * 1000) / 1000 : null;
}

function sanitizeWall(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const x1 = cleanPercent(raw.x1), y1 = cleanPercent(raw.y1), x2 = cleanPercent(raw.x2), y2 = cleanPercent(raw.y2);
  if ([x1, y1, x2, y2].some(v => v === null)) return null;
  if (x1 === x2 && y1 === y2) return null;
  const type = Visibilite.TYPES.includes(raw.type) ? raw.type : 'wall';
  return { id: `w_${randomBytes(5).toString('hex')}`, x1, y1, x2, y2, type, open: false, locked: false };
}

// Ajoute des segments (une polyligne tracée en donne plusieurs). Renvoie la scène, ou null (scène
// introuvable, rien de valable, ou plafond de MAX_WALLS segments atteint).
async function addWalls(roleplayId, ownerId, sceneId, rawSegments) {
  if (!Array.isArray(rawSegments) || !await getOwnedScene(roleplayId, ownerId, sceneId)) return null;
  const segs = rawSegments.slice(0, 200).map(sanitizeWall).filter(Boolean);
  if (!segs.length) return null;
  // Plafond vérifié dans la même opération : walls.(MAX - n) ne doit pas exister.
  return updateScene(roleplayId, sceneId, { [`walls.${MAX_WALLS - segs.length}`]: { $exists: false } }, { $push: { walls: { $each: segs } } });
}

// Change un segment : type, porte ouverte ou fermée, porte verrouillée. Ouvrir une porte
// verrouillée est refusé (renvoie { locked: true }).
async function updateWall(roleplayId, ownerId, sceneId, wallId, changes = {}) {
  const scene = await getOwnedScene(roleplayId, ownerId, sceneId);
  if (!scene || typeof wallId !== 'string') return null;
  const wall = scene.walls.find(w => w.id === wallId);
  if (!wall) return null;
  let { type, open, locked } = wall;
  if (Visibilite.TYPES.includes(changes.type)) {
    type = changes.type;
    if (type !== 'door') { open = false; locked = false; }
  }
  if (typeof changes.locked === 'boolean' && type === 'door') {
    locked = changes.locked;
    if (locked) open = false;
  }
  if (typeof changes.open === 'boolean' && type === 'door') {
    if (locked && changes.open) return { scene, locked: true };
    open = changes.open;
  }
  const updated = await updateScene(roleplayId, sceneId, { 'walls.id': wallId },
    { $set: { 'walls.$.type': type, 'walls.$.open': !!open, 'walls.$.locked': !!locked } });
  return updated ? { scene: updated } : null;
}

// Supprime des segments par id ; ['*'] les supprime tous.
async function deleteWalls(roleplayId, ownerId, sceneId, wallIds) {
  if (!await getOwnedScene(roleplayId, ownerId, sceneId)) return null;
  const ids = Array.isArray(wallIds) ? wallIds.map(String).slice(0, MAX_WALLS) : [];
  if (!ids.length) return null;
  const update = ids.includes('*') ? { $set: { walls: [] } } : { $pull: { walls: { id: { $in: ids } } } };
  return updateScene(roleplayId, sceneId, {}, update);
}

// ─── Lumières (MJ) : la liste entière est réécrite, normalisée (les lumières importées sans id en
// reçoivent un). Seul le MJ écrit ce champ : pas de conflit avec les déplacements de jetons.
async function addLight(roleplayId, ownerId, sceneId, raw) {
  const scene = await getOwnedScene(roleplayId, ownerId, sceneId);
  if (!scene) return null;
  const lights = sceneLights(scene);
  if (lights.length >= MAX_LIGHTS) return null;
  const light = normalizeLight({ x: raw?.x, y: raw?.y, rayon: raw?.rayon ?? 4, couleur: raw?.couleur, ombres: raw?.ombres }, scene.gridSize);
  if (!light) return null;
  delete light.id;
  light.id = `l_${randomBytes(5).toString('hex')}`;
  const updated = await updateScene(roleplayId, sceneId, {}, { $set: { lights: [...lights, light] } });
  return updated ? { scene: updated, light } : null;
}

async function updateLight(roleplayId, ownerId, sceneId, lightId, changes = {}) {
  const scene = await getOwnedScene(roleplayId, ownerId, sceneId);
  if (!scene) return null;
  const lights = sceneLights(scene);
  const l = lights.find(x => x.id === lightId);
  if (!l) return null;
  if (changes.rayon !== undefined) { const r = strictCells(changes.rayon); if (r) l.rayon = r; }
  if (changes.x !== undefined && cleanPercent(changes.x) !== null) l.x = cleanPercent(changes.x);
  if (changes.y !== undefined && cleanPercent(changes.y) !== null) l.y = cleanPercent(changes.y);
  if (typeof changes.ombres === 'boolean') l.ombres = changes.ombres;
  if (/^#[0-9a-f]{6}$/i.test(changes.couleur || '')) l.couleur = changes.couleur.toLowerCase();
  return updateScene(roleplayId, sceneId, {}, { $set: { lights } });
}

async function deleteLight(roleplayId, ownerId, sceneId, lightId) {
  const scene = await getOwnedScene(roleplayId, ownerId, sceneId);
  if (!scene) return null;
  const lights = sceneLights(scene);
  const reste = lights.filter(x => x.id !== lightId);
  if (reste.length === lights.length) return null;
  return updateScene(roleplayId, sceneId, {}, { $set: { lights: reste } });
}

// ─── Zones de départ ───────────────────────────────────────────────
const MAX_SPAWN_ZONES = 20;
function spawnZones(scene) {
  return (scene?.spawnZones || []).map(z => ({ id: z.id, x1: z.x1, y1: z.y1, x2: z.x2, y2: z.y2 }));
}
function sanitizeZone(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const xs = [cleanPercent(raw.x1), cleanPercent(raw.x2)], ys = [cleanPercent(raw.y1), cleanPercent(raw.y2)];
  if ([...xs, ...ys].some(v => v === null)) return null;
  const z = { x1: Math.min(...xs), x2: Math.max(...xs), y1: Math.min(...ys), y2: Math.max(...ys) };
  if (z.x2 - z.x1 < 0.5 || z.y2 - z.y1 < 0.5) return null; // un clic sans glisser ne trace rien
  return { id: `z_${randomBytes(5).toString('hex')}`, ...z };
}
async function addSpawnZone(roleplayId, ownerId, sceneId, raw) {
  const scene = await getOwnedScene(roleplayId, ownerId, sceneId);
  if (!scene) return null;
  const zone = sanitizeZone(raw);
  if (!zone) return null;
  if ((scene.spawnZones || []).length >= MAX_SPAWN_ZONES) return { refused: true };
  const updated = await updateScene(roleplayId, sceneId, {}, { $push: { spawnZones: zone } });
  return updated ? { scene: updated, zone } : null;
}
async function deleteSpawnZone(roleplayId, ownerId, sceneId, zoneId) {
  if (!await getOwnedScene(roleplayId, ownerId, sceneId) || typeof zoneId !== 'string') return null;
  return updateScene(roleplayId, sceneId, { 'spawnZones.id': zoneId }, { $pull: { spawnZones: { id: zoneId } } });
}
// Premier dépôt d'un jeton par un joueur sur la scène : dans une zone de départ s'il y en a, sinon
// seulement sur ce qu'il voit déjà (cases révélées du brouillard ; en lumière dynamique, zones
// explorées ou vues en ce moment). Jamais dans le noir. viewer : { userId, characterIds }.
function canPlayerPlaceAt(scene, x, y, viewer) {
  const px = Number(x), py = Number(y);
  if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0 || px > 100 || py < 0 || py > 100) return { ok: false, message: 'Déposez votre personnage sur la carte.' };
  const zones = spawnZones(scene);
  if (zones.length) {
    return zones.some(z => px >= z.x1 && px <= z.x2 && py >= z.y1 && py <= z.y2)
      ? { ok: true, zone: true }
      : { ok: false, message: 'Déposez votre personnage dans une zone de départ (en pointillé doré).' };
  }
  const refus = { ok: false, message: 'Déposez votre personnage sur une partie de la carte déjà visible, ou attendez que le MJ ouvre une zone de départ.' };
  if (isDynamic(scene)) {
    const memoire = scene.lighting?.explorer === false ? [] : lightingStateFor(scene, viewer).explored;
    if (Visibilite.dansCaseExploree(px, py, memoire, scene.mapAspect)) return { ok: true };
    const yeux = pcObservers(scene, observerIds(scene, viewer));
    return yeux.length && Visibilite.vuParUnDes(yeux, { x: px, y: py }, scene.walls || [], scene.mapAspect, visionOptions(scene)) ? { ok: true } : refus;
  }
  if (!scene.fog?.enabled) return { ok: true };
  return Visibilite.dansCaseExploree(px, py, scene.fog.revealedCells || [], scene.mapAspect) ? { ok: true } : refus;
}

// Distance de vision d'un jeton de personnage joueur sur cette scène (null = celle de la scène).
async function setTokenVision(roleplayId, ownerId, sceneId, characterId, vision) {
  if (!await getOwnedScene(roleplayId, ownerId, sceneId) || typeof characterId !== 'string') return null;
  const v = vision === null || vision === '' ? null : strictCells(vision);
  if (vision !== null && vision !== '' && v === null) return null;
  return updateScene(roleplayId, sceneId, { tokenPositions: { $elemMatch: { characterId, kind: 'character' } } },
    { $set: { 'tokenPositions.$.vision': v } });
}

async function resetExplored(roleplayId, ownerId, sceneId) {
  if (!await getOwnedScene(roleplayId, ownerId, sceneId)) return null;
  return updateScene(roleplayId, sceneId, {}, { $set: { explored: [], exploredByPlayer: {} } });
}

// Ratio de l'image signalé par le navigateur du MJ (chargé une fois l'image affichée).
async function setSceneAspect(roleplayId, ownerId, sceneId, aspect) {
  const scene = await getOwnedScene(roleplayId, ownerId, sceneId);
  const a = Number(aspect);
  if (!scene || !Number.isFinite(a) || a <= 0.05 || a >= 20) return null;
  const rounded = Math.round(a * 10000) / 10000;
  if (scene.mapAspect === rounded) return null;
  return updateScene(roleplayId, sceneId, {}, { $set: { mapAspect: rounded } });
}

// Lecture d'un PNJ précis (pour le jet de compétence PNJ, réservé au MJ côté serveur)
async function getNpcById(roleplayId, npcId) {
  const doc = await Roleplay.findById(roleplayId).select('npcs').catch(() => null);
  if (!doc) return null;
  return (doc.npcs || []).find(n => n.id === npcId) || null;
}

// ─── Synchro des fiches PNJ/joueurs quand le MJ ajoute/retire une statistique ────
async function syncStatDefinitions(roleplayId, oldDefs, newDefs) {
  const oldKeys = (oldDefs || []).map(d => d.key);
  const newKeys = (newDefs || []).map(d => d.key);
  const added = newKeys.filter(k => !oldKeys.includes(k));
  const removed = oldKeys.filter(k => !newKeys.includes(k));
  if (added.length === 0 && removed.length === 0) return;

  const doc = await Roleplay.findById(roleplayId);
  if (doc) {
    let changed = false;
    doc.npcs.forEach(npc => {
      if (!npc.stats) npc.stats = {};
      if (!npc.statModifiers) npc.statModifiers = {};
      for (const key of added) {
        if (npc.stats[key] === undefined) { npc.stats[key] = 1; changed = true; }
        if (npc.statModifiers[key] === undefined) { npc.statModifiers[key] = 0; changed = true; }
      }
      for (const key of removed) {
        if (npc.stats[key] !== undefined) { delete npc.stats[key]; changed = true; }
        if (npc.statModifiers[key] !== undefined) { delete npc.statModifiers[key]; changed = true; }
      }
    });
    if (changed) { doc.markModified('npcs'); await doc.save(); }
  }

  const characters = await AdventureCharacter.find({ roleplay: roleplayId });
  for (const character of characters) {
    let changed = false;
    if (!character.stats) character.stats = {};
    if (!character.statModifiers) character.statModifiers = {};
    for (const key of added) {
      if (character.stats[key] === undefined) { character.stats[key] = 1; changed = true; }
      if (character.statModifiers[key] === undefined) { character.statModifiers[key] = 0; changed = true; }
    }
    for (const key of removed) {
      if (character.stats[key] !== undefined) { delete character.stats[key]; changed = true; }
      if (character.statModifiers[key] !== undefined) { delete character.statModifiers[key]; changed = true; }
    }
    if (changed) { character.markModified('stats'); character.markModified('statModifiers'); await character.save(); }
  }
}

module.exports = {
  getMediaMime,
  getOwnedAdventure,
  isOwnerOrMember,
  getMusicTrackForListener,
  resolveByInviteCode,
  listChapters, createChapter, updateChapter, deleteChapter, setCurrentChapter,
  listNpcs, createNpc, updateNpc, updateNpcStatsById, deleteNpc, convertNpcToCharacter,
  createMedia, listMedia, getMediaFile, deleteMedia,
  listCharactersForPlayer, createCharacter, updateCharacterProfile, listCharactersAcrossAdventures,
  listCharacters, updateCharacterStatsById, updateCharacterInventoryById, updateCharacterSkillsById, appendJournalEntry, getCharacterById,
  findCharacterByPlayerUsername, addInventoryDocument, removeInventoryDocument,
  appendPrivateMessage,
  addCharacterSkill, updateCharacterSkill, deleteCharacterSkill, editCharacterInventory, updateCharacterWriting,
  addCharacterEffect, updateCharacterEffect, addEffectImageFor,
  addEffectFor,
  updateEffectFor,
  deleteEffectFor,
  deleteCharacterEffect, addEffectImage,
  MAX_INVENTORY, ITEM_MAX, BACKSTORY_MAX, NOTES_MAX, skillFormula, MAX_SKILLS,
  addTokenImage, renameTokenImage, activateTokenImage, deleteTokenImage, tokenImagesOf, MAX_TOKEN_IMAGES,
  listPartyMembers, listNpcRoster, setTokenPosition,
  setTokenRotation, removeTokenPosition, getNpcById, setGridSize,
  listScenes, getScene, createScene, renameScene, setSceneArchived, deleteScene, toFogState,
  syncStatDefinitions, sanitizeTokenColor,
  setFogEnabled, setFogCells, resetFog, autoRevealFog,
  setCharacterKo, setNpcKo,
  isDynamic, toLightingState, lightingStateFor, isShared, playerTokenPositions,
  spawnZones, addSpawnZone, deleteSpawnZone, canPlayerPlaceAt, MAX_SPAWN_ZONES, isNpcVisibleToPlayers, limitPlayerMove, updateExplored,
  addLight, updateLight, deleteLight, setTokenVision, MAX_LIGHTS,
  setLighting, addWalls, updateWall, deleteWalls, resetExplored, setSceneAspect, MAX_WALLS
};
