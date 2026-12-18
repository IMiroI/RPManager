// ============================================
// musicLibrary.js — Bibliothèque musicale persistante par utilisateur (dossiers + pistes)
// Toutes les fonctions sont bornées à `userId` : un utilisateur ne voit/modifie jamais la bibliothèque d'un autre.
// ============================================
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');
const MusicFolder = require('./models/MusicFolder');
const MusicTrack = require('./models/MusicTrack');
const yt = require('./youtubeService');
const { libraryDir } = require('./uploadStorage');

const MAX_TRACKS_PER_USER = 1000;
const MAX_FOLDERS_PER_USER = 100;

function validId(id) {
  return typeof id === 'string' && /^[0-9a-fA-F]{24}$/.test(id) && mongoose.isValidObjectId(id);
}

function cleanText(value, max) {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

// multer (busboy) décode par défaut les noms de fichier en latin1 : « é » arrive en « Ã© ». On le
// remet en UTF-8 — mais seulement si c'est bien le cas : un nom déjà correct (caractère > U+00FF, ou
// séquence UTF-8 invalide une fois ré-interprétée) est laissé tel quel, au cas où multer change de défaut.
function fixFilename(name) {
  const original = String(name || '');
  if (/[^\u0000-ÿ]/.test(original)) return original;
  const decoded = Buffer.from(original, 'latin1').toString('utf8');
  return decoded.includes('�') ? original : decoded;
}

function removeFile(userId, filename) {
  if (!filename) return;
  fs.unlink(path.join(libraryDir(userId), path.basename(filename)), () => {});
}

// ─── Lecture ─────────────────────────────────────────
async function getLibrary(userId) {
  const [folders, tracks] = await Promise.all([
    MusicFolder.find({ owner: userId }).sort({ order: 1, name: 1 }),
    MusicTrack.find({ owner: userId }).sort({ order: 1, createdAt: 1 })
  ]);
  return {
    folders: folders.map(f => f.toJSON()),
    tracks: tracks.map(t => t.toJSON()),
    limits: { maxTracks: MAX_TRACKS_PER_USER, maxFolders: MAX_FOLDERS_PER_USER },
    youtube: { playlistImport: yt.hasApiKey() }
  };
}

async function getOwnedTrack(userId, trackId) {
  if (!validId(trackId)) return null;
  return MusicTrack.findOne({ _id: trackId, owner: userId });
}

async function getOwnedFolder(userId, folderId) {
  if (!validId(folderId)) return null;
  return MusicFolder.findOne({ _id: folderId, owner: userId });
}

// Pistes d'un dossier, dans l'ordre d'affichage. folderId === null -> pistes à la racine (sans dossier).
async function getTracksOfFolder(userId, folderId) {
  if (folderId !== null && !(await getOwnedFolder(userId, folderId))) return null;
  const tracks = await MusicTrack.find({ owner: userId, folder: folderId }).sort({ order: 1, createdAt: 1 });
  return tracks.map(t => t.toJSON());
}

// ─── Dossiers ────────────────────────────────────────
async function createFolder(userId, name) {
  const title = cleanText(name, 60);
  if (!title) return { error: 'invalid_name', message: 'Nom de dossier requis.' };
  const count = await MusicFolder.countDocuments({ owner: userId });
  if (count >= MAX_FOLDERS_PER_USER) return { error: 'limit', message: `Maximum ${MAX_FOLDERS_PER_USER} dossiers.` };
  const folder = await MusicFolder.create({ owner: userId, name: title, order: count });
  return { folder: folder.toJSON() };
}

async function renameFolder(userId, folderId, name) {
  const title = cleanText(name, 60);
  if (!title) return { error: 'invalid_name', message: 'Nom de dossier requis.' };
  const folder = await getOwnedFolder(userId, folderId);
  if (!folder) return { error: 'not_found' };
  folder.name = title;
  await folder.save();
  return { folder: folder.toJSON() };
}

// Par défaut, les pistes du dossier supprimé retournent à la racine (rien n'est perdu par mégarde) ;
// withTracks = true les supprime aussi.
async function deleteFolder(userId, folderId, { withTracks = false } = {}) {
  const folder = await getOwnedFolder(userId, folderId);
  if (!folder) return false;
  if (withTracks) {
    const tracks = await MusicTrack.find({ owner: userId, folder: folder._id });
    for (const t of tracks) if (t.source === 'file') removeFile(userId, t.filename);
    await MusicTrack.deleteMany({ owner: userId, folder: folder._id });
  } else {
    await MusicTrack.updateMany({ owner: userId, folder: folder._id }, { $set: { folder: null } });
  }
  await MusicFolder.deleteOne({ _id: folder._id });
  return true;
}

// ─── Pistes ──────────────────────────────────────────
async function renameTrack(userId, trackId, title) {
  const clean = cleanText(title, 120);
  if (!clean) return { error: 'invalid_name', message: 'Nom requis.' };
  const track = await getOwnedTrack(userId, trackId);
  if (!track) return { error: 'not_found' };
  track.title = clean;
  await track.save();
  return { track: track.toJSON() };
}

// folderId === null : retour à la racine
async function moveTrack(userId, trackId, folderId) {
  const track = await getOwnedTrack(userId, trackId);
  if (!track) return { error: 'not_found' };
  if (folderId !== null) {
    if (!(await getOwnedFolder(userId, folderId))) return { error: 'folder_not_found' };
  }
  track.folder = folderId;
  await track.save();
  return { track: track.toJSON() };
}

async function deleteTrack(userId, trackId) {
  const track = await getOwnedTrack(userId, trackId);
  if (!track) return false;
  if (track.source === 'file') removeFile(userId, track.filename);
  await MusicTrack.deleteOne({ _id: track._id });
  return true;
}

// ─── Import YouTube (vidéo seule ou playlist) ────────
// opts: { url, folderId, importPlaylist, newFolder }
//  - lien de playlist seule -> toute la playlist
//  - lien vidéo + playlist  -> la vidéo, sauf si importPlaylist est vrai
//  - newFolder              -> la playlist est rangée dans un nouveau dossier portant son titre
async function importYoutube(userId, opts) {
  const parsed = yt.parseYoutubeInput(opts.url);
  if (!parsed) return { error: 'invalid_url', message: 'Lien YouTube non reconnu.' };

  let targetFolderId = null;
  if (opts.folderId) {
    const folder = await getOwnedFolder(userId, opts.folderId);
    if (!folder) return { error: 'folder_not_found', message: 'Dossier introuvable.' };
    targetFolderId = folder._id;
  }

  const wantsPlaylist = !!parsed.playlistId && (!parsed.videoId || !!opts.importPlaylist);

  let entries; // [{ videoId, title, duration }]
  let truncated = false;
  let playlistTitle = '';

  if (wantsPlaylist) {
    if (!yt.hasApiKey()) return { error: 'no_api_key', message: 'L\'import de playlist n\'est pas configuré sur ce serveur (YOUTUBE_API_KEY).' };
    try {
      const pl = await yt.fetchPlaylist(parsed.playlistId);
      entries = pl.items;
      truncated = pl.truncated;
      playlistTitle = pl.title;
    } catch (e) {
      if (e.reason === 'playlistNotFound' || e.status === 404) return { error: 'playlist_not_found', message: 'Playlist introuvable (est-elle privée ?).' };
      if (e.reason === 'quotaExceeded') return { error: 'quota', message: 'Quota YouTube dépassé pour aujourd\'hui, réessayez plus tard.' };
      console.error('[music] playlist:', e.message);
      return { error: 'youtube_error', message: 'Impossible de lire cette playlist.' };
    }
    if (!entries.length) return { error: 'empty', message: 'Cette playlist ne contient aucune vidéo importable.' };
  } else {
    const info = await yt.fetchVideoInfo(parsed.videoId);
    if (!info) return { error: 'video_unavailable', message: 'Vidéo introuvable ou indisponible.' };
    entries = [{ videoId: info.videoId, title: info.title, duration: 0 }];
  }

  // Capacité et doublons (même vidéo déjà présente dans la bibliothèque)
  const existing = await MusicTrack.find({ owner: userId, youtubeId: { $in: entries.map(e => e.videoId) } }).select('youtubeId');
  const known = new Set(existing.map(t => t.youtubeId));
  const fresh = entries.filter(e => !known.has(e.videoId));
  const total = await MusicTrack.countDocuments({ owner: userId });
  if (fresh.length && total + fresh.length > MAX_TRACKS_PER_USER) {
    return { error: 'limit', message: `Limite de ${MAX_TRACKS_PER_USER} musiques atteinte (${total} actuellement).` };
  }

  let createdFolder = null;
  if (wantsPlaylist && opts.newFolder && fresh.length) {
    const made = await createFolder(userId, playlistTitle || 'Playlist YouTube');
    if (made.error) return made;
    createdFolder = made.folder;
    targetFolderId = createdFolder.id;
  }

  const baseOrder = await MusicTrack.countDocuments({ owner: userId, folder: targetFolderId });
  let docs = [];
  if (fresh.length) {
    docs = await MusicTrack.insertMany(fresh.map((e, i) => ({
      owner: userId,
      folder: targetFolderId,
      title: cleanText(e.title, 120) || e.videoId,
      originalTitle: cleanText(e.title, 120),
      source: 'youtube',
      youtubeId: e.videoId,
      duration: e.duration || 0,
      order: baseOrder + i
    })), { ordered: false });
  }

  return {
    added: docs.map(d => d.toJSON()),
    skipped: entries.length - fresh.length,
    folder: createdFolder,
    truncated
  };
}

// ─── Import d'un fichier audio ───────────────────────
async function addUploadedFile(userId, file, folderId) {
  const discard = () => removeFile(userId, file.filename);

  let targetFolderId = null;
  if (folderId) {
    const folder = await getOwnedFolder(userId, folderId);
    if (!folder) { discard(); return { error: 'folder_not_found', message: 'Dossier introuvable.' }; }
    targetFolderId = folder._id;
  }
  const total = await MusicTrack.countDocuments({ owner: userId });
  if (total >= MAX_TRACKS_PER_USER) { discard(); return { error: 'limit', message: `Limite de ${MAX_TRACKS_PER_USER} musiques atteinte.` }; }

  const originalName = cleanText(fixFilename(file.originalname), 120);
  const title = originalName.replace(/\.[^.]+$/, '') || 'Musique';
  const track = await MusicTrack.create({
    owner: userId,
    folder: targetFolderId,
    title,
    originalTitle: originalName,
    source: 'file',
    filename: file.filename,
    mimeType: file.mimetype,
    size: file.size,
    order: await MusicTrack.countDocuments({ owner: userId, folder: targetFolderId })
  });
  return { track: track.toJSON() };
}

// Durée découverte à la lecture (les fichiers uploadés n'en ont pas à l'import) — mise à jour discrète.
async function setTrackDuration(userId, trackId, duration) {
  const d = Math.round(Number(duration));
  if (!Number.isFinite(d) || d <= 0 || d > 24 * 3600) return null;
  const track = await getOwnedTrack(userId, trackId);
  if (!track) return null;
  track.duration = d;
  await track.save();
  return track.toJSON();
}

module.exports = {
  validId, getLibrary, getOwnedTrack, getOwnedFolder, getTracksOfFolder,
  createFolder, renameFolder, deleteFolder,
  renameTrack, moveTrack, deleteTrack, setTrackDuration,
  importYoutube, addUploadedFile
};
