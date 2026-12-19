// ============================================
// youtubeService.js — Import de musiques YouTube dans la bibliothèque du MJ
//
// Le serveur ne lit ni ne télécharge plus rien depuis YouTube : il bloque les requêtes venant d'hébergeurs
// (« Sign in to confirm you're not a bot »), et seule la lecture par son lecteur intégré est prévue par ses
// conditions d'utilisation. Chaque navigateur lit donc les vidéos avec l'API IFrame de YouTube
// (public/js/music-sync.js). Ici : analyse des liens collés, titre d'une vidéo (oEmbed, sans clé) et contenu
// d'une playlist (YouTube Data API v3, variable YOUTUBE_API_KEY).
// ============================================
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,60}$/;
const YOUTUBE_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be']);

const MAX_PLAYLIST_ITEMS = 200;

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

module.exports = { parseYoutubeInput, fetchVideoInfo, fetchPlaylist, hasApiKey, parseIsoDuration, VIDEO_ID_RE };
