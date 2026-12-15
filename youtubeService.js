// ============================================
// youtubeService.js — Import et lecture YouTube (extraction côté serveur via yt-dlp)
//
// YouTube refuse (403) qu'un programme autre que yt-dlp lise lui-même l'URL audio directe : seul yt-dlp
// peut télécharger le flux. Deux modes de lecture (variable YT_MODE) :
//
//  - "stream" (défaut) : STREAMING sans disque. En amont, yt-dlp extrait les infos de la vidéo (~5 s, mises
//    de côté : 2 Ko) ; à la lecture il télécharge l'audio et l'écrit sur sa sortie standard, que le serveur
//    relaie immédiatement aux participants (1er octet ~1,5 s, ou instantané si la piste a été préchargée).
//    Les octets déjà reçus sont gardés EN MÉMOIRE (quelques pistes, YT_MEMORY_MAX_MB, 48 Mo par défaut)
//    pour servir les Range (seek, joueur qui arrive en cours de morceau) et les autres participants sans
//    retélécharger. Rien n'est écrit sur disque (hormis ~2 Ko d'infos par vidéo).
//  - "disk" : cache sur disque temporaire (téléchargement complet avant lecture). Gardé en réserve.
//
// Dépendances système : binaire `yt-dlp` (chemin surchargeable via YTDLP_PATH).
// Variables d'environnement facultatives : YOUTUBE_API_KEY (YouTube Data API v3) pour importer des playlists ;
// YT_MODE, YT_MEMORY_MAX_MB (mode stream) ; YT_CACHE_DIR / YT_CACHE_MAX_MB (mode disk).
// ============================================
const { execFile, spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const YTDLP_PATH = process.env.YTDLP_PATH || 'yt-dlp';
// Options supplémentaires de l'exploitant, séparées par des espaces (ex : "--js-runtimes node"). YouTube change
// souvent et yt-dlp avec lui : ceci évite de toucher au code quand une nouvelle option devient nécessaire.
const YTDLP_EXTRA_ARGS = (process.env.YTDLP_EXTRA_ARGS || '').split(/\s+/).filter(Boolean);
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,60}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be']);

const MAX_PLAYLIST_ITEMS = 200;
const DOWNLOAD_TIMEOUT_MS = 180000;
const MAX_CONCURRENT_DOWNLOADS = 3;
const MODE = String(process.env.YT_MODE || 'stream').toLowerCase() === 'disk' ? 'disk' : 'stream';
const MEM_MAX_BYTES = (Number(process.env.YT_MEMORY_MAX_MB) > 0 ? Number(process.env.YT_MEMORY_MAX_MB) : 48) * 1024 * 1024;
const AUDIO_FORMAT = 'bestaudio[ext=m4a]/bestaudio/best';
const CACHE_DIR = path.resolve(process.env.YT_CACHE_DIR || path.join(os.tmpdir(), 'rolemaster-yt-cache'));
const CACHE_TMP_DIR = path.join(CACHE_DIR, '.partial');
const CACHE_MAX_BYTES = (Number(process.env.YT_CACHE_MAX_MB) > 0 ? Number(process.env.YT_CACHE_MAX_MB) : 500) * 1024 * 1024;
const AUDIO_MIME = { m4a: 'audio/mp4', mp4: 'audio/mp4', webm: 'audio/webm', opus: 'audio/ogg', ogg: 'audio/ogg', mp3: 'audio/mpeg', aac: 'audio/aac' };

// ─── Analyse d'un lien collé par le MJ ───────────────
// Retourne { videoId, playlistId } (l'un, l'autre, ou les deux) — null si ce n'est pas un lien YouTube valide.
function parseYoutubeInput(raw) {
  if (typeof raw !== 'string') return null;
  let url;
  try { url = new URL(raw.trim()); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  if (!YOUTUBE_HOSTS.has(url.hostname.toLowerCase())) return null;

  let videoId = null;
  const host = url.hostname.toLowerCase();
  if (host.endsWith('youtu.be')) {
    videoId = url.pathname.split('/')[1] || null;
  } else if (url.pathname === '/watch') {
    videoId = url.searchParams.get('v');
  } else {
    const m = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(url.pathname);
    if (m) videoId = m[1];
  }
  const playlistId = url.searchParams.get('list');

  const result = {
    videoId: videoId && VIDEO_ID_RE.test(videoId) ? videoId : null,
    playlistId: playlistId && PLAYLIST_ID_RE.test(playlistId) ? playlistId : null
  };
  return result.videoId || result.playlistId ? result : null;
}

// ─── Titre d'une vidéo (oEmbed : aucune clé nécessaire) ───
async function fetchVideoInfo(videoId) {
  if (!VIDEO_ID_RE.test(videoId)) return null;
  try {
    const target = `https://www.youtube.com/watch?v=${videoId}`;
    const res = await fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(target)}&format=json`, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const data = await res.json();
    return { videoId, title: String(data.title || '').slice(0, 120) || videoId };
  } catch {
    return null;
  }
}

// "PT1H2M3S" -> secondes
function parseIsoDuration(iso) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || '');
  if (!m) return 0;
  const [, d, h, mi, s] = m.map(v => parseInt(v) || 0);
  return d * 86400 + h * 3600 + mi * 60 + s;
}

function hasApiKey() {
  return !!process.env.YOUTUBE_API_KEY;
}

async function apiGet(endpoint, params) {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${endpoint}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  url.searchParams.set('key', process.env.YOUTUBE_API_KEY);
  const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const reason = body?.error?.errors?.[0]?.reason || res.status;
    const err = new Error(`YouTube API: ${reason}`);
    err.reason = reason;
    err.status = res.status;
    throw err;
  }
  return res.json();
}

// ─── Contenu d'une playlist (YouTube Data API v3) ───
// Retourne { title, items: [{ videoId, title, duration }], truncated } — les vidéos privées/supprimées sont ignorées.
async function fetchPlaylist(playlistId) {
  if (!hasApiKey()) {
    const err = new Error('YOUTUBE_API_KEY manquante');
    err.code = 'no_api_key';
    throw err;
  }
  if (!PLAYLIST_ID_RE.test(playlistId)) throw Object.assign(new Error('Playlist invalide'), { code: 'invalid' });

  // Titre de la playlist (sert à nommer automatiquement le dossier d'import) — échec non bloquant
  let playlistTitle = '';
  try {
    const meta = await apiGet('playlists', { part: 'snippet', id: playlistId });
    playlistTitle = String(meta.items?.[0]?.snippet?.title || '').slice(0, 60);
  } catch { /* le MJ pourra nommer le dossier lui-même */ }

  const items = [];
  let pageToken;
  let truncated = false;
  do {
    const params = { part: 'snippet', playlistId, maxResults: '50' };
    if (pageToken) params.pageToken = pageToken;
    const data = await apiGet('playlistItems', params);
    for (const it of data.items || []) {
      const videoId = it.snippet?.resourceId?.videoId;
      const title = it.snippet?.title;
      if (!videoId || !VIDEO_ID_RE.test(videoId)) continue;
      if (title === 'Private video' || title === 'Deleted video') continue;
      items.push({ videoId, title: String(title || videoId).slice(0, 120), duration: 0 });
    }
    pageToken = data.nextPageToken;
    if (items.length >= MAX_PLAYLIST_ITEMS) { truncated = !!pageToken || items.length > MAX_PLAYLIST_ITEMS; break; }
  } while (pageToken);
  items.length = Math.min(items.length, MAX_PLAYLIST_ITEMS);

  // Durées : un seul appel par lot de 50 vidéos. Échec non bloquant (la durée sera découverte à la lecture).
  for (let i = 0; i < items.length; i += 50) {
    const batch = items.slice(i, i + 50);
    try {
      const data = await apiGet('videos', { part: 'contentDetails', id: batch.map(b => b.videoId).join(','), maxResults: '50' });
      const durations = new Map((data.items || []).map(v => [v.id, parseIsoDuration(v.contentDetails?.duration)]));
      for (const b of batch) b.duration = durations.get(b.videoId) || 0;
    } catch { /* durées facultatives */ }
  }
  return { title: playlistTitle, items, truncated };
}

// ─── Cache audio temporaire (yt-dlp) ───
const cache = new Map();    // videoId -> { file, size, mime, lastUsed }
const inflight = new Map(); // videoId -> Promise (un seul téléchargement par vidéo, même demandé 10 fois)
let running = 0;
const waiting = [];
let cacheReady = false;

function initCache() {
  if (cacheReady) return;
  // Repart d'un cache vide : on ne fait pas confiance à d'éventuels fichiers partiels d'un run précédent.
  fs.rmSync(CACHE_DIR, { recursive: true, force: true });
  fs.mkdirSync(CACHE_TMP_DIR, { recursive: true });
  cacheReady = true;
}

function acquire() {
  if (running < MAX_CONCURRENT_DOWNLOADS) { running++; return Promise.resolve(); }
  return new Promise(resolve => waiting.push(resolve));
}
function release() {
  const next = waiting.shift();
  if (next) next(); else running--;
}

function cachedEntry(videoId) {
  const entry = cache.get(videoId);
  if (!entry) return null;
  if (!fs.existsSync(entry.file)) { cache.delete(videoId); return null; }
  return entry;
}

// true si la vidéo est déjà prête à être servie instantanément
function diskIsCached(videoId) {
  return !!cachedEntry(videoId);
}

function evictIfNeeded(keepId) {
  let total = 0;
  for (const e of cache.values()) total += e.size;
  if (total <= CACHE_MAX_BYTES) return;
  const oldestFirst = [...cache.entries()].filter(([id]) => id !== keepId).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  for (const [id, e] of oldestFirst) {
    if (total <= CACHE_MAX_BYTES) break;
    try { fs.unlinkSync(e.file); } catch { /* en cours de lecture ou déjà supprimé : on retire quand même l'entrée */ }
    cache.delete(id);
    total -= e.size;
  }
}

function runDownload(videoId) {
  return new Promise((resolve, reject) => {
    // Pas de shell : arguments passés tels quels ; videoId est validé en amont par VIDEO_ID_RE et l'URL suit "--".
    execFile(YTDLP_PATH, [
      '-f', AUDIO_FORMAT, '--no-playlist', '--no-warnings', '--no-progress', '--no-part', '--no-mtime',
      '-P', `home:${CACHE_DIR}`, '-P', `temp:${CACHE_TMP_DIR}`, '-o', `${videoId}.%(ext)s`,
      '--print', 'after_move:filepath', '--no-simulate', ...YTDLP_EXTRA_ARGS,
      '--', `https://www.youtube.com/watch?v=${videoId}`
    ], { timeout: DOWNLOAD_TIMEOUT_MS, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        if (err.code === 'ENOENT') return reject(Object.assign(new Error('yt-dlp introuvable sur le serveur'), { code: 'no_ytdlp' }));
        return reject(Object.assign(new Error((stderr || err.message || 'yt-dlp a échoué').toString().trim().split('\n').pop()), { code: 'ytdlp_failed' }));
      }
      const file = stdout.toString().split('\n').map(l => l.trim()).filter(Boolean).pop();
      if (!file || path.dirname(path.resolve(file)) !== CACHE_DIR || !fs.existsSync(file)) {
        return reject(Object.assign(new Error('Aucun fichier audio produit'), { code: 'ytdlp_failed' }));
      }
      resolve(path.resolve(file));
    });
  });
}

// Garantit que l'audio de la vidéo est dans le cache (le télécharge au besoin). Retourne l'entrée du cache.
async function diskEnsure(videoId) {
  if (!VIDEO_ID_RE.test(videoId)) throw Object.assign(new Error('Identifiant invalide'), { code: 'invalid' });
  initCache();
  const hit = cachedEntry(videoId);
  if (hit) { hit.lastUsed = Date.now(); return hit; }
  if (inflight.has(videoId)) return inflight.get(videoId);

  const promise = (async () => {
    await acquire();
    try {
      const file = await runDownload(videoId);
      const ext = path.extname(file).slice(1).toLowerCase();
      const entry = { file, size: fs.statSync(file).size, mime: AUDIO_MIME[ext] || 'application/octet-stream', lastUsed: Date.now() };
      cache.set(videoId, entry);
      evictIfNeeded(videoId);
      return entry;
    } finally {
      release();
      inflight.delete(videoId);
    }
  })();
  inflight.set(videoId, promise);
  return promise;
}

// Préchargement discret (piste suivante, vidéo tout juste importée) : n'échoue jamais, ne bloque personne.
function diskPrefetch(videoId) {
  if (!VIDEO_ID_RE.test(videoId) || diskIsCached(videoId)) return;
  diskEnsure(videoId).catch(err => console.error('[youtube] préchargement:', videoId, err.message));
}

// ─── Lecture par un participant (Range supporté : seek, reprise, synchro) ───
async function diskServe(req, res, videoId) {
  let closed = false;
  res.on('close', () => { closed = true; });
  try {
    const entry = await diskEnsure(videoId);
    if (closed) return; // le client a abandonné pendant l'attente
    res.setHeader('Content-Type', entry.mime);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(entry.file, { dotfiles: 'allow' }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'Fichier introuvable' });
    });
  } catch (err) {
    if (closed) return;
    if (err.code === 'no_ytdlp') return res.status(503).json({ error: 'Lecture YouTube indisponible : yt-dlp n\'est pas installé sur le serveur.' });
    console.error('[youtube] lecture:', videoId, err.message);
    res.status(502).json({ error: 'Impossible de lire cette vidéo.' });
  }
}


// ═══════════════════════════════════════════════════════════════════
// Mode "stream" : yt-dlp -> sortie standard -> mémoire -> participants
// ═══════════════════════════════════════════════════════════════════
const INFO_DIR = path.join(os.tmpdir(), 'rolemaster-yt-info');
// Champs conservés du JSON d'extraction (650 Ko -> ~2 Ko) : de quoi télécharger sans ré-extraire
const INFO_KEEP = ['id', 'title', 'ext', 'url', 'format_id', 'format', 'protocol', 'filesize', 'filesize_approx', 'http_headers', 'duration',
  'acodec', 'vcodec', 'abr', 'extractor', 'extractor_key', 'webpage_url', 'original_url', '_type', 'fulltitle', 'display_id',
  'downloader_options', 'container', 'audio_ext', 'video_ext', 'tbr', 'asr', 'language', 'format_note'];
const INFO_MIN_VALIDITY_MS = 2 * 60 * 1000;
const FETCH_IDLE_TIMEOUT_MS = 30000;
const EXTRACT_TIMEOUT_MS = 60000;

const infos = new Map();       // videoId -> { file, total, approx, mime, expiresAt }
const infoInflight = new Map();
const medias = new Map();      // videoId -> { chunks, received, total, mime, done, failed, waiters, readers, lastUsed }
let infoDirReady = false;

function initInfoDir() {
  if (infoDirReady) return;
  fs.rmSync(INFO_DIR, { recursive: true, force: true });
  fs.mkdirSync(INFO_DIR, { recursive: true });
  infoDirReady = true;
}

function infoValid(videoId) {
  const info = infos.get(videoId);
  return info && info.expiresAt > Date.now() + INFO_MIN_VALIDITY_MS && fs.existsSync(info.file) ? info : null;
}

function runExtract(videoId) {
  return new Promise((resolve, reject) => {
    execFile(YTDLP_PATH, [
      '-j', '-f', AUDIO_FORMAT, '--no-playlist', '--no-warnings', ...YTDLP_EXTRA_ARGS,
      '--', `https://www.youtube.com/watch?v=${videoId}`
    ], { timeout: EXTRACT_TIMEOUT_MS, windowsHide: true, maxBuffer: 40 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) {
        if (err.code === 'ENOENT') return reject(Object.assign(new Error('yt-dlp introuvable sur le serveur'), { code: 'no_ytdlp' }));
        return reject(Object.assign(new Error((stderr || err.message || 'yt-dlp a échoué').toString().trim().split('\n').pop()), { code: 'ytdlp_failed' }));
      }
      try { resolve(JSON.parse(stdout.toString())); }
      catch { reject(Object.assign(new Error('Réponse yt-dlp illisible'), { code: 'ytdlp_failed' })); }
    });
  });
}

// Extrait (une fois, ~5 s) puis mémorise les infos de la vidéo. Déduplique, borné à 3 extractions simultanées.
async function prepareInfo(videoId, { force = false } = {}) {
  if (!VIDEO_ID_RE.test(videoId)) throw Object.assign(new Error('Identifiant invalide'), { code: 'invalid' });
  initInfoDir();
  if (!force) { const ok = infoValid(videoId); if (ok) return ok; }
  if (infoInflight.has(videoId)) return infoInflight.get(videoId);

  const promise = (async () => {
    await acquire();
    try {
      const full = await runExtract(videoId);
      if (!full.url) throw Object.assign(new Error('Aucune URL audio renvoyée'), { code: 'ytdlp_failed' });
      const mini = {};
      for (const k of INFO_KEEP) if (full[k] !== undefined) mini[k] = full[k];
      const file = path.join(INFO_DIR, `${videoId}.json`);
      fs.writeFileSync(file, JSON.stringify(mini));
      let expiresAt = Date.now() + 3 * 3600 * 1000;
      try { const e = Number(new URL(full.url).searchParams.get('expire')); if (e > 0) expiresAt = e * 1000 - 10 * 60 * 1000; } catch { /* durée par défaut */ }
      const ext = String(full.ext || path.extname(file)).toLowerCase();
      const info = {
        file, expiresAt,
        total: Number.isInteger(full.filesize) && full.filesize > 0 ? full.filesize : null, // taille exacte seulement
        approx: Number(full.filesize || full.filesize_approx) || 0,
        mime: AUDIO_MIME[ext] || 'audio/mp4'
      };
      infos.set(videoId, info);
      return info;
    } finally {
      release();
      infoInflight.delete(videoId);
    }
  })();
  infoInflight.set(videoId, promise);
  return promise;
}

function spawnFetch(info) {
  return spawn(YTDLP_PATH, ['--load-info-json', info.file, '-o', '-', '-q', '--no-progress', '--no-warnings', '--no-part', ...YTDLP_EXTRA_ARGS],
    { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

function notifyMedia(m) { for (const w of [...m.waiters]) w(); }

// Télécharge dans m.chunks. Résout true si terminé, false sinon (aucun octet perdu : m.received est cohérent).
function streamInto(m, info) {
  return new Promise((resolve) => {
    const proc = spawnFetch(info);
    let errTail = '';
    let idle = setTimeout(() => proc.kill(), FETCH_IDLE_TIMEOUT_MS);
    proc.stdout.on('data', (d) => {
      clearTimeout(idle); idle = setTimeout(() => proc.kill(), FETCH_IDLE_TIMEOUT_MS);
      m.chunks.push(d); m.received += d.length; notifyMedia(m);
    });
    proc.stderr.on('data', (d) => { errTail = (errTail + d.toString()).slice(-400); });
    proc.on('error', () => { clearTimeout(idle); resolve(false); });
    proc.on('close', (code) => {
      clearTimeout(idle);
      if (code === 0 && m.received > 0) return resolve(true);
      if (errTail) console.error('[youtube] flux:', errTail.trim().split('\n').pop());
      resolve(false);
    });
  });
}

async function fillMedia(videoId, m) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const info = await prepareInfo(videoId, { force: attempt > 0 });
      m.mime = info.mime;
      if (info.total) m.total = info.total;
      if (await streamInto(m, info)) {
        m.chunks = [Buffer.concat(m.chunks)];   // un seul bloc : lectures de Range plus rapides
        m.total = m.received; m.done = true;
        notifyMedia(m); evictMedia();
        return;
      }
    } catch (err) {
      m.error = err;
      if (err.code === 'no_ytdlp') break;
    }
    if (m.received > 0) break; // des octets ont déjà été servis : pas de reprise transparente possible
  }
  m.failed = true;
  medias.delete(videoId);
  notifyMedia(m);
}

function evictMedia() {
  let total = 0;
  for (const m of medias.values()) total += m.received;
  if (total <= MEM_MAX_BYTES) return;
  const candidates = [...medias.entries()].filter(([, m]) => m.done && m.readers === 0).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
  for (const [id, m] of candidates) {
    if (total <= MEM_MAX_BYTES) break;
    medias.delete(id); total -= m.received;
  }
}

// Une piste dépassant la moitié du budget mémoire (longue ambiance de plusieurs heures) n'est pas gardée en
// mémoire : elle est relayée directement, sans seek (voir pipeThrough).
function fitsInMemory(info) { return !info.approx || info.approx <= MEM_MAX_BYTES / 2; }

function getMedia(videoId, info) {
  let m = medias.get(videoId);
  if (m && !m.failed) { m.lastUsed = Date.now(); return m; }
  m = { chunks: [], received: 0, total: info.total, mime: info.mime, done: false, failed: false, error: null, waiters: new Set(), readers: 0, lastUsed: Date.now() };
  medias.set(videoId, m);
  fillMedia(videoId, m);
  return m;
}

function copyBytes(m, pos, maxLen) {
  let offset = 0;
  for (const c of m.chunks) {
    if (pos < offset + c.length) { const from = pos - offset; return c.subarray(from, Math.min(c.length, from + maxLen)); }
    offset += c.length;
  }
  return null;
}

function parseRange(header, total) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header || '').trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start; let end;
  if (m[1] === '') { const n = Number(m[2]); start = Math.max(0, total - n); end = total - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? total - 1 : Math.min(Number(m[2]), total - 1); }
  return { start, end };
}

async function serveFromMemory(req, res, m) {
  let closed = false; let wake = null;
  res.on('close', () => { closed = true; if (wake) wake(); });
  const waitForData = () => new Promise((resolve) => { const w = () => { m.waiters.delete(w); wake = null; resolve(); }; wake = w; m.waiters.add(w); });
  m.readers++;
  try {
    // Sans taille connue d'avance (rare) : pas de Range, flux séquentiel
    let start = 0; let end = null; let status = 200;
    const total = m.total;
    if (total) {
      const r = req.headers.range ? parseRange(req.headers.range, total) : null;
      if (r) {
        if (r.start >= total || r.start > r.end) { res.status(416).set('Content-Range', `bytes */${total}`).end(); return; }
        start = r.start; end = r.end; status = 206;
        res.set('Content-Range', `bytes ${start}-${end}/${total}`);
      } else { end = total - 1; }
      res.set('Content-Length', String(end - start + 1)).set('Accept-Ranges', 'bytes');
    }
    res.status(status).set('Content-Type', m.mime).set('Cache-Control', 'private, max-age=600');

    let pos = start;
    while (!closed && (end === null || pos <= end)) {
      const limit = end === null ? 65536 : Math.min(65536, end - pos + 1);
      const piece = pos < m.received ? copyBytes(m, pos, limit) : null;
      if (piece) {
        pos += piece.length;
        if (!res.write(piece) && !closed) await new Promise((resolve) => { wake = () => { wake = null; resolve(); }; res.once('drain', wake); });
      } else if (m.done || m.failed) break;
      else await waitForData();
    }
    if (closed) return;
    if (end !== null && pos <= end) return res.destroy(); // flux interrompu côté YouTube : le client réessaiera/passera à la suite
    res.end();
  } finally {
    m.readers--; m.lastUsed = Date.now();
  }
}

// Piste trop volumineuse pour la mémoire : yt-dlp -> client, sans tampon ni seek, un téléchargement par auditeur.
function pipeThrough(req, res, info) {
  const proc = spawnFetch(info);
  res.status(200).set('Content-Type', info.mime).set('Cache-Control', 'no-store');
  if (info.total) res.set('Content-Length', String(info.total));
  const stop = () => { try { proc.kill(); } catch { /* déjà terminé */ } };
  res.on('close', stop);
  proc.on('error', () => res.destroy());
  proc.on('close', (code) => { if (code === 0) res.end(); else res.destroy(); });
  proc.stdout.pipe(res, { end: false });
}

async function streamServe(req, res, videoId) {
  let closed = false;
  res.on('close', () => { closed = true; });
  try {
    const info = await prepareInfo(videoId);
    if (closed) return;
    if (!fitsInMemory(info)) return pipeThrough(req, res, info);
    const m = getMedia(videoId, info);
    // Taille connue d'avance : on peut répondre tout de suite, les octets arrivent au fil du téléchargement
    return await serveFromMemory(req, res, m);
  } catch (err) {
    if (closed || res.headersSent) { if (!res.writableEnded) res.destroy(); return; }
    if (err.code === 'no_ytdlp') return res.status(503).json({ error: 'Lecture YouTube indisponible : yt-dlp n\'est pas installé sur le serveur.' });
    console.error('[youtube] lecture:', videoId, err.message);
    res.status(502).json({ error: 'Impossible de lire cette vidéo.' });
  }
}

// ═══════════════ API commune aux deux modes ═══════════════
// Prépare la piste jusqu'à pouvoir la lire sans attente (extraction ~5 s ; en mode disque : téléchargement complet).
async function prepare(videoId) {
  if (MODE === 'disk') { await diskEnsure(videoId); return; }
  const info = await prepareInfo(videoId);
  if (!fitsInMemory(info)) return;
  // On attend les premiers octets : quand la piste est annoncée aux clients, ils démarrent aussitôt (le
  // téléchargement est déjà en cours, ou terminé pour une piste préchargée).
  const m = getMedia(videoId, info);
  if (m.received > 0 || m.done) return;
  await new Promise((resolve) => {
    const timer = setTimeout(done, 15000);
    function done() { clearTimeout(timer); m.waiters.delete(done); resolve(); }
    m.waiters.add(done);
  });
  if (m.failed) throw m.error || Object.assign(new Error('Téléchargement impossible'), { code: 'ytdlp_failed' });
}
function isReady(videoId) {
  if (MODE === 'disk') return diskIsCached(videoId);
  const m = medias.get(videoId);
  if (m && !m.failed && (m.received > 0 || m.done)) return true;
  const info = infoValid(videoId);
  return !!info && !fitsInMemory(info); // piste trop longue pour la mémoire : seule l'extraction est préparée
}
// Préparation discrète en arrière-plan (piste suivante, vidéo tout juste importée) : n'échoue jamais.
function warm(videoId) {
  if (!VIDEO_ID_RE.test(videoId)) return;
  prepare(videoId).catch(err => console.error('[youtube] préchargement:', videoId, err.message));
}
function serveAudio(req, res, videoId) {
  return MODE === 'disk' ? diskServe(req, res, videoId) : streamServe(req, res, videoId);
}

module.exports = { parseYoutubeInput, fetchVideoInfo, fetchPlaylist, hasApiKey, prepare, isReady, warm, serveAudio, parseIsoDuration, VIDEO_ID_RE, MODE };
