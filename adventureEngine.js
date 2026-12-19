// ============================================
// adventureEngine.js — État en mémoire des séances Aventure en direct
// ============================================

// roleplayId (string) -> { connectedPlayers, gmSocketId, currentChapterId, liveSceneId, music, openedAt }
const liveSessions = new Map();

function openSeance(roleplayId) {
  if (liveSessions.has(roleplayId)) return liveSessions.get(roleplayId);
  const state = {
    connectedPlayers: new Map(), // socketId -> { userId, characterId, name, icon, tokenMediaId }
    gmSocketId: null,
    currentChapterId: null,
    // Scène (models/Scene.js) que voient les joueurs. Le MJ prépare les autres dans ses onglets
    // sans que rien ne leur parvienne : seuls les changements de CETTE scène leur sont relayés.
    liveSceneId: null,
    // Masquage de la scène en direct (écran « Le MJ prépare la scène… » chez les joueurs), sans
    // changer de scène. Montrer une scène (adv:gm:showScene) la rend toujours visible.
    mapVisible: false,
    music: newMusicState(), // lecteur de musique de la séance (file, boucle, aléatoire, position) — voir plus bas
    journal: [], // journal de groupe : chat + jets de dé/compétences, { id, kind, visibility, authorName, authorIcon, authorTokenMediaId, ... }
    initiative: { round: 1, currentTurnId: null, entries: [] }, // suivi d'initiative de combat, transitoire comme le reste de la séance
    openedAt: Date.now()
  };
  liveSessions.set(roleplayId, state);
  return state;
}

function addInitiativeEntry(seance, { kind, entityId, name, icon, tokenMediaId, tokenColor }) {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const score = rollDice(1, 20).rolls[0];
  const entry = { id, kind, entityId, name, icon: icon || '', tokenMediaId: tokenMediaId || null, tokenColor: tokenColor || '#c9a227', score };
  seance.initiative.entries.push(entry);
  seance.initiative.entries.sort((a, b) => b.score - a.score);
  return entry;
}

function setInitiativeScore(seance, entryId, score) {
  const entry = seance.initiative.entries.find(e => e.id === entryId);
  if (!entry) return null;
  entry.score = Math.max(-999, Math.min(999, parseInt(score) || 0));
  seance.initiative.entries.sort((a, b) => b.score - a.score);
  return entry;
}

function removeInitiativeEntry(seance, entryId) {
  const before = seance.initiative.entries.length;
  seance.initiative.entries = seance.initiative.entries.filter(e => e.id !== entryId);
  if (seance.initiative.currentTurnId === entryId) {
    seance.initiative.currentTurnId = seance.initiative.entries[0]?.id || null;
  }
  return seance.initiative.entries.length !== before;
}

// Avance au participant suivant dans l'ordre trié par score — repère par id (pas par index) pour
// rester correct même si les scores ont été réordonnés depuis le tour précédent. Un tour complet
// (retour au premier participant) incrémente le compteur de round.
function nextInitiativeTurn(seance) {
  const entries = seance.initiative.entries;
  if (!entries.length) { seance.initiative.currentTurnId = null; return seance.initiative; }
  const idx = entries.findIndex(e => e.id === seance.initiative.currentTurnId);
  const nextIdx = idx === -1 ? 0 : (idx + 1) % entries.length;
  if (idx !== -1 && nextIdx === 0) seance.initiative.round += 1;
  seance.initiative.currentTurnId = entries[nextIdx].id;
  return seance.initiative;
}

function resetInitiative(seance) {
  seance.initiative = { round: 1, currentTurnId: null, entries: [] };
  return seance.initiative;
}

// ─── Lecteur de musique de la séance ─────────────────
// Le serveur est la source de vérité de ce qui se joue (le MJ pilote, joueurs et MJ écoutent).
// La position n'est jamais stockée telle quelle : on garde `position` (secondes) valable à l'instant
// `startedAt` ; tant que ça joue, la position courante = position + temps écoulé. Les clients reçoivent
// la position déjà calculée (pas d'horodatage à comparer entre horloges différentes).
//
// Une piste de la file est un instantané { id, title, source, duration, url } figé au lancement :
// renommer ou supprimer une musique pendant qu'elle joue ne casse donc pas la lecture en cours.
const LOOP_MODES = ['off', 'all', 'one'];
const PREV_RESTART_THRESHOLD_S = 3; // "précédent" après 3 s de lecture = recommencer la piste, comme tout lecteur

function newMusicState() {
  return {
    queue: [],
    index: -1,
    status: 'stopped', // 'playing' | 'paused' | 'stopped'
    position: 0,
    startedAt: null,
    loop: 'off',
    shuffle: false,
    source: null, // { folderId, folderName } — d'où vient la file, pour l'affichage ("🎲 Épique")
    // Incrémenté à chaque (re)démarrage de piste et à chaque seek demandé par le MJ. Les clients ne
    // recalent normalement leur lecteur qu'au-delà d'une tolérance de dérive (voir music-sync.js) ;
    // un changement d'epoch signale au contraire un saut voulu, à appliquer même s'il est petit.
    epoch: 0,
    // true tant que le serveur prépare l'audio de la piste courante (téléchargement YouTube) : la lecture
    // démarre pour tout le monde en même temps, une fois la piste prête (voir settleMusic dans server.js).
    loading: false
  };
}

function shuffled(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function musicPosition(music) {
  if (music.status !== 'playing' || music.startedAt === null) return music.position;
  const pos = music.position + (Date.now() - music.startedAt) / 1000;
  const duration = music.queue[music.index]?.duration || 0;
  return duration > 0 ? Math.min(pos, duration) : pos;
}

function startTrack(music, index) {
  music.index = index;
  music.position = 0;
  music.startedAt = Date.now();
  music.status = 'playing';
  music.loading = false;
  music.epoch++;
}

// Lance une file : `tracks` dans l'ordre d'affichage, démarrage sur `startTrackId` (ou la première
// piste). Avec shuffle, la file est mélangée et la piste de départ passe en tête.
function musicPlayQueue(seance, tracks, { startTrackId = null, shuffle = seance.music.shuffle, source = null } = {}) {
  const music = seance.music;
  if (!tracks.length) return false;
  let queue = shuffle ? shuffled(tracks) : [...tracks];
  let startIndex = 0;
  if (startTrackId) {
    const found = queue.findIndex(t => t.id === startTrackId);
    if (found === -1) return false;
    if (shuffle) { [queue[0], queue[found]] = [queue[found], queue[0]]; startIndex = 0; } else { startIndex = found; }
  }
  music.queue = queue;
  music.shuffle = !!shuffle;
  music.source = source;
  startTrack(music, startIndex);
  return true;
}

function musicPause(seance) {
  const music = seance.music;
  if (music.status !== 'playing') return false;
  music.position = musicPosition(music);
  music.startedAt = null;
  music.status = 'paused';
  return true;
}

function musicResume(seance) {
  const music = seance.music;
  if (music.status !== 'paused') return false;
  music.startedAt = Date.now();
  music.status = 'playing';
  return true;
}

function musicStop(seance) {
  const { loop, shuffle, epoch } = seance.music; // les préférences du MJ survivent à l'arrêt
  seance.music = { ...newMusicState(), loop, shuffle, epoch: epoch + 1 };
}

function musicSeek(seance, seconds) {
  const music = seance.music;
  if (music.status === 'stopped') return false;
  const duration = music.queue[music.index]?.duration || 0;
  let pos = Math.max(0, Number(seconds) || 0);
  if (duration > 0) pos = Math.min(pos, duration);
  music.position = pos;
  music.startedAt = music.status === 'playing' ? Date.now() : null;
  music.epoch++;
  return true;
}

// Piste suivante. `auto` = la piste vient de se terminer d'elle-même (la boucle "une piste" ne
// s'applique alors que dans ce cas : un clic manuel sur "suivant" passe bien à la piste d'après).
// Retourne false si la file est terminée (la lecture s'arrête).
function musicNext(seance, { auto = false } = {}) {
  const music = seance.music;
  if (music.status === 'stopped' || !music.queue.length) return false;
  if (auto && music.loop === 'one') { startTrack(music, music.index); return true; }

  let next = music.index + 1;
  if (next >= music.queue.length) {
    if (music.loop === 'off' && auto) { music.status = 'stopped'; music.startedAt = null; music.position = 0; return false; }
    // Fin de file : on reboucle (loop 'all', ou "suivant" manuel). En mode aléatoire on retire au sort un nouvel ordre.
    if (music.shuffle) {
      const last = music.queue[music.index];
      music.queue = shuffled(music.queue);
      // évite de rejouer deux fois de suite la même piste au passage d'un tour à l'autre
      if (music.queue.length > 1 && music.queue[0].id === last.id) [music.queue[0], music.queue[1]] = [music.queue[1], music.queue[0]];
    }
    next = 0;
  }
  startTrack(music, next);
  return true;
}

function musicPrev(seance) {
  const music = seance.music;
  if (music.status === 'stopped' || !music.queue.length) return false;
  if (musicPosition(music) > PREV_RESTART_THRESHOLD_S || music.queue.length === 1) { startTrack(music, music.index); return true; }
  const prev = music.index - 1 >= 0 ? music.index - 1 : music.queue.length - 1;
  startTrack(music, prev);
  return true;
}

function musicSetLoop(seance, mode) {
  if (!LOOP_MODES.includes(mode)) return false;
  seance.music.loop = mode;
  return true;
}

function musicSetShuffle(seance, shuffle) {
  const music = seance.music;
  music.shuffle = !!shuffle;
  // En cours de lecture, on mélange seulement ce qui reste à jouer (la piste courante ne bouge pas).
  if (music.status !== 'stopped' && music.queue.length > 1) {
    const current = music.queue[music.index];
    const rest = music.queue.filter((_, i) => i !== music.index);
    music.queue = [current, ...(music.shuffle ? shuffled(rest) : rest)];
    music.index = 0;
  }
  return true;
}

// Vue envoyée aux clients (MJ et joueurs) — jamais la file complète, seulement ce qu'il faut afficher/jouer.
function musicPublicState(seance) {
  const music = seance?.music || newMusicState();
  const current = music.status === 'stopped' ? null : (music.queue[music.index] || null);
  // Seulement ce que les clients ont besoin de connaître : l'URL d'écoute d'un fichier, ou l'identifiant
  // de la vidéo YouTube que chaque navigateur lit avec le lecteur intégré de YouTube.
  const track = current && (current.source === 'youtube'
    ? { id: current.id, title: current.title, source: 'youtube', youtubeId: current.youtubeId, duration: current.duration }
    : { id: current.id, title: current.title, source: current.source, duration: current.duration, url: current.url });
  return {
    status: music.status,
    loading: !!music.loading,
    track,
    position: track ? musicPosition(music) : 0,
    index: music.index,
    queueLength: music.queue.length,
    loop: music.loop,
    shuffle: music.shuffle,
    source: music.source,
    epoch: music.epoch
  };
}

const JOURNAL_MAX_ENTRIES = 100;

function addJournalEntry(seance, entry) {
  const full = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8), createdAt: Date.now(), ...entry };
  seance.journal.push(full);
  if (seance.journal.length > JOURNAL_MAX_ENTRIES) seance.journal.shift();
  return full;
}

function closeSeance(roleplayId) {
  liveSessions.delete(roleplayId);
}

function getSeance(roleplayId) {
  return liveSessions.get(roleplayId) || null;
}

function isLive(roleplayId) {
  return liveSessions.has(roleplayId);
}

function rollDice(count, sides) {
  const safeCount = Math.min(Math.max(parseInt(count) || 1, 1), 20);
  const safeSides = Math.min(Math.max(parseInt(sides) || 100, 2), 1000);
  const rolls = Array.from({ length: safeCount }, () => 1 + Math.floor(Math.random() * safeSides));
  return { rolls, total: rolls.reduce((a, b) => a + b, 0), count: safeCount, sides: safeSides };
}

module.exports = {
  liveSessions, openSeance, closeSeance, getSeance, isLive, rollDice, addJournalEntry,
  addInitiativeEntry, setInitiativeScore, removeInitiativeEntry, nextInitiativeTurn, resetInitiative,
  musicPlayQueue, musicPause, musicResume, musicStop, musicSeek, musicNext, musicPrev,
  musicSetLoop, musicSetShuffle, musicPublicState, musicPosition
};
