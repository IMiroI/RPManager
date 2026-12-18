// ============================================
// musicRoutes.js — API REST de la bibliothèque musicale (/api/music)
// Toutes les routes exigent d'être connecté et ne touchent qu'à la bibliothèque de l'utilisateur courant.
// Le streaming (écoute) passe par /api/adventures/:id/music/:trackId/stream (voir adventures.js),
// car joueurs et MJ écoutent via l'aventure.
// ============================================
const express = require('express');
const { requireAuth } = require('./auth');
const lib = require('./musicLibrary');
const youtube = require('./youtubeService');
const { uploadLibraryTrack } = require('./uploadStorage');

const router = express.Router();
router.use(requireAuth);

function handleUpload(multerMiddleware) {
  return (req, res, next) => {
    multerMiddleware(req, res, (err) => {
      if (err) return res.status(400).json({ error: err.message || 'Fichier invalide' });
      next();
    });
  };
}

const STATUS = { not_found: 404, folder_not_found: 404, limit: 409, no_api_key: 501, quota: 429, youtube_error: 502 };
function fail(res, result) {
  res.status(STATUS[result.error] || 400).json({ error: result.message || result.error, code: result.error });
}

// ─── Bibliothèque complète (dossiers + pistes) ───────
router.get('/library', async (req, res) => {
  res.json(await lib.getLibrary(req.session.userId));
});

// ─── Dossiers ────────────────────────────────────────
router.post('/folders', async (req, res) => {
  const result = await lib.createFolder(req.session.userId, req.body?.name);
  if (result.error) return fail(res, result);
  res.status(201).json(result.folder);
});

router.put('/folders/:id', async (req, res) => {
  const result = await lib.renameFolder(req.session.userId, req.params.id, req.body?.name);
  if (result.error) return fail(res, result);
  res.json(result.folder);
});

router.delete('/folders/:id', async (req, res) => {
  const ok = await lib.deleteFolder(req.session.userId, req.params.id, { withTracks: req.query.withTracks === '1' });
  if (!ok) return res.status(404).json({ error: 'Dossier introuvable' });
  res.json({ success: true });
});

// ─── Pistes : renommer et/ou déplacer ────────────────
// body: { title?: string, folder?: string|null }  (folder: null = retour à la racine)
router.put('/tracks/:id', async (req, res) => {
  let track = null;
  if (req.body?.title !== undefined) {
    const result = await lib.renameTrack(req.session.userId, req.params.id, req.body.title);
    if (result.error) return fail(res, result);
    track = result.track;
  }
  if (req.body && 'folder' in req.body) {
    const folderId = req.body.folder === null || req.body.folder === '' ? null : String(req.body.folder);
    const result = await lib.moveTrack(req.session.userId, req.params.id, folderId);
    if (result.error) return fail(res, result);
    track = result.track;
  }
  if (!track) return res.status(400).json({ error: 'Rien à modifier' });
  res.json(track);
});

router.delete('/tracks/:id', async (req, res) => {
  const ok = await lib.deleteTrack(req.session.userId, req.params.id);
  if (!ok) return res.status(404).json({ error: 'Musique introuvable' });
  res.json({ success: true });
});

// Durée découverte à la lecture par le lecteur du MJ (les fichiers n'en ont pas à l'import)
router.put('/tracks/:id/duration', async (req, res) => {
  const track = await lib.setTrackDuration(req.session.userId, req.params.id, req.body?.duration);
  if (!track) return res.status(400).json({ error: 'Durée invalide' });
  res.json(track);
});

// ─── Imports ─────────────────────────────────────────
router.post('/import/youtube', async (req, res) => {
  try {
    const result = await lib.importYoutube(req.session.userId, {
      url: req.body?.url,
      folderId: req.body?.folderId || null,
      importPlaylist: !!req.body?.importPlaylist,
      newFolder: !!req.body?.newFolder
    });
    if (result.error) return fail(res, result);
    // Prépare l'audio des premières vidéos importées : la première lecture sera instantanée. Limité pour ne
    // pas télécharger toute une playlist de 200 titres d'un coup (les suivantes sont préchargées à la lecture).
    for (const t of (result.added || (result.track ? [result.track] : [])).slice(0, 2)) {
      if (t.youtubeId) youtube.warm(t.youtubeId);
    }
    res.status(201).json(result);
  } catch (e) {
    console.error('[music] import youtube:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

router.post('/import/file', handleUpload(uploadLibraryTrack.single('file')), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'Aucun fichier reçu' });
  try {
    const result = await lib.addUploadedFile(req.session.userId, req.file, req.body?.folderId || null);
    if (result.error) return fail(res, result);
    res.status(201).json(result.track);
  } catch (e) {
    console.error('[music] import file:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

module.exports = { router };
