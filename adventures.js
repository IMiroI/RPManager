// ============================================
// adventures.js — Routes API pour les roleplays de type "aventure"
// ============================================
const express = require('express');
const fs = require('fs');
const path = require('path');
const { requireAuth } = require('./auth');
const adv = require('./adventuresManager');
const { parseUvtt } = require('./uvtt');
const { mapUploadKind, MAP_LIMITS, uploadMap, uploadMusic, uploadToken, uploadEffectImage, uploadSprite, uploadDocument, libraryDir, UPLOAD_ROOT } = require('./uploadStorage');
const adventureEngine = require('./adventureEngine');

const router = express.Router();

// Branché par server.js : prévient la séance en direct quand l'image active d'un personnage change,
// pour que tout le monde voie le nouveau jeton sans recharger.
const hooks = { onTokenImageChanged: null, onCharacterChanged: null };
function tokenImageChanged(roleplayId, kind, entity) {
  if (typeof hooks.onTokenImageChanged === 'function') {
    Promise.resolve(hooks.onTokenImageChanged(roleplayId, kind, entity)).catch(e => console.error('[jetons]', e));
  }
}

// Enveloppe une middleware multer pour renvoyer une erreur JSON 400 (fichier trop gros/type refusé)
// plutôt que de laisser Express planter sur l'erreur brute.
function handleUpload(multerMiddleware) {
  return (req, res, next) => {
    multerMiddleware(req, res, (err) => {
      if (err?.code === 'LIMIT_FILE_SIZE') return res.status(400).json({ error: 'Fichier trop volumineux.' });
      if (err) return res.status(400).json({ error: err.message || 'Fichier invalide' });
      next();
    });
  };
}

// ─── Résolution par code d'invitation ───────────────
router.get('/by-code/:code', requireAuth, async (req, res) => {
  const data = await adv.resolveByInviteCode(req.params.code.toUpperCase(), req.session.userId);
  if (!data) return res.status(404).json({ error: 'Aventure introuvable' });
  res.json(data);
});

// ─── Gestion de mes personnages (tableau de bord, toutes aventures confondues) ───
router.get('/my-characters', requireAuth, async (req, res) => {
  res.json(await adv.listCharactersAcrossAdventures(req.session.userId));
});

// ─── État de la séance en direct ─────────────────────
router.get('/:id/live-status', requireAuth, async (req, res) => {
  const seance = adventureEngine.getSeance(req.params.id);
  if (!seance) return res.json({ isLive: false });
  res.json({
    isLive: true,
    connectedCount: seance.connectedPlayers.size,
    currentChapterId: seance.currentChapterId
  });
});

// ─── Chapitres ───────────────────────────────────────
router.get('/:id/chapters', requireAuth, async (req, res) => {
  const chapters = await adv.listChapters(req.params.id, req.session.userId);
  if (chapters === null) return res.status(404).json({ error: 'Introuvable' });
  res.json(chapters);
});

router.post('/:id/chapters', requireAuth, async (req, res) => {
  try {
    const chapter = await adv.createChapter(req.params.id, req.session.userId, req.body);
    if (!chapter) return res.status(404).json({ error: 'Introuvable' });
    res.status(201).json(chapter);
  } catch (e) {
    console.error('Erreur:', e);
    res.status(400).json({ error: 'Données invalides' });
  }
});

router.put('/:id/chapters/:chapterId', requireAuth, async (req, res) => {
  try {
    const chapter = await adv.updateChapter(req.params.id, req.session.userId, req.params.chapterId, req.body);
    if (!chapter) return res.status(404).json({ error: 'Introuvable' });
    res.json(chapter);
  } catch (e) {
    console.error('Erreur:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.delete('/:id/chapters/:chapterId', requireAuth, async (req, res) => {
  const ok = await adv.deleteChapter(req.params.id, req.session.userId, req.params.chapterId);
  if (!ok) return res.status(404).json({ error: 'Introuvable' });
  res.json({ success: true });
});

router.post('/:id/chapters/:chapterId/set-current', requireAuth, async (req, res) => {
  const chapters = await adv.setCurrentChapter(req.params.id, req.session.userId, req.params.chapterId);
  if (!chapters) return res.status(404).json({ error: 'Introuvable' });
  res.json(chapters);
});

// ─── PNJ ─────────────────────────────────────────────
router.get('/:id/npcs', requireAuth, async (req, res) => {
  const npcs = await adv.listNpcs(req.params.id, req.session.userId);
  if (npcs === null) return res.status(404).json({ error: 'Introuvable' });
  res.json(npcs);
});

router.post('/:id/npcs', requireAuth, async (req, res) => {
  try {
    const npc = await adv.createNpc(req.params.id, req.session.userId, req.body);
    if (!npc) return res.status(404).json({ error: 'Introuvable' });
    res.status(201).json(npc);
  } catch (e) {
    console.error('Erreur:', e);
    res.status(400).json({ error: 'Données invalides' });
  }
});

router.put('/:id/npcs/:npcId', requireAuth, async (req, res) => {
  try {
    const npc = await adv.updateNpc(req.params.id, req.session.userId, req.params.npcId, req.body);
    if (!npc) return res.status(404).json({ error: 'Introuvable' });
    res.json(npc);
  } catch (e) {
    console.error('Erreur:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.delete('/:id/npcs/:npcId', requireAuth, async (req, res) => {
  const ok = await adv.deleteNpc(req.params.id, req.session.userId, req.params.npcId);
  if (!ok) return res.status(404).json({ error: 'Introuvable' });
  res.json({ success: true });
});

// Ancienne adresse d'envoi de l'image d'un PNJ : ajoute désormais une image à sa galerie.
router.post('/:id/npcs/:npcId/token', requireAuth, handleUpload(uploadToken.single('file')), (req, res) => {
  req.params.kind = 'npc'; req.params.entityId = req.params.npcId;
  return addImageRoute(req, res);
});

// ─── Galerie d'images d'un personnage (PJ ou PNJ) ─────
// :kind vaut « character » (PJ : le joueur qui le possède ou le MJ) ou « npc » (MJ seul).
// Chaque réponse renvoie le personnage à jour (tokenMediaId = image active, tokenImages = galerie).
async function addImageRoute(req, res) {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu' });
  const { id, kind, entityId } = req.params;
  const result = await adv.addTokenImage(id, req.session.userId, kind, entityId, req.file, req.body?.name);
  if (!result) return res.status(404).json({ error: 'Personnage introuvable' });
  if (result.error === 'limit') return res.status(400).json({ error: `${result.max} images au maximum par personnage : supprimez-en une d'abord.` });
  tokenImageChanged(id, kind, result.entity);
  res.status(201).json(result.entity);
}

router.post('/:id/token-images/:kind/:entityId', requireAuth, handleUpload(uploadToken.single('file')), addImageRoute);

router.put('/:id/token-images/:kind/:entityId/:mediaId', requireAuth, async (req, res) => {
  const { id, kind, entityId, mediaId } = req.params;
  const result = await adv.renameTokenImage(id, req.session.userId, kind, entityId, mediaId, req.body?.name);
  if (!result) return res.status(404).json({ error: 'Image introuvable' });
  tokenImageChanged(id, kind, result.entity);
  res.json(result.entity);
});

router.post('/:id/token-images/:kind/:entityId/:mediaId/activate', requireAuth, async (req, res) => {
  const { id, kind, entityId, mediaId } = req.params;
  const result = await adv.activateTokenImage(id, req.session.userId, kind, entityId, mediaId);
  if (!result) return res.status(404).json({ error: 'Image introuvable' });
  tokenImageChanged(id, kind, result.entity);
  res.json(result.entity);
});

router.delete('/:id/token-images/:kind/:entityId/:mediaId', requireAuth, async (req, res) => {
  const { id, kind, entityId, mediaId } = req.params;
  const result = await adv.deleteTokenImage(id, req.session.userId, kind, entityId, mediaId);
  if (!result) return res.status(404).json({ error: 'Image introuvable' });
  tokenImageChanged(id, kind, result.entity);
  res.json(result.entity);
});

// ─── Médias ──────────────────────────────────────────
// Carte : image fixe (8 Mo), GIF ou vidéo WebM/MP4 (50 Mo), ou fichier Universal VTT (50 Mo) dont on
// garde l'image comme carte et les murs, portes, grille et lumières avec elle (mapData, voir uvtt.js).
router.post('/:id/media/map', requireAuth, handleUpload(uploadMap.single('file')), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu' });
  const file = req.file;
  const jeter = () => fs.unlink(file.path, () => {});
  const sorte = mapUploadKind(file);
  if (!sorte || file.size > MAP_LIMITS[sorte]) {
    jeter();
    const limite = sorte ? `${MAP_LIMITS[sorte] / 1024 / 1024} Mo` : '';
    return res.status(400).json({ error: sorte ? `Fichier trop volumineux : ${limite} au plus pour ce type de carte.` : 'Type de fichier non autorisé' });
  }
  let mapData = null;
  if (sorte === 'uvtt') {
    try {
      const parsed = parseUvtt(await fs.promises.readFile(file.path));
      const filename = `${path.basename(file.filename, path.extname(file.filename))}${parsed.ext}`;
      await fs.promises.writeFile(path.join(path.dirname(file.path), filename), parsed.image);
      jeter();
      file.filename = filename;
      file.mimetype = parsed.mime;
      file.size = parsed.image.length;
      file.originalname = `${path.basename(file.originalname, path.extname(file.originalname))}${parsed.ext}`;
      mapData = parsed.mapData;
    } catch (e) {
      jeter();
      return res.status(400).json({ error: e.message || 'Fichier Universal VTT illisible.' });
    }
  }
  const media = await adv.createMedia(req.params.id, req.session.userId, 'map', file, mapData);
  if (!media) {
    fs.unlink(path.join(path.dirname(file.path), file.filename), () => {});
    return res.status(404).json({ error: 'Introuvable' });
  }
  res.status(201).json(media);
});

router.post('/:id/media/music', requireAuth, handleUpload(uploadMusic.single('file')), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu' });
  const media = await adv.createMedia(req.params.id, req.session.userId, 'music', req.file);
  if (!media) return res.status(404).json({ error: 'Introuvable' });
  res.status(201).json(media);
});

router.post('/:id/media/sprite', requireAuth, handleUpload(uploadSprite.single('file')), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu' });
  const media = await adv.createMedia(req.params.id, req.session.userId, 'sprite', req.file);
  if (!media) return res.status(404).json({ error: 'Introuvable' });
  res.status(201).json(media);
});

// Document texte (.txt) déposé par le MJ, ensuite attaché à une entrée de journal ou à l'inventaire
// d'un personnage — upload réservé au MJ (propriétaire), lecture ouverte à l'owner et aux membres
// via la route /media/:mediaId/file déjà authentifiée.
router.post('/:id/media/document', requireAuth, handleUpload(uploadDocument.single('file')), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu' });
  const media = await adv.createMedia(req.params.id, req.session.userId, 'document', req.file);
  if (!media) return res.status(404).json({ error: 'Introuvable' });
  res.status(201).json(media);
});

router.get('/:id/media', requireAuth, async (req, res) => {
  const media = await adv.listMedia(req.params.id, req.session.userId, req.query.kind);
  if (media === null) return res.status(403).json({ error: 'Accès refusé' });
  res.json(media);
});

router.get('/:id/media/:mediaId/file', requireAuth, async (req, res) => {
  const media = await adv.getMediaFile(req.params.id, req.params.mediaId, req.session.userId);
  if (!media) return res.status(404).json({ error: 'Introuvable' });
  const filePath = path.join(UPLOAD_ROOT, req.params.id, media.filename);
  res.setHeader('Content-Type', media.mimeType);
  res.sendFile(filePath, (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: 'Fichier introuvable' });
  });
});

router.delete('/:id/media/:mediaId', requireAuth, async (req, res) => {
  const ok = await adv.deleteMedia(req.params.id, req.session.userId, req.params.mediaId);
  if (!ok) return res.status(404).json({ error: 'Introuvable' });
  res.json({ success: true });
});

// ─── Écoute d'une musique de la bibliothèque du MJ ───
// Même URL pour le MJ et les joueurs, fichiers seulement (sendFile gère les Range). Une musique YouTube n'est
// jamais relayée par le serveur : chaque navigateur la lit avec le lecteur intégré de YouTube (music-sync.js).
router.get('/:id/music/:trackId/stream', requireAuth, async (req, res) => {
  const track = await adv.getMusicTrackForListener(req.params.id, req.params.trackId, req.session.userId);
  if (!track) return res.status(404).json({ error: 'Introuvable' });

  if (track.source === 'youtube') return res.status(410).json({ error: 'Les musiques YouTube se lisent avec le lecteur intégré de YouTube.' });

  res.setHeader('Content-Type', track.mimeType);
  res.sendFile(track.filename, { root: libraryDir(track.owner) }, (err) => {
    if (err && !res.headersSent) res.status(404).json({ error: 'Fichier introuvable' });
  });
});

// ─── Vue MJ : tous les personnages de l'aventure ─────
router.get('/:id/characters', requireAuth, async (req, res) => {
  const characters = await adv.listCharacters(req.params.id, req.session.userId);
  if (characters === null) return res.status(404).json({ error: 'Introuvable' });
  res.json(characters);
});

// ─── Personnages persistants du joueur (plusieurs possibles sur une même aventure) ───
router.get('/:id/character', requireAuth, async (req, res) => {
  res.json(await adv.listCharactersForPlayer(req.params.id, req.session.userId));
});

router.post('/:id/character', requireAuth, async (req, res) => {
  const result = await adv.createCharacter(req.params.id, req.session.userId, req.body);
  if (result.error === 'not_found') return res.status(404).json({ error: 'Aventure introuvable' });
  if (result.error === 'invalid_stats') return res.status(400).json({ error: result.message });
  res.status(201).json(result.character);
});

router.put('/:id/character/:characterId', requireAuth, async (req, res) => {
  const character = await adv.updateCharacterProfile(req.params.id, req.session.userId, req.params.characterId, req.body);
  if (!character) return res.status(404).json({ error: 'Aucun personnage' });
  res.json(character);
});

// ─── Compétences d'un PJ (le joueur qui le possède, ou le MJ) ─────
// Nom, description et formule de dés libre. Chaque réponse renvoie le personnage à jour.
function characterChanged(roleplayId, entity) {
  if (typeof hooks.onCharacterChanged === 'function') {
    Promise.resolve(hooks.onCharacterChanged(roleplayId, entity)).catch(e => console.error('[compétences]', e));
  }
}
function skillResult(req, res, result, status = 200) {
  if (!result) return res.status(404).json({ error: 'Compétence ou personnage introuvable' });
  if (result.error) return res.status(400).json({ error: result.error });
  characterChanged(req.params.id, result.entity);
  res.status(status).json(result.entity);
}
router.post('/:id/character/:characterId/skills', requireAuth, async (req, res) => {
  skillResult(req, res, await adv.addCharacterSkill(req.params.id, req.session.userId, req.params.characterId, req.body || {}), 201);
});
router.put('/:id/character/:characterId/skills/:skillId', requireAuth, async (req, res) => {
  skillResult(req, res, await adv.updateCharacterSkill(req.params.id, req.session.userId, req.params.characterId, req.params.skillId, req.body || {}));
});
// ─── Effets visuels d'un PJ (le joueur qui le possède, ou le MJ) ─────
router.post('/:id/character/:characterId/effects', requireAuth, async (req, res) => {
  skillResult(req, res, await adv.addCharacterEffect(req.params.id, req.session.userId, req.params.characterId, req.body || {}), 201);
});
router.put('/:id/character/:characterId/effects/:effectId', requireAuth, async (req, res) => {
  skillResult(req, res, await adv.updateCharacterEffect(req.params.id, req.session.userId, req.params.characterId, req.params.effectId, req.body || {}));
});
// Image d'un effet : envoyée dès qu'elle est choisie, puis enregistrée avec l'effet (imageMediaId).
router.post('/:id/character/:characterId/effect-image', requireAuth, handleUpload(uploadEffectImage.single('file')), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu' });
  const result = await adv.addEffectImage(req.params.id, req.session.userId, req.params.characterId, req.file);
  // (une animation de plus de 8 Mo est refusée par multer avant d'arriver ici)
  if (!result) return res.status(404).json({ error: 'Personnage introuvable' });
  if (result.error) return res.status(400).json({ error: result.error });
  res.status(201).json(result);
});
router.delete('/:id/character/:characterId/effects/:effectId', requireAuth, async (req, res) => {
  skillResult(req, res, await adv.deleteCharacterEffect(req.params.id, req.session.userId, req.params.characterId, req.params.effectId));
});

// ─── Effets visuels d'un PNJ (le MJ seul) : réponse = le PNJ à jour ─────
function npcEffectResult(req, res, result, status = 200) {
  if (!result) return res.status(404).json({ error: 'Effet ou PNJ introuvable' });
  if (result.error) return res.status(400).json({ error: result.error });
  if (typeof hooks.onNpcChanged === 'function') {
    Promise.resolve(hooks.onNpcChanged(req.params.id, result.entity)).catch(e => console.error('[effets PNJ]', e));
  }
  res.status(status).json(result.entity);
}
router.post('/:id/npc/:npcId/effects', requireAuth, async (req, res) => {
  npcEffectResult(req, res, await adv.addEffectFor(req.params.id, req.session.userId, 'npc', req.params.npcId, req.body || {}), 201);
});
router.put('/:id/npc/:npcId/effects/:effectId', requireAuth, async (req, res) => {
  npcEffectResult(req, res, await adv.updateEffectFor(req.params.id, req.session.userId, 'npc', req.params.npcId, req.params.effectId, req.body || {}));
});
router.delete('/:id/npc/:npcId/effects/:effectId', requireAuth, async (req, res) => {
  npcEffectResult(req, res, await adv.deleteEffectFor(req.params.id, req.session.userId, 'npc', req.params.npcId, req.params.effectId));
});
router.post('/:id/npc/:npcId/effect-image', requireAuth, handleUpload(uploadEffectImage.single('file')), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu' });
  const result = await adv.addEffectImageFor(req.params.id, req.session.userId, 'npc', req.params.npcId, req.file);
  if (!result) return res.status(404).json({ error: 'PNJ introuvable' });
  if (result.error) return res.status(400).json({ error: result.error });
  res.status(201).json(result);
});

// Inventaire (le joueur du personnage ou le MJ) : une opération à la fois, voir editCharacterInventory.
router.patch('/:id/character/:characterId/inventory', requireAuth, async (req, res) => {
  const result = await adv.editCharacterInventory(req.params.id, req.session.userId, req.params.characterId, req.body || {});
  if (!result) return res.status(404).json({ error: 'Personnage introuvable' });
  if (result.error) return res.status(result.conflict ? 409 : 400).json({ error: result.error });
  characterChanged(req.params.id, result.entity);
  res.json(result.entity);
});
// Histoire et notes du joueur (son personnage seulement).
router.put('/:id/character/:characterId/writing', requireAuth, async (req, res) => {
  const result = await adv.updateCharacterWriting(req.params.id, req.session.userId, req.params.characterId, req.body || {});
  if (!result) return res.status(404).json({ error: 'Personnage introuvable' });
  characterChanged(req.params.id, result.entity);
  res.json(result.entity);
});
router.delete('/:id/character/:characterId/skills/:skillId', requireAuth, async (req, res) => {
  skillResult(req, res, await adv.deleteCharacterSkill(req.params.id, req.session.userId, req.params.characterId, req.params.skillId));
});

// Ancienne adresse d'envoi de l'image d'un PJ (création de personnage) : ajoute une image à sa galerie.
router.post('/:id/character/:characterId/token', requireAuth, handleUpload(uploadToken.single('file')), (req, res) => {
  req.params.kind = 'character'; req.params.entityId = req.params.characterId;
  return addImageRoute(req, res);
});

module.exports = { router, hooks };
