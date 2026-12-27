// ============================================
// server.js — RPManager — Serveur principal
// ============================================
require('dotenv').config();

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const path = require('path');
const os = require('os');
const { randomBytes, randomInt } = require('crypto');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const session = require('express-session');
const cookieParser = require('cookie-parser');
const { MongoStore } = require('connect-mongo');
const { GameEngine } = require('./gameEngine');
const rp = require('./roleplaysManager');
const { connectDB, MONGODB_URI } = require('./db');
const User = require('./models/User');
const { router: authRouter, requireAuth, readVgamesProfile } = require('./auth');
const { router: adventuresRouter, hooks: adventuresHooks } = require('./adventures');
const DiceFormula = require('./public/js/dice-formula');
const { router: musicRouter } = require('./musicRoutes');
const musicLibrary = require('./musicLibrary');
const { SUCCES, crediterSucces, estReussiteCritique } = require('./vgamesXp');
const adv = require('./adventuresManager');
const adventureEngine = require('./adventureEngine');
const Roleplay = require('./models/Roleplay');
const AdventureCharacter = require('./models/AdventureCharacter');

const app = express();

const CORS_ORIGINS = (process.env.CORS_ORIGINS || 'http://localhost:3003').split(',');

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: CORS_ORIGINS } });

const PORT = process.env.PORT || 3001;
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET) {
  console.error('SESSION_SECRET manquant dans .env — arrêt.');
  process.exit(1);
}

// Active sessions: code -> { engine, roleplay, gmSecret, gmSocketId }
const sessions = new Map();

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code;
  do {
    const buf = randomBytes(6);
    code = Array.from(buf).map(b => chars[b % chars.length]).join('');
  } while (sessions.has(code));
  return code;
}

// ─── Middleware ──────────────────────────────────────
// Referrer-Policy : helmet envoie « no-referrer » par défaut, mais le lecteur YouTube intégré refuse de lire
// sans référent (erreur 153). « strict-origin-when-cross-origin » n'envoie que l'origine du site aux tiers.
app.use(helmet({ contentSecurityPolicy: false, referrerPolicy: { policy: 'strict-origin-when-cross-origin' } }));
// D12 : les fichiers statiques non HTML de public/ (feuilles, scripts, polices, icônes)
// sont servis AVANT le limiteur et ne consomment plus le quota. Liste blanche d'extensions
// testée sur le chemin décodé : les pages HTML (/, /login, /legal, *.html…), l'API et tout
// fichier absent continuent de passer par le limiteur ci-dessous (même seuil, même message).
const servirPublic = express.static(path.join(__dirname, 'public'));
// PixiJS (rendu WebGL des effets sur la carte, public/js/effets-pixi.js), servi tel qu'installé par pnpm :
// la version est celle de package.json, jamais un CDN.
const PIXI_DIST = path.join(__dirname, 'node_modules', 'pixi.js', 'dist');
app.get('/vendor/pixi.min.js', (req, res) => res.sendFile('pixi.min.js', { root: PIXI_DIST, maxAge: '7d' }));
app.get('/vendor/pixi.min.js.map', (req, res) => res.sendFile('pixi.min.js.map', { root: PIXI_DIST, maxAge: '7d' }));
const EXTENSIONS_STATIQUES = /\.(css|js|mjs|map|svg|woff2?|ttf|otf|png|jpe?g|gif|webp|ico|txt)$/i;
app.use((req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();
  let chemin;
  try { chemin = decodeURIComponent(req.path); } catch { return next(); }
  if (!EXTENSIONS_STATIQUES.test(chemin)) return next();
  servirPublic(req, res, next);
});
app.use(rateLimit({
  windowMs: 1 * 60 * 1000,
  max: 100,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Trop de requêtes' },
  // Une balise <audio> fait plusieurs requêtes Range par piste : on les exclut du quota global
  // (elles restent protégées par l'authentification et l'appartenance à l'aventure).
  skip: (req) => /^\/api\/adventures\/[^/]+\/music\/[^/]+\/stream$/.test(req.path),
}));
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

const sessionMiddleware = session({
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  store: MongoStore.create({ mongoUrl: MONGODB_URI, collectionName: 'sessions' }),
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: 'auto', // cookie sécurisé uniquement si la requête arrive en HTTPS (direct ou via reverse proxy)
    maxAge: 30 * 24 * 60 * 60 * 1000
  }
});
app.use(sessionMiddleware);
// Rend req.session disponible sur les sockets Aventure (socket.request.session) —
// les handlers gm:*/player: * existants ne le lisent jamais, comportement OneShot inchangé.
io.engine.use(sessionMiddleware);

// Reconnecte silencieusement une session RoleMaster à partir du cookie VGAMES,
// seulement si un compte est déjà lié (vgamesId) — ne crée jamais de compte ici,
// pour laisser à un utilisateur avec un ancien compte la chance de le lier
// via "Lier mon compte VGAMES" plutôt que de se retrouver avec un compte miroir
// tout neuf créé silencieusement à sa première visite (voir auth.js).
//
// La session suit aussi le compte VGAMES : se connecter à VGAMES avec un autre compte change le compte
// RoleMaster au lieu de garder l'ancienne session (req.session.vgamesId retient le compte VGAMES
// auquel la session correspond, pour ne pas relire la base à chaque requête).
async function syncVgamesSession(req, res, next) {
  const profile = readVgamesProfile(req);
  if (!profile) return next();
  if (req.session.userId && req.session.vgamesId === profile.id) return next();
  try {
    const linked = await User.findOne({ vgamesId: profile.id });
    if (linked) {
      req.session.userId = linked._id.toString();
      req.session.username = linked.username;
      req.session.vgamesId = profile.id;
    } else if (req.session.userId) {
      // Session ouverte pour un autre compte VGAMES : on la quitte (le nouveau compte n'est pas encore lié).
      const current = await User.findById(req.session.userId).select('vgamesId');
      if (current?.vgamesId && current.vgamesId !== profile.id) {
        delete req.session.userId;
        delete req.session.username;
        delete req.session.vgamesId;
      }
    }
  } catch (e) {
    console.error('Erreur syncVgamesSession:', e);
  }
  next();
}
app.use(syncVgamesSession);

app.use(servirPublic);

// ─── API Auth ────────────────────────────────────────
app.use('/api/auth', authRouter);

// ─── API Aventures ───────────────────────────────────
app.use('/api/adventures', adventuresRouter);

// ─── API Bibliothèque musicale (par utilisateur) ─────
app.use('/api/music', musicRouter);

// ─── API Roleplays ───────────────────────────────────
app.get('/api/roleplays', requireAuth, async (req, res) => {
  res.json(await rp.getAllRoleplays(req.session.userId));
});

app.get('/api/roleplays/:id', requireAuth, async (req, res) => {
  const data = await rp.getRoleplay(req.params.id, req.session.userId);
  if (!data) return res.status(404).json({ error: 'Introuvable' });
  res.json(data);
});

app.post('/api/roleplays', requireAuth, async (req, res) => {
  try {
    const data = await rp.createRoleplay(req.body, req.session.userId);
    res.status(201).json(data);
    if (data.type === 'aventure') crediterSucces(req.session.userId, SUCCES.premiereCampagne);
  } catch (e) {
    console.error('Erreur:', e);
    res.status(400).json({ error: 'Données invalides' });
  }
});

app.put('/api/roleplays/:id', requireAuth, async (req, res) => {
  try {
    const before = await rp.getRoleplay(req.params.id, req.session.userId);
    const data = await rp.updateRoleplay(req.params.id, req.body, req.session.userId);
    if (!data) return res.status(404).json({ error: 'Introuvable' });

    if (data.type === 'aventure' && req.body.statDefinitions !== undefined) {
      await adv.syncStatDefinitions(req.params.id, before?.statDefinitions, data.statDefinitions);
    }

    res.json(data);
  } catch (e) {
    console.error('Erreur:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

app.delete('/api/roleplays/:id', requireAuth, async (req, res) => {
  for (const [, session] of sessions) {
    if (session.roleplay.id === req.params.id) {
      return res.status(409).json({ error: 'Une session est en cours pour ce roleplay.' });
    }
  }
  try {
    const ok = await rp.deleteRoleplay(req.params.id, req.session.userId);
    if (!ok) return res.status(404).json({ error: 'Introuvable' });
    res.json({ success: true });
  } catch (e) {
    console.error('Erreur:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ─── API Sessions ────────────────────────────────────
app.post('/api/sessions', (req, res) => {
  try {
    const roleplay = req.body.roleplay;
    if (!roleplay || !roleplay.name) {
      return res.status(400).json({ error: 'Données du roleplay invalides.' });
    }
    if (!roleplay.characters?.length) {
      return res.status(400).json({ error: 'Ce roleplay n\'a aucun personnage.' });
    }

    const code = generateCode();
    const gmSecret = randomBytes(16).toString('hex');
    sessions.set(code, { engine: new GameEngine(roleplay), roleplay, gmSecret, gmSocketId: null });

    res.json({
      code,
      gmSecret,
      roleplay: { id: roleplay.id, name: roleplay.name, themeColor: roleplay.themeColor }
    });
  } catch (e) {
    console.error('Erreur:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

app.get('/api/sessions/:code', (req, res) => {
  const session = sessions.get(req.params.code.toUpperCase());
  if (!session) return res.status(404).json({ error: 'Session introuvable' });
  res.json({
    code: req.params.code.toUpperCase(),
    roleplay: { id: session.roleplay.id, name: session.roleplay.name, themeColor: session.roleplay.themeColor },
    phase: session.engine.phase,
    playerCount: session.engine.getConnectedPlayerCount()
  });
});

app.delete('/api/sessions/:code', (req, res) => {
  try {
    const code = req.params.code.toUpperCase();
    if (!sessions.has(code)) return res.status(404).json({ error: 'Session introuvable' });
    sessions.delete(code);
    res.json({ success: true });
  } catch (e) {
    console.error('Erreur:', e);
    res.status(500).json({ error: 'Erreur serveur' });
  }
});

// ─── Pages ───────────────────────────────────────────
app.get('/login', (req, res) => res.sendFile(path.join(__dirname, 'public', 'login.html')));
// Plus d'inscription locale — tous les nouveaux comptes passent par VGAMES.
app.get('/register', (req, res) => res.redirect(`${process.env.VGAMES_URL || 'http://localhost:3000'}/signup`));
app.get('/legal', (req, res) => res.sendFile(path.join(__dirname, 'public', 'legal.html')));
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/editor', (req, res) => res.sendFile(path.join(__dirname, 'public', 'editor.html')));
app.get('/editor/:id', (req, res) => res.sendFile(path.join(__dirname, 'public', 'editor.html')));
app.get('/gm/:code', (req, res) => res.sendFile(path.join(__dirname, 'public', 'gm.html')));
app.get('/player/:code', (req, res) => res.sendFile(path.join(__dirname, 'public', 'player.html')));
app.get('/aventure-editor', (req, res) => res.sendFile(path.join(__dirname, 'public', 'aventure-editor.html')));
app.get('/aventure-editor/:id', (req, res) => res.sendFile(path.join(__dirname, 'public', 'aventure-editor.html')));
app.get('/adventure/:code', (req, res) => res.sendFile(path.join(__dirname, 'public', 'adventure.html')));
app.get('/adventure-gm/:id', (req, res) => res.sendFile(path.join(__dirname, 'public', 'adventure-gm.html')));

// ─── Aventure — helpers d'état temps réel ─────────────
async function buildAdventureGmState(roleplayId) {
  const roleplayDoc = await Roleplay.findById(roleplayId);
  if (roleplayDoc) await roleplayDoc.populate('members', 'username');
  const seance = adventureEngine.getSeance(roleplayId);
  const characters = await AdventureCharacter.find({ roleplay: roleplayId }).populate('player', 'username');
  // Toutes les scènes (onglets ouverts ET fermés), avec leur placement complet : le MJ passe d'un
  // onglet à l'autre sans aller-retour serveur.
  const scenes = await adv.listScenes(roleplayId);
  // La scène en direct a pu disparaître (carte supprimée depuis l'éditeur) : la séance l'oublie.
  if (seance?.liveSceneId && !scenes.some(s => s.id === seance.liveSceneId)) {
    seance.liveSceneId = null;
    seance.mapVisible = false;
  }
  return {
    roleplay: roleplayDoc ? { id: roleplayDoc._id.toString(), name: roleplayDoc.name, themeColor: roleplayDoc.themeColor, statDefinitions: roleplayDoc.statDefinitions, statModifiersEnabled: roleplayDoc.statModifiersEnabled } : null,
    chapters: roleplayDoc?.chapters || [],
    npcs: roleplayDoc?.npcs || [],
    // Membres ayant résolu le lien d'invitation (avec ou sans personnage) — sert au MJ pour
    // attribuer un PNJ à l'un d'eux.
    members: roleplayDoc ? roleplayDoc.members.map(m => ({ id: m._id.toString(), username: m.username })) : [],
    isLive: !!seance,
    connectedPlayers: seance ? [...seance.connectedPlayers.values()] : [],
    liveSceneId: seance?.liveSceneId || null,
    mapVisible: seance?.mapVisible || false,
    music: adventureEngine.musicPublicState(seance),
    scenes,
    initiative: seance?.initiative || null,
    journal: seance?.journal || [], // le MJ voit tout, y compris les jets de compétence PNJ cachés
    characters: characters.map(c => {
      const j = c.toJSON();
      j.playerUsername = c.player?.username;
      j.playerId = c.player?._id ? String(c.player._id) : null;
      return j;
    })
  };
}

// ─── Scènes : ce que voient les joueurs ───────────────
// Les joueurs ne voient qu'UNE scène : celle en direct (seance.liveSceneId), et seulement si elle
// n'est pas masquée. Les onglets que le MJ prépare ne leur envoient jamais rien.
function playersSeeScene(roleplayId, sceneId) {
  const seance = adventureEngine.getSeance(roleplayId);
  return !!(seance && seance.mapVisible && seance.liveSceneId && sceneId && seance.liveSceneId === String(sceneId));
}

// Salles à prévenir d'un changement sur une scène : toujours le MJ, les joueurs si elle est en direct.
function sceneRooms(roleplayId, sceneId) {
  const rooms = [`adv-gm:${roleplayId}`];
  if (playersSeeScene(roleplayId, sceneId)) rooms.push(`adv-players:${roleplayId}`);
  return rooms;
}

// Scène en direct telle qu'envoyée aux joueurs (image, placement, brouillard, grille), ou null si
// rien n'est montré.
// En lumière dynamique, les jetons de PNJ qu'aucun personnage joueur ne voit sont retirés.
// viewer : { userId, characterIds } du joueur qui la reçoit (vision séparée : ses jetons, sa mémoire).
async function liveScenePayload(roleplayId, seance, viewer = null) {
  if (!seance || !seance.mapVisible || !seance.liveSceneId) return null;
  let scene = await adv.getScene(roleplayId, seance.liveSceneId);
  if (!scene) return null;
  sceneModes.set(String(scene._id), adv.isDynamic(scene) ? 'dynamic' : 'fog');
  if (adv.isDynamic(scene)) {
    const maj = await adv.updateExplored(roleplayId, scene._id);
    if (maj) scene = maj.scene;
  }
  const j = scene.toJSON();
  return {
    sceneId: j.id,
    mediaId: j.mapMediaId,
    url: `/api/adventures/${roleplayId}/media/${j.mapMediaId}/file`,
    mimeType: await adv.getMediaMime(roleplayId, j.mapMediaId),
    tokenPositions: adv.playerTokenPositions(scene, viewer),
    fog: adv.toFogState(scene),
    spawnZones: adv.spawnZones(scene),
    lighting: adv.lightingStateFor(scene, viewer || { userId: null, characterIds: new Set() }),
    gridSize: j.gridSize || 20
  };
}

// Mode de lumière des scènes déjà lues (id → 'fog' | 'dynamic') : le glisser d'un jeton, très
// fréquent, décide sans relire la base s'il peut être relayé aux joueurs.
const sceneModes = new Map();

// Lumière dynamique : murs, portes, mode et cases explorées d'une scène, au MJ et, si la scène est en
// direct, aux joueurs.
function emitLighting(roleplayId, scene) {
  sceneModes.set(String(scene._id), adv.isDynamic(scene) ? 'dynamic' : 'fog');
  const sceneId = String(scene._id);
  io.to(`adv-gm:${roleplayId}`).emit('adv:lighting:state', { sceneId, ...adv.lightingStateFor(scene) });
  if (!playersSeeScene(roleplayId, sceneId)) return;
  for (const v of playerViewers(roleplayId)) io.to(v.socketId).emit('adv:lighting:state', { sceneId, ...adv.lightingStateFor(scene, v) });
}

// Joueurs connectés à la séance, chacun avec ses personnages : la vision séparée se calcule pour
// chacun d'eux.
function playerViewers(roleplayId) {
  const seance = adventureEngine.getSeance(roleplayId);
  if (!seance) return [];
  return [...seance.connectedPlayers.entries()].map(([socketId, info]) => ({
    socketId, userId: String(info.userId), characterIds: new Set((info.characters || []).map(c => c.id))
  }));
}

// Événement sur un PNJ (rotation, effet) : le MJ le reçoit toujours ; chaque joueur, seulement si le
// PNJ est vu (par le groupe, ou en vision séparée par ses propres personnages). Sinon il reçoit
// hidden (ou rien si hidden est null).
function emitNpcEvent(roleplayId, scene, characterId, event, payload, hidden = null) {
  const sceneId = String(scene._id);
  io.to(`adv-gm:${roleplayId}`).emit(event, payload);
  if (!playersSeeScene(roleplayId, sceneId)) return;
  if (adv.isShared(scene) || !adv.isDynamic(scene)) {
    const vu = adv.isNpcVisibleToPlayers(scene, characterId);
    if (vu || hidden) io.to(`adv-players:${roleplayId}`).emit(event, vu ? payload : hidden);
    return;
  }
  for (const v of playerViewers(roleplayId)) {
    const vu = adv.isNpcVisibleToPlayers(scene, characterId, v);
    if (vu || hidden) io.to(v.socketId).emit(event, vu ? payload : hidden);
  }
}

// Après un déplacement, une porte ou un mur sur la scène en direct : nouvelles cases explorées, et
// jetons que les joueurs ont le droit de voir (un PNJ entre ou sort de leur champ de vision).
async function refreshPlayerVision(roleplayId, sceneId) {
  if (!playersSeeScene(roleplayId, sceneId)) return;
  try {
    const maj = await adv.updateExplored(roleplayId, sceneId);
    const scene = maj ? maj.scene : await adv.getScene(roleplayId, sceneId);
    if (!scene) return;
    const id = String(sceneId);
    const shared = adv.isShared(scene);
    const parJoueur = maj ? adv.lightingStateFor(scene).exploredByPlayer : {};
    if (maj) io.to(`adv-gm:${roleplayId}`).emit('adv:lighting:explored', { sceneId: id, explored: scene.explored, exploredByPlayer: parJoueur });
    for (const v of playerViewers(roleplayId)) {
      if (maj && (shared ? maj.shared : maj.players.includes(v.userId))) {
        io.to(v.socketId).emit('adv:lighting:explored', { sceneId: id, explored: shared ? scene.explored : (parJoueur[v.userId] || []) });
      }
      io.to(v.socketId).emit('adv:player:tokens', { sceneId: id, tokenPositions: adv.playerTokenPositions(scene, v) });
    }
  } catch (err) {
    console.error('[lumière] vision des joueurs non recalculée :', err.message);
  }
}

async function emitLiveSceneToPlayers(roleplayId) {
  const seance = adventureEngine.getSeance(roleplayId);
  const live = await liveScenePayload(roleplayId, seance);
  if (!live) { io.to(`adv-players:${roleplayId}`).emit('adv:player:mapHidden'); return; }
  const partyMembers = await adv.listPartyMembers(roleplayId);
  const npcRoster = await adv.listNpcRoster(roleplayId);
  // Chaque joueur reçoit les jetons et la mémoire d'exploration qui le concernent (vision séparée).
  for (const v of playerViewers(roleplayId)) {
    const perso = await liveScenePayload(roleplayId, seance, v);
    if (perso) io.to(v.socketId).emit('adv:player:nowShowing', { ...perso, partyMembers, npcRoster });
  }
}

// Instantané d'une piste de la bibliothèque tel qu'envoyé aux clients. Fichier : l'URL passe toujours par
// la route d'écoute de l'aventure (qui vérifie l'appartenance), jamais par un chemin de fichier. YouTube :
// l'identifiant de la vidéo, que chaque navigateur lit avec le lecteur intégré de YouTube (music-sync.js).
function toPlayableTrack(roleplayId, t) {
  if (t.source === 'youtube') return { id: t.id, title: t.title, source: 'youtube', youtubeId: t.youtubeId, duration: t.duration || 0 };
  return { id: t.id, title: t.title, source: t.source, duration: t.duration || 0, url: `/api/adventures/${roleplayId}/music/${t.id}/stream` };
}

function broadcastMusicState(roleplayId) {
  const seance = adventureEngine.getSeance(roleplayId);
  if (!seance) return;
  io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:music:state', adventureEngine.musicPublicState(seance));
}

// À appeler après tout changement de piste (lecture, suivant, précédent, fin de piste...). Plus rien à préparer
// côté serveur : les fichiers sont servis tels quels et YouTube est lu par le lecteur intégré de chaque
// navigateur. On garde ce point d'entrée unique pour les changements de piste.
function settleMusic(roleplayId) {
  broadcastMusicState(roleplayId);
}

function notifyAdventureCharacterUpdate(roleplayId, character) {
  const seance = adventureEngine.getSeance(roleplayId);
  if (!seance) return;
  for (const [socketId, info] of seance.connectedPlayers) {
    if (info.characters?.some(c => c.id === character.id)) {
      io.to(socketId).emit('adv:player:characterUpdated', character);
    }
  }
}

// L'image active d'un personnage a changé (galerie d'images, REST) : tout le monde voit le nouveau
// jeton en direct, sur toutes les scènes et dans l'initiative. Les messages déjà envoyés gardent
// l'image qu'ils avaient. Hors séance, seul l'écran du MJ est rafraîchi.
adventuresHooks.onTokenImageChanged = async (roleplayId, kind, entity) => {
  const tokenMediaId = entity.tokenMediaId || null;
  const seance = adventureEngine.getSeance(roleplayId);
  if (seance) {
    // Copies tenues par la séance : personnages des joueurs connectés (auteur des messages)…
    for (const [, info] of seance.connectedPlayers) {
      const c = info.characters?.find(ch => ch.id === entity.id);
      if (c) c.tokenMediaId = tokenMediaId;
    }
    // … et entrées d'initiative.
    const entries = seance.initiative.entries.filter(e => e.entityId === entity.id);
    entries.forEach(e => { e.tokenMediaId = tokenMediaId; });
    if (entries.length) io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:initiative:state', seance.initiative);
    if (kind === 'character') notifyAdventureCharacterUpdate(roleplayId, entity);
  }
  io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:entity:tokenImage', {
    characterId: entity.id, kind: kind === 'npc' ? 'npc' : 'character', tokenMediaId
  });
  io.to(`adv-gm:${roleplayId}`).emit('adv:gm:state', await buildAdventureGmState(roleplayId));
};

// Un PJ a changé hors des événements de séance (compétences, REST) : son joueur reçoit sa fiche à jour,
// le MJ son état.
// Un PNJ a changé par l'API (effets) : seul le MJ en a la fiche.
adventuresHooks.onNpcChanged = async (roleplayId) => {
  io.to(`adv-gm:${roleplayId}`).emit('adv:gm:state', await buildAdventureGmState(roleplayId));
};

adventuresHooks.onCharacterChanged = async (roleplayId, character) => {
  notifyAdventureCharacterUpdate(roleplayId, character);
  io.to(`adv-gm:${roleplayId}`).emit('adv:gm:state', await buildAdventureGmState(roleplayId));
};

// Message privé d'un joueur vers le MJ (seul canal privé restant : "/mp message" dans le chat
// de groupe). Persisté comme avant (AdventureCharacter.messages) pour l'historique, et incrusté
// comme entrée de journal 'private' — visible uniquement du MJ et de ce joueur (jamais des autres
// joueurs), affichée avec le préfixe "MP" et le token de son auteur.
async function sendPrivateJournalMessage(roleplayId, characterId, text) {
  const character = await adv.appendPrivateMessage(roleplayId, characterId, text, 'player');
  if (!character) return null;
  const msg = character.messages[character.messages.length - 1];
  const seance = adventureEngine.getSeance(roleplayId);

  if (seance) {
    const entry = adventureEngine.addJournalEntry(seance, {
      kind: 'chat', visibility: 'private', counterpartCharacterId: characterId, mp: true, text,
      authorName: character.name, authorIcon: character.icon || '', authorTokenMediaId: character.tokenMediaId || null
    });
    io.to(`adv-gm:${roleplayId}`).emit('adv:journal:entry', entry);
    for (const [socketId, info] of seance.connectedPlayers) {
      if (info.characters?.some(c => c.id === characterId)) { io.to(socketId).emit('adv:journal:entry', entry); break; }
    }
  }

  io.to(`adv-gm:${roleplayId}`).emit('adv:gm:playerMessage', { characterId, name: character.name, message: msg });
  io.to(`adv-gm:${roleplayId}`).emit('adv:gm:state', await buildAdventureGmState(roleplayId));

  return { character, msg };
}

// Message privé du MJ vers un joueur précis (symétrique de sendPrivateJournalMessage ci-dessus) —
// même persistance (AdventureCharacter.messages, from:'gm') et même entrée de journal 'private',
// visible uniquement du MJ et du joueur ciblé.
async function sendGmPrivateMessage(roleplayId, characterId, text) {
  const character = await adv.appendPrivateMessage(roleplayId, characterId, text, 'gm');
  if (!character) return null;
  const msg = character.messages[character.messages.length - 1];
  const seance = adventureEngine.getSeance(roleplayId);

  if (seance) {
    const entry = adventureEngine.addJournalEntry(seance, {
      kind: 'chat', visibility: 'private', counterpartCharacterId: characterId, mp: true, text,
      authorName: 'MJ', authorIcon: '🎭', authorTokenMediaId: null
    });
    io.to(`adv-gm:${roleplayId}`).emit('adv:journal:entry', entry);
    for (const [socketId, info] of seance.connectedPlayers) {
      if (info.characters?.some(c => c.id === characterId)) {
        io.to(socketId).emit('adv:journal:entry', entry);
        io.to(socketId).emit('adv:player:gmMessage', { characterId, message: msg });
        break;
      }
    }
  }

  return { character, msg };
}

// ─── Socket.io ───────────────────────────────────────
io.on('connection', (socket) => {
  let sessionCode = null;
  let playerRole = null;

  function broadcastPlayerStates(code) {
    const session = sessions.get(code);
    if (!session) return;
    for (const [sid] of session.engine.players) {
      io.to(sid).emit('player:state', session.engine.getPlayerState(sid));
    }
  }

  function isGM(code) {
    const session = sessions.get(code);
    return session && session.gmSocketId === socket.id;
  }

  // ─── GM Events ──────────────────────────────────────
  socket.on('gm:connect', ({ code, gmSecret }) => {
    const session = sessions.get(code);
    if (!session) { socket.emit('error:session', 'Session introuvable'); return; }
    if (session.gmSecret !== gmSecret) { socket.emit('error:session', 'Accès GM refusé'); return; }

    sessionCode = code;
    playerRole = 'gm';
    session.gmSocketId = socket.id;
    session.engine.setGM(socket.id);
    socket.join(`gm:${code}`);
    socket.emit('session:info', { roleplay: session.roleplay });
    socket.emit('gm:state', session.engine.getGMState());
    console.log(`[MJ] Connecté — Session: ${code}`);
  });

  socket.on('gm:distribute', () => {
    if (!sessionCode || !isGM(sessionCode)) return;
    const session = sessions.get(sessionCode);
    if (!session) return;

    const result = session.engine.distributeCards();
    if (result.success) {
      console.log(`[MJ] Cartes distribuées — ${sessionCode}`);
      broadcastPlayerStates(sessionCode);
      socket.emit('gm:state', session.engine.getGMState());
    } else {
      socket.emit('gm:error', result.error);
    }
  });

  socket.on('gm:startGame', () => {
    if (!sessionCode || !isGM(sessionCode)) return;
    const session = sessions.get(sessionCode);
    if (!session) return;

    const result = session.engine.startGame();
    if (result.success) {
      console.log(`[MJ] Partie lancée — ${sessionCode}`);
      for (const [sid] of session.engine.players) {
        io.to(sid).emit('player:state', session.engine.getPlayerState(sid));
        io.to(sid).emit('player:gameStarted');
      }
      socket.emit('gm:state', session.engine.getGMState());
    } else {
      socket.emit('gm:error', result.error);
    }
  });

  socket.on('gm:revealSkill', ({ playerSocketId, skillId }) => {
    if (!sessionCode || !isGM(sessionCode)) return;
    const session = sessions.get(sessionCode);
    if (!session) return;

    const result = session.engine.revealSkill(playerSocketId, skillId);
    if (result.success) {
      io.to(playerSocketId).emit('player:skillRevealed', result.skill);
      io.to(playerSocketId).emit('player:state', session.engine.getPlayerState(playerSocketId));
      socket.emit('gm:state', session.engine.getGMState());
    } else {
      socket.emit('gm:error', result.error);
    }
  });

  socket.on('gm:message', ({ playerSocketId, message }) => {
    if (!sessionCode || !isGM(sessionCode)) return;
    const session = sessions.get(sessionCode);
    if (!session) return;

    if (typeof message !== 'string' || message.trim().length === 0) return;
    const safeMessage = message.trim().slice(0, 1000);

    const result = session.engine.sendPrivateMessage(playerSocketId, safeMessage);
    if (result.success) {
      io.to(playerSocketId).emit('player:privateMessage', result.message);
      socket.emit('gm:state', session.engine.getGMState());
    } else {
      socket.emit('gm:error', result.error);
    }
  });

  socket.on('player:rollDice', ({ count, sides }) => {
    if (!sessionCode) return;
    const session = sessions.get(sessionCode);
    if (!session) return;
    const safeCount = Math.min(Math.max(parseInt(count) || 1, 1), 20);
    const safeSides = Math.min(Math.max(parseInt(sides) || 100, 2), 1000);
    const result = session.engine.rollDice(socket.id, safeCount, safeSides);
    if (result.success) {
      socket.emit('player:diceResult', result);
      if (session.engine.gmSocketId) {
        io.to(session.engine.gmSocketId).emit('gm:diceResult', result);
      }
    }
  });

  socket.on('player:sendMessage', ({ text }) => {
    if (!sessionCode) return;
    const session = sessions.get(sessionCode);
    if (!session) return;

    if (typeof text !== 'string' || text.trim().length === 0) return;
    const safeMessage = text.trim().slice(0, 1000);

    const result = session.engine.receivePlayerMessage(socket.id, safeMessage);
    if (result.success && session.engine.gmSocketId) {
      io.to(session.engine.gmSocketId).emit('gm:playerMessage', {
        playerSocketId: socket.id,
        playerName: result.playerName,
        message: result.message
      });
      io.to(session.engine.gmSocketId).emit('gm:state', session.engine.getGMState());
    }
  });

  socket.on('gm:reset', () => {
    if (!sessionCode || !isGM(sessionCode)) return;
    const session = sessions.get(sessionCode);
    if (!session) return;

    session.engine.resetGame();
    console.log(`[MJ] Reset — ${sessionCode}`);
    for (const [sid] of session.engine.players) {
      io.to(sid).emit('player:state', session.engine.getPlayerState(sid));
      io.to(sid).emit('player:reset');
    }
    socket.emit('gm:state', session.engine.getGMState());
  });

  socket.on('gm:requestState', () => {
    if (!sessionCode || !isGM(sessionCode)) return;
    const session = sessions.get(sessionCode);
    if (!session) return;
    socket.emit('gm:state', session.engine.getGMState());
  });

  // ─── Player Events ───────────────────────────────────
  socket.on('player:join', ({ code, name }) => {
    const upperCode = code?.toUpperCase();
    const session = sessions.get(upperCode);
    if (!session) { socket.emit('player:error', 'Session introuvable. Vérifie le code.'); return; }

    const safeName = (typeof name === 'string') ? name.trim().slice(0, 50) : 'Joueur';

    const reconnect = session.engine.reconnectPlayer(socket.id, safeName);
    if (reconnect.success) {
      sessionCode = upperCode;
      playerRole = 'player';
      socket.join(upperCode);
      socket.emit('session:info', { roleplay: session.roleplay });
      socket.emit('player:joined', { name: safeName });
      socket.emit('player:state', session.engine.getPlayerState(socket.id));
      io.to(`gm:${upperCode}`).emit('gm:state', session.engine.getGMState());
      return;
    }

    const result = session.engine.addPlayer(socket.id, safeName);
    if (result.success) {
      sessionCode = upperCode;
      playerRole = 'player';
      socket.join(upperCode);
      socket.emit('session:info', { roleplay: session.roleplay });
      socket.emit('player:joined', { name: safeName });
      socket.emit('player:state', session.engine.getPlayerState(socket.id));
      io.to(`gm:${upperCode}`).emit('gm:state', session.engine.getGMState());
      console.log(`[Joueur] ${safeName} rejoint — ${upperCode}`);
    } else {
      socket.emit('player:error', result.error);
    }
  });

  socket.on('player:flipCard', (characterId) => {
    if (!sessionCode) return;
    const session = sessions.get(sessionCode);
    if (!session) return;

    const result = session.engine.flipCard(socket.id, characterId);
    if (result.success) {
      socket.emit('player:cardFlipped', result.character);
      socket.emit('player:state', session.engine.getPlayerState(socket.id));
      io.to(`gm:${sessionCode}`).emit('gm:state', session.engine.getGMState());
    } else {
      socket.emit('player:error', result.error);
    }
  });

  socket.on('player:selectCard', (characterId) => {
    if (!sessionCode) return;
    const session = sessions.get(sessionCode);
    if (!session) return;

    const result = session.engine.selectCard(socket.id, characterId);
    if (result.success) {
      socket.emit('player:cardSelected', { characterId });
      broadcastPlayerStates(sessionCode);
      io.to(`gm:${sessionCode}`).emit('gm:state', session.engine.getGMState());
    } else {
      socket.emit('player:error', result.error);
    }
  });

  socket.on('player:swapCard', (targetCharacterId) => {
    if (!sessionCode) return;
    const session = sessions.get(sessionCode);
    if (!session) return;

    const result = session.engine.swapCard(socket.id, targetCharacterId);
    if (result.success) {
      broadcastPlayerStates(sessionCode);
      io.to(`gm:${sessionCode}`).emit('gm:state', session.engine.getGMState());
    } else {
      socket.emit('player:error', result.error);
    }
  });

  socket.on('player:validateSelection', () => {
    if (!sessionCode) return;
    const session = sessions.get(sessionCode);
    if (!session) return;

    const result = session.engine.validateSelection(socket.id);
    if (result.success) {
      socket.emit('player:selectionValidated');
      broadcastPlayerStates(sessionCode);
      io.to(`gm:${sessionCode}`).emit('gm:state', session.engine.getGMState());
    } else {
      socket.emit('player:error', result.error);
    }
  });

  socket.on('gm:setStep', ({ index }) => {
    if (!sessionCode || !isGM(sessionCode)) return;
    const session = sessions.get(sessionCode);
    if (!session) return;
    session.engine.setCurrentStep(index);
    socket.emit('gm:state', session.engine.getGMState());
  });

  socket.on('gm:validateStep', ({ index }) => {
    if (!sessionCode || !isGM(sessionCode)) return;
    const session = sessions.get(sessionCode);
    if (!session) return;
    session.engine.validateStep(index);
    socket.emit('gm:state', session.engine.getGMState());
  });

  socket.on('gm:saveSheet', ({ playerSocketId, stats, inventory }) => {
    if (!sessionCode || !isGM(sessionCode)) return;
    const session = sessions.get(sessionCode);
    if (!session) return;

    const player = session.engine.players.get(playerSocketId);
    if (!player) { socket.emit('gm:error', 'Joueur introuvable.'); return; }
    const character = session.engine.getCharacterById(player.selectedCharacter);

    const currentStats = character?.stats || {};
    const statsChanged = character && Object.keys(stats).some(k => stats[k] !== (currentStats[k] ?? 0));

    const inventoryChanged = JSON.stringify(inventory) !== JSON.stringify(player.inventory);

    if (statsChanged) character.stats = { ...currentStats, ...stats };
    if (inventoryChanged) player.inventory = inventory;

    if (statsChanged) io.to(playerSocketId).emit('player:statsUpdated');
    if (inventoryChanged) io.to(playerSocketId).emit('player:inventoryUpdated');

    if (statsChanged || inventoryChanged) {
      io.to(playerSocketId).emit('player:state', session.engine.getPlayerState(playerSocketId));
      socket.emit('gm:state', session.engine.getGMState());
    }
  });

  socket.on('player:requestState', () => {
    if (!sessionCode) return;
    const session = sessions.get(sessionCode);
    if (!session) return;
    socket.emit('player:state', session.engine.getPlayerState(socket.id));
  });

  // ─── Disconnect ──────────────────────────────────────
  socket.on('disconnect', () => {
    if (!sessionCode || playerRole !== 'player') return;
    const session = sessions.get(sessionCode);
    if (!session) return;
    session.engine.removePlayer(socket.id);
    io.to(`gm:${sessionCode}`).emit('gm:state', session.engine.getGMState());
  });

  // ═══════════════════════════════════════════════════
  // ─── Aventure (temps réel) — bloc indépendant ────────
  // Variables de fermeture et disconnect propres ; ne touche jamais
  // aux handlers OneShot ci-dessus.
  // ═══════════════════════════════════════════════════
  let advRoleplayId = null;
  let advRole = null; // 'gm' | 'player'
  let advCharacterIds = new Set(); // un joueur peut jouer plusieurs personnages simultanément sur une même aventure

  function getAdvUserId() {
    return socket.request.session?.userId || null;
  }

  // ─── MJ ──────────────────────────────────────────────
  socket.on('adv:gm:connect', async ({ roleplayId }) => {
    const userId = getAdvUserId();
    if (!userId) return socket.emit('adv:error', 'Non authentifié');
    const roleplayDoc = await adv.getOwnedAdventure(roleplayId, userId);
    if (!roleplayDoc) return socket.emit('adv:error', 'Accès refusé');

    advRoleplayId = roleplayId;
    advRole = 'gm';
    socket.join(`adv-gm:${roleplayId}`);

    const seance = adventureEngine.getSeance(roleplayId);
    if (seance) seance.gmSocketId = socket.id;

    socket.emit('adv:gm:state', await buildAdventureGmState(roleplayId));
  });

  socket.on('adv:gm:openSeance', async ({ roleplayId }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    adventureEngine.openSeance(roleplayId);
    io.to(`adv-gm:${roleplayId}`).emit('adv:gm:state', await buildAdventureGmState(roleplayId));
  });

  socket.on('adv:gm:closeSeance', async ({ roleplayId }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    adventureEngine.closeSeance(roleplayId);
    io.to(`adv-gm:${roleplayId}`).emit('adv:gm:state', await buildAdventureGmState(roleplayId));
    io.to(`adv-players:${roleplayId}`).emit('adv:player:seanceClosed');
  });

  socket.on('adv:gm:setCurrentChapter', async ({ roleplayId, chapterId }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const chapters = await adv.setCurrentChapter(roleplayId, getAdvUserId(), chapterId);
    if (!chapters) return;
    const chapter = chapters.find(c => c.id === chapterId);
    const seance = adventureEngine.getSeance(roleplayId);
    if (seance) seance.currentChapterId = chapterId;
    io.to(`adv-gm:${roleplayId}`).emit('adv:gm:state', await buildAdventureGmState(roleplayId));
    io.to(`adv-players:${roleplayId}`).emit('adv:player:chapterChanged', { chapterId, title: chapter?.title });
  });

  // ─── Scènes (onglets du MJ) ──────────────────────────
  // Persistées avec l'aventure : on peut les préparer séance fermée. Seule la diffusion aux joueurs
  // (adv:gm:showScene / setMapVisible) demande une séance ouverte.
  function gmGuard(roleplayId) {
    return advRole === 'gm' && advRoleplayId === roleplayId;
  }
  async function broadcastGmState(roleplayId) {
    io.to(`adv-gm:${roleplayId}`).emit('adv:gm:state', await buildAdventureGmState(roleplayId));
  }
  function isLiveScene(roleplayId, sceneId) {
    const seance = adventureEngine.getSeance(roleplayId);
    return !!(seance && seance.liveSceneId && seance.liveSceneId === String(sceneId));
  }

  socket.on('adv:gm:scene:create', async ({ roleplayId, mapMediaId }) => {
    if (!gmGuard(roleplayId)) return;
    const scene = await adv.createScene(roleplayId, getAdvUserId(), mapMediaId);
    if (!scene) return socket.emit('adv:error', 'Impossible de créer la scène : carte introuvable.');
    await broadcastGmState(roleplayId);
    socket.emit('adv:gm:sceneCreated', { sceneId: scene.id }); // seul l'auteur bascule sur le nouvel onglet
  });

  socket.on('adv:gm:scene:rename', async ({ roleplayId, sceneId, name }) => {
    if (!gmGuard(roleplayId)) return;
    const scene = await adv.renameScene(roleplayId, getAdvUserId(), sceneId, name);
    if (!scene) return;
    await broadcastGmState(roleplayId);
  });

  socket.on('adv:gm:scene:archive', async ({ roleplayId, sceneId }) => {
    if (!gmGuard(roleplayId)) return;
    if (isLiveScene(roleplayId, sceneId)) return socket.emit('adv:error', 'Cette scène est celle des joueurs : montrez-leur une autre scène avant de la fermer.');
    const scene = await adv.setSceneArchived(roleplayId, getAdvUserId(), sceneId, true);
    if (!scene) return;
    await broadcastGmState(roleplayId);
  });

  socket.on('adv:gm:scene:restore', async ({ roleplayId, sceneId }) => {
    if (!gmGuard(roleplayId)) return;
    const scene = await adv.setSceneArchived(roleplayId, getAdvUserId(), sceneId, false);
    if (!scene) return;
    await broadcastGmState(roleplayId);
    socket.emit('adv:gm:sceneCreated', { sceneId: scene.id });
  });

  socket.on('adv:gm:scene:delete', async ({ roleplayId, sceneId }) => {
    if (!gmGuard(roleplayId)) return;
    if (isLiveScene(roleplayId, sceneId)) return socket.emit('adv:error', 'Cette scène est celle des joueurs : elle ne peut pas être supprimée.');
    const ok = await adv.deleteScene(roleplayId, getAdvUserId(), sceneId);
    if (!ok) return;
    await broadcastGmState(roleplayId);
  });

  // Montre une scène aux joueurs : elle devient la scène en direct, visible tout de suite (le MJ l'a
  // déjà préparée dans son onglet, à l'abri des joueurs).
  socket.on('adv:gm:showScene', async ({ roleplayId, sceneId }) => {
    if (!gmGuard(roleplayId)) return;
    const seance = adventureEngine.getSeance(roleplayId);
    if (!seance) return;
    const scene = await adv.getScene(roleplayId, sceneId);
    if (!scene || scene.archived) return;
    seance.liveSceneId = scene._id.toString();
    seance.mapVisible = true;
    await emitLiveSceneToPlayers(roleplayId);
    await broadcastGmState(roleplayId);
  });

  // Masque / réaffiche la scène en direct sans en changer — indépendant du brouillard (qui reste
  // appliqué normalement une fois la scène réaffichée).
  socket.on('adv:gm:setMapVisible', async ({ roleplayId, visible }) => {
    if (!gmGuard(roleplayId)) return;
    const seance = adventureEngine.getSeance(roleplayId);
    if (!seance || !seance.liveSceneId) return;
    seance.mapVisible = !!visible;
    await emitLiveSceneToPlayers(roleplayId);
    await broadcastGmState(roleplayId);
  });

  // ─── Musique : lecteur piloté par le MJ ──────────────
  // Le serveur tient l'état (file, boucle, aléatoire, position) et le diffuse via 'adv:music:state' au MJ
  // et aux joueurs ; chaque client joue ensuite le flux avec son propre <audio>. Seul le MJ de l'aventure
  // peut piloter. La bibliothèque lue est toujours celle du MJ (jamais un identifiant fourni par le client
  // sans vérification d'appartenance — voir musicLibrary.js).
  function musicGuard(roleplayId) {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return null;
    return adventureEngine.getSeance(roleplayId);
  }

  // Un client (MJ ou joueur) redemande l'état de lecture à jour — ex : après un blocage d'autoplay du
  // navigateur, pour se recaler sur la position réelle sans recharger toute la séance.
  socket.on('adv:music:request', ({ roleplayId }) => {
    if (!advRole || advRoleplayId !== roleplayId) return;
    const seance = adventureEngine.getSeance(roleplayId);
    if (seance) socket.emit('adv:music:state', adventureEngine.musicPublicState(seance));
  });

  socket.on('adv:gm:music:play', async ({ roleplayId, trackId }) => {
    const seance = musicGuard(roleplayId);
    if (!seance) return;
    const ownerId = getAdvUserId();
    const track = await musicLibrary.getOwnedTrack(ownerId, trackId);
    if (!track) return socket.emit('adv:error', 'Musique introuvable.');

    // La file = le dossier de la piste choisie : "suivant"/"précédent" parcourent donc son dossier.
    const folderId = track.folder ? track.folder.toString() : null;
    const [tracks, folder] = await Promise.all([
      musicLibrary.getTracksOfFolder(ownerId, folderId),
      folderId ? musicLibrary.getOwnedFolder(ownerId, folderId) : null
    ]);
    if (!tracks) return;
    adventureEngine.musicPlayQueue(seance, tracks.map(t => toPlayableTrack(roleplayId, t)), {
      startTrackId: track.id,
      source: { folderId, folderName: folder?.name || null }
    });
    settleMusic(roleplayId, socket);
  });

  // Bouton "jouer au hasard" d'un dossier : file mélangée du dossier, qui tourne en boucle pour que
  // l'ambiance continue (si le MJ n'avait pas déjà choisi de boucler sur une piste).
  socket.on('adv:gm:music:playFolder', async ({ roleplayId, folderId }) => {
    const seance = musicGuard(roleplayId);
    if (!seance) return;
    const ownerId = getAdvUserId();
    const scope = folderId ? String(folderId) : null;
    const [tracks, folder] = await Promise.all([
      musicLibrary.getTracksOfFolder(ownerId, scope),
      scope ? musicLibrary.getOwnedFolder(ownerId, scope) : null
    ]);
    if (!tracks) return socket.emit('adv:error', 'Dossier introuvable.');
    if (!tracks.length) return socket.emit('adv:error', 'Ce dossier est vide.');
    if (seance.music.loop === 'off') adventureEngine.musicSetLoop(seance, 'all');
    adventureEngine.musicPlayQueue(seance, tracks.map(t => toPlayableTrack(roleplayId, t)), {
      shuffle: true,
      source: { folderId: scope, folderName: folder?.name || 'Sans dossier' }
    });
    settleMusic(roleplayId, socket);
  });

  socket.on('adv:gm:music:pause', ({ roleplayId }) => {
    const seance = musicGuard(roleplayId);
    if (seance && adventureEngine.musicPause(seance)) broadcastMusicState(roleplayId);
  });

  socket.on('adv:gm:music:resume', ({ roleplayId }) => {
    const seance = musicGuard(roleplayId);
    if (seance && adventureEngine.musicResume(seance)) broadcastMusicState(roleplayId);
  });

  socket.on('adv:gm:music:stop', ({ roleplayId }) => {
    const seance = musicGuard(roleplayId);
    if (!seance) return;
    adventureEngine.musicStop(seance);
    broadcastMusicState(roleplayId);
  });

  socket.on('adv:gm:music:next', ({ roleplayId }) => {
    const seance = musicGuard(roleplayId);
    if (seance && adventureEngine.musicNext(seance)) settleMusic(roleplayId, socket);
  });

  socket.on('adv:gm:music:prev', ({ roleplayId }) => {
    const seance = musicGuard(roleplayId);
    if (seance && adventureEngine.musicPrev(seance)) settleMusic(roleplayId, socket);
  });

  socket.on('adv:gm:music:seek', ({ roleplayId, position }) => {
    const seance = musicGuard(roleplayId);
    if (seance && adventureEngine.musicSeek(seance, position)) broadcastMusicState(roleplayId);
  });

  socket.on('adv:gm:music:setLoop', ({ roleplayId, mode }) => {
    const seance = musicGuard(roleplayId);
    if (seance && adventureEngine.musicSetLoop(seance, mode)) broadcastMusicState(roleplayId);
  });

  socket.on('adv:gm:music:setShuffle', ({ roleplayId, shuffle }) => {
    const seance = musicGuard(roleplayId);
    if (seance && adventureEngine.musicSetShuffle(seance, shuffle)) broadcastMusicState(roleplayId);
  });

  // Le lecteur du MJ signale la fin d'une piste -> enchaînement automatique. `trackId` évite d'agir sur
  // un signal périmé (piste déjà changée entre-temps, ou second onglet du MJ qui signale aussi).
  socket.on('adv:gm:music:ended', ({ roleplayId, trackId }) => {
    const seance = musicGuard(roleplayId);
    if (!seance || seance.music.status !== 'playing') return;
    if (seance.music.queue[seance.music.index]?.id !== trackId) return;
    adventureEngine.musicNext(seance, { auto: true });
    settleMusic(roleplayId, socket);
  });

  // Anciennes musiques liées à un chapitre (fichiers de la médiathèque de l'aventure) : lues comme une
  // file d'une seule piste, pilotées ensuite avec le même lecteur.
  socket.on('adv:gm:playMusic', async ({ roleplayId, mediaId }) => {
    const seance = musicGuard(roleplayId);
    if (!seance || !mediaId) return;
    const media = await adv.getMediaFile(roleplayId, mediaId, getAdvUserId());
    if (!media || media.kind !== 'music') return;
    adventureEngine.musicPlayQueue(seance, [{
      id: `media:${media._id}`, title: media.originalName, source: 'file', duration: 0,
      url: `/api/adventures/${roleplayId}/media/${media._id}/file`
    }], { shuffle: false, source: { folderId: null, folderName: 'Chapitre' } });
    broadcastMusicState(roleplayId);
  });

  // Durée découverte par le lecteur du MJ : mémorisée pour la barre de progression des prochaines fois.
  socket.on('adv:gm:music:duration', async ({ roleplayId, trackId, duration }) => {
    if (!musicGuard(roleplayId)) return;
    const updated = await musicLibrary.setTrackDuration(getAdvUserId(), trackId, duration);
    if (!updated) return;
    const seance = adventureEngine.getSeance(roleplayId);
    const queued = seance?.music.queue.find(t => t.id === updated.id);
    if (queued && !queued.duration) { queued.duration = updated.duration; broadcastMusicState(roleplayId); }
  });

  socket.on('adv:gm:updateCharacterStats', async ({ roleplayId, characterId, stats, statModifiers }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const character = await adv.updateCharacterStatsById(roleplayId, characterId, stats || {}, statModifiers);
    if (!character) return;
    notifyAdventureCharacterUpdate(roleplayId, character);
    socket.emit('adv:gm:state', await buildAdventureGmState(roleplayId));
  });

  // Statistiques d'un PNJ modifiables en pleine séance depuis sa fiche détail (lecture réservée au
  // MJ — les PNJ n'ont pas de fiche côté joueur, rien à diffuser aux joueurs ici).
  socket.on('adv:gm:updateNpcStats', async ({ roleplayId, npcId, stats, statModifiers }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const npc = await adv.updateNpcStatsById(roleplayId, getAdvUserId(), npcId, stats || {}, statModifiers);
    if (!npc) return;
    socket.emit('adv:gm:state', await buildAdventureGmState(roleplayId));
  });

  socket.on('adv:gm:updateCharacterInventory', async ({ roleplayId, characterId, inventory }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const character = await adv.updateCharacterInventoryById(roleplayId, characterId, inventory);
    if (!character) return;
    notifyAdventureCharacterUpdate(roleplayId, character);
    socket.emit('adv:gm:state', await buildAdventureGmState(roleplayId));
  });

  // Document texte déposé dans l'inventaire d'un personnage — le fichier est déjà en médiathèque
  // (upload REST préalable via POST .../media/document), ceci ne fait qu'y attacher une référence.
  socket.on('adv:gm:addInventoryDocument', async ({ roleplayId, characterId, mediaId, name }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    if (!mediaId) return;
    const character = await adv.addInventoryDocument(roleplayId, characterId, mediaId, name);
    if (!character) return;
    notifyAdventureCharacterUpdate(roleplayId, character);
    socket.emit('adv:gm:state', await buildAdventureGmState(roleplayId));
  });

  socket.on('adv:gm:removeInventoryDocument', async ({ roleplayId, characterId, docId }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const character = await adv.removeInventoryDocument(roleplayId, characterId, docId);
    if (!character) return;
    notifyAdventureCharacterUpdate(roleplayId, character);
    socket.emit('adv:gm:state', await buildAdventureGmState(roleplayId));
  });

  socket.on('adv:gm:updateCharacterSkills', async ({ roleplayId, characterId, skills }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const character = await adv.updateCharacterSkillsById(roleplayId, characterId, skills);
    if (!character) return;
    notifyAdventureCharacterUpdate(roleplayId, character);
    socket.emit('adv:gm:state', await buildAdventureGmState(roleplayId));
  });

  // Marqueur KO/mort sur un token (croix rouge) — bascule en un clic, réservé au MJ, visible en
  // direct par tout le monde (comme la couleur du contour du token).
  socket.on('adv:gm:setKo', async ({ roleplayId, characterId, kind, ko }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const ownerId = getAdvUserId();
    const isNpc = kind === 'npc';
    const entity = isNpc
      ? await adv.setNpcKo(roleplayId, ownerId, characterId, ko)
      : await adv.setCharacterKo(roleplayId, ownerId, characterId, ko);
    if (!entity) return;
    if (!isNpc) notifyAdventureCharacterUpdate(roleplayId, entity);
    io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:entity:ko', {
      characterId, kind: isNpc ? 'npc' : 'character', ko: !!entity.ko
    });
    io.to(`adv-gm:${roleplayId}`).emit('adv:gm:state', await buildAdventureGmState(roleplayId));
  });

  // Attribue un PNJ à un joueur : le PNJ devient un personnage jouable par lui (ex: un allié
  // rencontré en jeu rejoint le groupe). Le joueur ciblé doit être membre de l'aventure (avoir
  // résolu le lien d'invitation) — avec ou sans personnage déjà créé.
  socket.on('adv:gm:convertNpcToCharacter', async ({ roleplayId, npcId, playerId }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const result = await adv.convertNpcToCharacter(roleplayId, getAdvUserId(), npcId, playerId);
    if (!result || result.error) return;
    const { character, npcId: removedNpcId, npcName } = result;

    io.to(`adv-gm:${roleplayId}`).emit('adv:gm:state', await buildAdventureGmState(roleplayId));
    io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:token:removed', { characterId: removedNpcId, kind: 'npc' });

    const seance = adventureEngine.getSeance(roleplayId);
    if (seance) {
      for (const [socketId, info] of seance.connectedPlayers) {
        if (info.userId === playerId) {
          io.to(socketId).emit('adv:player:npcAssigned', { character, npcName });
          break;
        }
      }
    }
  });

  // `documentMediaId`/`documentName` facultatifs : le fichier est déjà en médiathèque (upload REST
  // préalable via POST .../media/document) — une entrée peut porter un texte, un document, ou les
  // deux, mais jamais ni l'un ni l'autre.
  socket.on('adv:gm:addJournalEntry', async ({ roleplayId, characterId, text, documentMediaId, documentName }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const safeText = typeof text === 'string' ? text.trim().slice(0, 1000) : '';
    if (!safeText && !documentMediaId) return;
    const character = await adv.appendJournalEntry(roleplayId, characterId, safeText, 'gm', documentMediaId, documentName);
    if (!character) return;
    notifyAdventureCharacterUpdate(roleplayId, character);
    socket.emit('adv:gm:state', await buildAdventureGmState(roleplayId));
  });

  socket.on('adv:gm:rollDice', ({ roleplayId, count, sides }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const result = adventureEngine.rollDice(count, sides);
    socket.emit('adv:gm:diceResult', result); // toast local MJ ; les joueurs voient le résultat via adv:journal:entry ci-dessous

    const seance = adventureEngine.getSeance(roleplayId);
    if (seance) {
      const entry = adventureEngine.addJournalEntry(seance, {
        kind: 'dice', visibility: 'public',
        authorName: 'MJ', authorIcon: '🎭', authorTokenMediaId: null,
        count: result.count, sides: result.sides, rolls: result.rolls, total: result.total
      });
      io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:journal:entry', entry);
    }
  });

  // ─── Journal de groupe : chat visible par le MJ et tous les joueurs connectés ───
  // Un joueur pouvant contrôler plusieurs personnages simultanément, il précise avec lequel il
  // parle (characterId) — le message est attribué à ce personnage-là (nom/token affichés).
  socket.on('adv:chat:send', async ({ roleplayId, text, characterId }) => {
    if (!advRole || advRoleplayId !== roleplayId) return;
    if (typeof text !== 'string' || !text.trim()) return;
    const safeText = text.trim().slice(0, 500);
    const seance = adventureEngine.getSeance(roleplayId);
    if (!seance) return;

    if (advRole === 'player' && !advCharacterIds.has(characterId)) return;

    // "/mp message" depuis le chat global : envoie un message privé au MJ au lieu de le diffuser
    // à tout le monde — incrusté dans le journal (préfixe "MP"), visible seulement du MJ et de soi.
    if (advRole === 'player') {
      const mpMatch = /^\/mp\s+(.+)$/i.exec(safeText);
      if (mpMatch) {
        const mpText = mpMatch[1].trim().slice(0, 500);
        if (mpText) await sendPrivateJournalMessage(roleplayId, characterId, mpText);
        return;
      }
    }

    // "/mp NomDuJoueur message" depuis le chat global côté MJ : envoie un message privé à ce
    // joueur (résolu par pseudo de compte, pas nom de personnage — un joueur peut renommer son
    // personnage sans casser la commande) au lieu de le diffuser à tout le groupe.
    if (advRole === 'gm') {
      const mpMatch = /^\/mp\s+(\S+)\s+(.+)$/i.exec(safeText);
      if (mpMatch) {
        const [, targetUsername, rawMpText] = mpMatch;
        const target = await adv.findCharacterByPlayerUsername(roleplayId, targetUsername);
        if (!target) { socket.emit('adv:error', `Aucun personnage trouvé pour le joueur "${targetUsername}".`); return; }
        const mpText = rawMpText.trim().slice(0, 500);
        if (mpText) await sendGmPrivateMessage(roleplayId, target.id, mpText);
        return;
      }
    }

    const author = advRole === 'gm'
      ? { authorName: 'MJ', authorIcon: '🎭', authorTokenMediaId: null }
      : (() => {
        const info = seance.connectedPlayers.get(socket.id);
        const c = info?.characters.find(ch => ch.id === characterId);
        return { authorName: c?.name || 'Joueur', authorIcon: c?.icon || '', authorTokenMediaId: c?.tokenMediaId || null };
      })();

    const entry = adventureEngine.addJournalEntry(seance, { kind: 'chat', visibility: 'public', text: safeText, ...author });
    io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:journal:entry', entry);
  });

  // ─── Joueur ──────────────────────────────────────────
  // Un joueur peut avoir plusieurs personnages sur une même aventure et les jouer simultanément :
  // un seul join charge la liste complète, le client choisit ensuite lequel anime/parle/lance.
  // Un joueur peut rejoindre la séance sans encore avoir de personnage — utile la première fois
  // (il choisit ensuite d'en créer un, ou attend que le MJ lui en attribue un via un PNJ).
  socket.on('adv:player:join', async ({ roleplayId }) => {
    const userId = getAdvUserId();
    if (!userId) return socket.emit('adv:error', 'Non authentifié');
    const characters = await adv.listCharactersForPlayer(roleplayId, userId);
    const seance = adventureEngine.getSeance(roleplayId);
    if (!seance) return socket.emit('adv:error', 'Aucune séance en cours');

    advRoleplayId = roleplayId;
    advRole = 'player';
    advCharacterIds = new Set(characters.map(c => c.id));
    socket.join(`adv-players:${roleplayId}`);
    seance.connectedPlayers.set(socket.id, {
      userId,
      characters: characters.map(c => ({ id: c.id, name: c.name, icon: c.icon, tokenMediaId: c.tokenMediaId }))
    });

    const roleplayDoc = await Roleplay.findById(roleplayId);
    const chapter = (roleplayDoc?.chapters || []).find(c => c.id === seance.currentChapterId)
      || (roleplayDoc?.chapters || []).find(c => c.isCurrent);
    // Tant que le MJ ne montre pas de scène, le joueur ne reçoit ni image, ni positions de tokens,
    // ni état du brouillard — le temps que le MJ prépare la scène.
    const live = await liveScenePayload(roleplayId, seance, { userId: String(userId), characterIds: advCharacterIds });
    const partyMembers = await adv.listPartyMembers(roleplayId);
    const npcRoster = await adv.listNpcRoster(roleplayId);

    socket.emit('adv:player:state', {
      characters,
      chapterTitle: chapter?.title || null,
      mapVisible: !!live,
      nowShowing: live ? { sceneId: live.sceneId, mediaId: live.mediaId, url: live.url, mimeType: live.mimeType } : null,
      music: adventureEngine.musicPublicState(seance),
      tokenPositions: live?.tokenPositions || [],
      partyMembers,
      npcRoster,
      fog: live?.fog || null,
      spawnZones: live?.spawnZones || [],
      lighting: live?.lighting || null,
      gridSize: live?.gridSize || 20,
      initiative: seance.initiative,
      journal: (seance.journal || []).filter(e => e.visibility === 'public' || (e.visibility === 'private' && advCharacterIds.has(e.counterpartCharacterId))),
      connectedCount: seance.connectedPlayers.size
    });

    io.to(`adv-gm:${roleplayId}`).emit('adv:gm:playerJoined', { names: characters.map(c => c.name) });
    io.to(`adv-gm:${roleplayId}`).emit('adv:gm:state', await buildAdventureGmState(roleplayId));
    io.to(`adv-players:${roleplayId}`).emit('adv:player:connectedCount', { count: seance.connectedPlayers.size });
  });

  socket.on('adv:player:rollDice', ({ roleplayId, count, sides, characterId }) => {
    if (advRole !== 'player' || advRoleplayId !== roleplayId) return;
    if (!advCharacterIds.has(characterId)) return;
    const result = adventureEngine.rollDice(count, sides);
    io.to(`adv-gm:${roleplayId}`).emit('adv:gm:diceResult', result); // le joueur voit son propre résultat via adv:journal:entry ci-dessous

    const seance = adventureEngine.getSeance(roleplayId);
    if (seance) {
      const info = seance.connectedPlayers.get(socket.id);
      const c = info?.characters.find(ch => ch.id === characterId);
      const entry = adventureEngine.addJournalEntry(seance, {
        kind: 'dice', visibility: 'public',
        authorName: c?.name || 'Joueur', authorIcon: c?.icon || '', authorTokenMediaId: c?.tokenMediaId || null,
        count: result.count, sides: result.sides, rolls: result.rolls, total: result.total
      });
      io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:journal:entry', entry);
    }
  });

  // ─── Jet de compétence : la formule de dés de la compétence (« 1d20+5 », « 2d6+1d4 »…) ───
  // Autorisation : le MJ peut lancer n'importe quelle compétence (personnage ou PNJ), le joueur
  // uniquement les siennes — jamais celles d'un PNJ.
  // `secret` : seuls le MJ et le joueur du personnage voient le jet (comme un « whisper » Roll20).
  // Une compétence cachée de PNJ reste toujours entre le MJ et lui-même.
  socket.on('adv:skill:roll', async ({ roleplayId, characterId, kind, skillId, secret }) => {
    const isGm = advRole === 'gm' && advRoleplayId === roleplayId;
    const isOwner = advRole === 'player' && advRoleplayId === roleplayId && advCharacterIds.has(characterId);
    const seance = adventureEngine.getSeance(roleplayId);
    const enSecret = secret === true;

    let author, skill, visibility, isNpc = kind === 'npc';
    if (isNpc) {
      if (!isGm) return;
      const npc = await adv.getNpcById(roleplayId, characterId);
      if (!npc) return;
      const isHidden = (npc.hiddenSkills || []).some(s => s.id === skillId);
      skill = [...(npc.visibleSkills || []), ...(npc.hiddenSkills || [])].find(s => s.id === skillId);
      author = npc;
      visibility = (isHidden || enSecret) ? 'gm' : 'public';
    } else {
      if (!isGm && !isOwner) return;
      author = await adv.getCharacterById(roleplayId, characterId);
      if (!author) return;
      skill = (author.skills || []).find(s => s.id === skillId);
      visibility = enSecret ? 'private' : 'public';
    }
    if (!skill) return;

    // Un ou plusieurs jets séparés (« Toucher 5d100 », « Dégâts 5d8 »), lancés chacun pour soi.
    const jets = [];
    for (const r of DiceFormula.skillRolls(skill)) {
      const parsed = DiceFormula.parse(r.formula);
      if (parsed.error) return socket.emit('adv:error', `Formule de « ${skill.name} » invalide : ${parsed.error}`);
      const { total, parts } = DiceFormula.roll(parsed.terms, (sides) => randomInt(1, sides + 1));
      jets.push({ name: r.name, formula: parsed.formula, total, parts });
    }
    const [premier] = jets;
    // Un jet unique avec un 1d100 garde les critiques du système d'origine (≤ 5 réussite, ≥ 95 échec) ;
    // avec plusieurs jets, chaque d100 est signalé à l'affichage.
    const d100 = jets.length === 1 ? premier.parts.find(p => p.type === 'dice' && p.count === 1 && p.sides === 100) : null;
    const roll = {
      skillId, skillName: skill.name, formula: premier.formula, total: premier.total, parts: premier.parts,
      ...(jets.length > 1 || premier.name ? { rolls: jets } : {}),
      percentile: d100 ? d100.rolls[0] : null, secret: visibility !== 'public'
    };
    const result = { characterId, kind: isNpc ? 'npc' : 'character', characterName: author.name, ...roll };

    // Sockets du joueur du personnage (le jet privé lui revient même si c'est le MJ qui l'a lancé).
    const ownerSockets = () => {
      if (isNpc || !seance) return [];
      return [...seance.connectedPlayers].filter(([, info]) => info.characters?.some(c => c.id === characterId)).map(([id]) => id);
    };

    socket.emit('adv:skill:result', result);
    if (visibility === 'public') socket.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:skill:result', result);
    else {
      if (!isGm) io.to(`adv-gm:${roleplayId}`).emit('adv:skill:result', result);
      if (visibility === 'private') ownerSockets().filter(id => id !== socket.id).forEach(id => io.to(id).emit('adv:skill:result', result));
    }

    if (!seance) return;
    // Seulement en séance, et seulement un jet lancé par le joueur lui-même.
    if (isOwner && !isNpc && estReussiteCritique(jets)) crediterSucces(author.player, SUCCES.coupCritique);
    const entry = adventureEngine.addJournalEntry(seance, {
      kind: 'skill', visibility, ...(visibility === 'private' ? { counterpartCharacterId: characterId } : {}),
      authorName: author.name, authorIcon: author.icon || '', authorTokenMediaId: author.tokenMediaId || null,
      ...roll
    });
    io.to(`adv-gm:${roleplayId}`).emit('adv:journal:entry', entry);
    if (visibility === 'public') io.to(`adv-players:${roleplayId}`).emit('adv:journal:entry', entry);
    else if (visibility === 'private') ownerSockets().forEach(id => io.to(id).emit('adv:journal:entry', entry));
  });

  // ─── Jet de statistique (1d100 simple, avec la valeur de la stat en note) ───
  // Permet de suivre les jets de stats précises (perception, force...) depuis la fiche en jeu, sans
  // ouvrir la fiche détail du personnage. Privé : visible du MJ et du joueur concerné uniquement —
  // jamais diffusé aux autres joueurs (évite le méta-jeu sur un jet caché du groupe).
  socket.on('adv:stat:roll', async ({ roleplayId, characterId, kind, statKey }) => {
    const isGm = advRole === 'gm' && advRoleplayId === roleplayId;
    const isOwner = advRole === 'player' && advRoleplayId === roleplayId && advCharacterIds.has(characterId);

    const roleplayDoc = await Roleplay.findById(roleplayId).select('statDefinitions statModifiersEnabled').catch(() => null);
    const statDef = roleplayDoc?.statDefinitions.find(d => d.key === statKey);
    if (!statDef) return;
    const modifiersEnabled = !!roleplayDoc.statModifiersEnabled;

    // PNJ : réservé au MJ, jamais visible des joueurs (même confidentialité que la fiche PNJ elle-même).
    if (kind === 'npc') {
      if (!isGm) return;
      const npc = await adv.getNpcById(roleplayId, characterId);
      if (!npc) return;

      const statValue = npc.stats?.[statKey] ?? 0;
      const statModifier = modifiersEnabled ? (npc.statModifiers?.[statKey] ?? 0) : 0;
      const percentile = adventureEngine.rollDice(1, 100).rolls[0];
      const total = percentile + statModifier;
      const result = { characterId, kind: 'npc', characterName: npc.name, statKey, statLabel: statDef.label, statValue, statModifier, percentile, total };
      socket.emit('adv:stat:result', result);

      const seanceNpc = adventureEngine.getSeance(roleplayId);
      if (seanceNpc) {
        const entry = adventureEngine.addJournalEntry(seanceNpc, {
          kind: 'stat', visibility: 'gm',
          authorName: npc.name, authorIcon: npc.icon || '', authorTokenMediaId: npc.tokenMediaId || null,
          statLabel: statDef.label, statValue, statModifier, percentile, total
        });
        io.to(`adv-gm:${roleplayId}`).emit('adv:journal:entry', entry);
      }
      return;
    }

    if (!isGm && !isOwner) return;

    const character = await adv.getCharacterById(roleplayId, characterId);
    if (!character) return;

    const statValue = character.stats?.[statKey] ?? 0;
    const statModifier = modifiersEnabled ? (character.statModifiers?.[statKey] ?? 0) : 0;
    const percentile = adventureEngine.rollDice(1, 100).rolls[0];
    const total = percentile + statModifier;
    const result = { characterId, kind: 'character', characterName: character.name, statKey, statLabel: statDef.label, statValue, statModifier, percentile, total };

    socket.emit('adv:stat:result', result);
    const seance = adventureEngine.getSeance(roleplayId);
    if (isOwner) {
      io.to(`adv-gm:${roleplayId}`).emit('adv:stat:result', result);
    } else if (seance) {
      for (const [socketId, info] of seance.connectedPlayers) {
        if (info.characters?.some(c => c.id === characterId)) { io.to(socketId).emit('adv:stat:result', result); break; }
      }
    }

    if (seance) {
      const entry = adventureEngine.addJournalEntry(seance, {
        kind: 'stat', visibility: 'private', counterpartCharacterId: characterId,
        authorName: character.name, authorIcon: character.icon || '', authorTokenMediaId: character.tokenMediaId || null,
        statLabel: statDef.label, statValue, statModifier, percentile, total
      });
      io.to(`adv-gm:${roleplayId}`).emit('adv:journal:entry', entry);
      for (const [socketId, info] of seance.connectedPlayers) {
        if (info.characters?.some(c => c.id === characterId)) { io.to(socketId).emit('adv:journal:entry', entry); break; }
      }
    }
  });


  socket.on('adv:player:requestState', async ({ roleplayId }) => {
    if (advRole !== 'player' || advRoleplayId !== roleplayId) return;
    const userId = getAdvUserId();
    if (!userId) return;
    const characters = await adv.listCharactersForPlayer(roleplayId, userId);
    advCharacterIds = new Set(characters.map(c => c.id)); // reflète les personnages attribués depuis le dernier état reçu
    const seance = adventureEngine.getSeance(roleplayId);
    if (!seance) return;
    const existingInfo = seance.connectedPlayers.get(socket.id);
    if (existingInfo) {
      existingInfo.characters = characters.map(c => ({ id: c.id, name: c.name, icon: c.icon, tokenMediaId: c.tokenMediaId }));
    }
    const live = await liveScenePayload(roleplayId, seance, { userId: String(userId), characterIds: advCharacterIds });
    const partyMembers = await adv.listPartyMembers(roleplayId);
    const npcRoster = await adv.listNpcRoster(roleplayId);
    socket.emit('adv:player:state', {
      characters,
      mapVisible: !!live,
      nowShowing: live ? { sceneId: live.sceneId, mediaId: live.mediaId, url: live.url, mimeType: live.mimeType } : null,
      music: adventureEngine.musicPublicState(seance),
      tokenPositions: live?.tokenPositions || [],
      fog: live?.fog || null,
      spawnZones: live?.spawnZones || [],
      lighting: live?.lighting || null,
      partyMembers,
      npcRoster,
      gridSize: live?.gridSize || 20,
      initiative: seance.initiative,
      journal: (seance.journal || []).filter(e => e.visibility === 'public' || (e.visibility === 'private' && advCharacterIds.has(e.counterpartCharacterId))),
      connectedCount: seance.connectedPlayers.size
    });
  });

  // ─── Lumière dynamique : mode, murs, portes, exploration (MJ seulement) ───
  // Le MJ prépare les murs sur n'importe quelle scène ; seule la scène en direct prévient les joueurs.
  function lightingGuard(roleplayId) { return advRole === 'gm' && advRoleplayId === roleplayId; }

  socket.on('adv:gm:lighting:set', async ({ roleplayId, sceneId, mode, explorer, night, vision, shared }) => {
    if (!lightingGuard(roleplayId)) return;
    const scene = await adv.setLighting(roleplayId, getAdvUserId(), sceneId, { mode, explorer, night, vision, shared });
    if (!scene) return;
    emitLighting(roleplayId, scene);
    await refreshPlayerVision(roleplayId, sceneId);
  });

  socket.on('adv:gm:walls:add', async ({ roleplayId, sceneId, segments }) => {
    if (!lightingGuard(roleplayId)) return;
    const scene = await adv.addWalls(roleplayId, getAdvUserId(), sceneId, segments);
    if (!scene) { socket.emit('adv:gm:wallsRefused', { sceneId, max: adv.MAX_WALLS }); return; }
    emitLighting(roleplayId, scene);
    await refreshPlayerVision(roleplayId, sceneId);
  });

  socket.on('adv:gm:walls:update', async ({ roleplayId, sceneId, wallId, changes }) => {
    if (!lightingGuard(roleplayId)) return;
    const result = await adv.updateWall(roleplayId, getAdvUserId(), sceneId, wallId, changes || {});
    if (!result) return;
    if (result.locked) { socket.emit('adv:gm:doorLocked', { sceneId, wallId }); return; }
    emitLighting(roleplayId, result.scene);
    await refreshPlayerVision(roleplayId, sceneId);
  });

  socket.on('adv:gm:walls:delete', async ({ roleplayId, sceneId, wallIds }) => {
    if (!lightingGuard(roleplayId)) return;
    const scene = await adv.deleteWalls(roleplayId, getAdvUserId(), sceneId, wallIds);
    if (!scene) return;
    emitLighting(roleplayId, scene);
    await refreshPlayerVision(roleplayId, sceneId);
  });

  // Lumières de la scène (actives de nuit) et distance de vision d'un jeton.
  socket.on('adv:gm:lights:add', async ({ roleplayId, sceneId, light }) => {
    if (!lightingGuard(roleplayId)) return;
    const result = await adv.addLight(roleplayId, getAdvUserId(), sceneId, light || {});
    if (!result) { socket.emit('adv:gm:lightsRefused', { sceneId, max: adv.MAX_LIGHTS }); return; }
    socket.emit('adv:gm:lightAdded', { sceneId, lightId: result.light.id });
    emitLighting(roleplayId, result.scene);
    await refreshPlayerVision(roleplayId, sceneId);
  });

  socket.on('adv:gm:lights:update', async ({ roleplayId, sceneId, lightId, changes }) => {
    if (!lightingGuard(roleplayId)) return;
    const scene = await adv.updateLight(roleplayId, getAdvUserId(), sceneId, lightId, changes || {});
    if (!scene) return;
    emitLighting(roleplayId, scene);
    await refreshPlayerVision(roleplayId, sceneId);
  });

  socket.on('adv:gm:lights:delete', async ({ roleplayId, sceneId, lightId }) => {
    if (!lightingGuard(roleplayId)) return;
    const scene = await adv.deleteLight(roleplayId, getAdvUserId(), sceneId, lightId);
    if (!scene) return;
    emitLighting(roleplayId, scene);
    await refreshPlayerVision(roleplayId, sceneId);
  });

  // Zones de départ : le MJ les trace sur n'importe quelle scène ; les joueurs les voient sur la scène en direct.
  socket.on('adv:gm:spawn:add', async ({ roleplayId, sceneId, zone }) => {
    if (!lightingGuard(roleplayId)) return;
    const result = await adv.addSpawnZone(roleplayId, getAdvUserId(), sceneId, zone);
    if (!result) return;
    if (result.refused) { socket.emit('adv:gm:spawnRefused', { sceneId, max: adv.MAX_SPAWN_ZONES }); return; }
    io.to(sceneRooms(roleplayId, sceneId)).emit('adv:spawn:state', { sceneId: String(sceneId), zones: adv.spawnZones(result.scene) });
    socket.emit('adv:gm:spawnAdded', { sceneId: String(sceneId), zoneId: result.zone.id });
  });
  socket.on('adv:gm:spawn:delete', async ({ roleplayId, sceneId, zoneId }) => {
    if (!lightingGuard(roleplayId)) return;
    const scene = await adv.deleteSpawnZone(roleplayId, getAdvUserId(), sceneId, zoneId);
    if (!scene) return;
    io.to(sceneRooms(roleplayId, sceneId)).emit('adv:spawn:state', { sceneId: String(sceneId), zones: adv.spawnZones(scene) });
  });

  socket.on('adv:gm:token:vision', async ({ roleplayId, sceneId, characterId, vision }) => {
    if (!lightingGuard(roleplayId)) return;
    const scene = await adv.setTokenVision(roleplayId, getAdvUserId(), sceneId, characterId, vision);
    if (!scene) return;
    const jeton = (scene.tokenPositions || []).find(p => p.characterId === characterId);
    io.to(`adv-gm:${roleplayId}`).emit('adv:token:vision', { sceneId: String(sceneId), characterId, vision: jeton ? jeton.vision ?? null : null });
    // Les joueurs reçoivent la nouvelle vision avec les jetons (adv:player:tokens) si la scène est en direct.
    await refreshPlayerVision(roleplayId, sceneId);
  });

  // Oublie les zones explorées ; ce que les personnages voient en ce moment est aussitôt réexploré.
  socket.on('adv:gm:explored:reset', async ({ roleplayId, sceneId }) => {
    if (!lightingGuard(roleplayId)) return;
    const scene = await adv.resetExplored(roleplayId, getAdvUserId(), sceneId);
    if (!scene) return;
    emitLighting(roleplayId, scene);
    await refreshPlayerVision(roleplayId, sceneId);
  });

  // Ratio de l'image, mesuré par le navigateur du MJ une fois la carte chargée.
  socket.on('adv:gm:scene:aspect', async ({ roleplayId, sceneId, aspect }) => {
    if (!lightingGuard(roleplayId)) return;
    const scene = await adv.setSceneAspect(roleplayId, getAdvUserId(), sceneId, aspect);
    if (!scene || !adv.isDynamic(scene)) return;
    emitLighting(roleplayId, scene);
    await refreshPlayerVision(roleplayId, sceneId);
  });

  // Taille de la grille tactique (nombre de colonnes) d'une scène — réglée par le MJ ; les joueurs
  // ne la reçoivent que si c'est la scène qu'ils voient.
  socket.on('adv:gm:setGridSize', async ({ roleplayId, sceneId, gridSize }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const value = await adv.setGridSize(roleplayId, getAdvUserId(), sceneId, gridSize);
    if (value === null) return;
    socket.to(`adv-gm:${roleplayId}`).emit('adv:scene:gridSize', { sceneId, gridSize: value });
    if (playersSeeScene(roleplayId, sceneId)) io.to(`adv-players:${roleplayId}`).emit('adv:player:gridSize', { gridSize: value });
  });

  // ─── Suivi d'initiative (combat) — transitoire, propre à la séance en cours, contrôlé par le MJ ───
  socket.on('adv:gm:initiative:add', ({ roleplayId, kind, entityId, name, icon, tokenMediaId, tokenColor }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    if (kind !== 'character' && kind !== 'npc') return;
    if (!entityId) return;
    const seance = adventureEngine.getSeance(roleplayId);
    if (!seance) return;
    if (seance.initiative.entries.some(e => e.entityId === entityId)) return; // déjà dans la liste
    adventureEngine.addInitiativeEntry(seance, {
      kind, entityId,
      name: String(name || '?').slice(0, 60),
      icon: String(icon || '').slice(0, 8),
      tokenMediaId: tokenMediaId || null,
      tokenColor: adv.sanitizeTokenColor(tokenColor)
    });
    io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:initiative:state', seance.initiative);
  });

  socket.on('adv:gm:initiative:setScore', ({ roleplayId, entryId, score }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const seance = adventureEngine.getSeance(roleplayId);
    if (!seance) return;
    if (!adventureEngine.setInitiativeScore(seance, entryId, score)) return;
    io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:initiative:state', seance.initiative);
  });

  socket.on('adv:gm:initiative:remove', ({ roleplayId, entryId }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const seance = adventureEngine.getSeance(roleplayId);
    if (!seance) return;
    adventureEngine.removeInitiativeEntry(seance, entryId);
    io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:initiative:state', seance.initiative);
  });

  socket.on('adv:gm:initiative:next', ({ roleplayId }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const seance = adventureEngine.getSeance(roleplayId);
    if (!seance) return;
    adventureEngine.nextInitiativeTurn(seance);
    io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:initiative:state', seance.initiative);
  });

  socket.on('adv:gm:initiative:reset', ({ roleplayId }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const seance = adventureEngine.getSeance(roleplayId);
    if (!seance) return;
    adventureEngine.resetInitiative(seance);
    io.to(`adv-gm:${roleplayId}`).to(`adv-players:${roleplayId}`).emit('adv:initiative:state', seance.initiative);
  });

  // ─── Brouillard de guerre (par scène) — grille FIXE, propre au brouillard et indépendante de la
  // grille tactique des tokens (voir FOG_GRID_COLUMNS côté client). Masque des zones que les joueurs
  // découvrent en s'approchant ou que le MJ révèle/masque manuellement ; côté joueur, une case non
  // révélée masque aussi le décor/PNJ/tokens des autres joueurs qui s'y trouvent (jamais les siens).
  // Le MJ voit toujours la carte et tous les tokens dans son panneau. Il peut préparer le brouillard
  // de n'importe quelle scène : seul celui de la scène en direct est relayé aux joueurs.
  function emitFog(roleplayId, sceneId, fog) {
    io.to(sceneRooms(roleplayId, sceneId)).emit('adv:fog:state', { sceneId: String(sceneId), ...fog });
  }

  socket.on('adv:gm:fog:setEnabled', async ({ roleplayId, sceneId, enabled }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const fog = await adv.setFogEnabled(roleplayId, getAdvUserId(), sceneId, enabled);
    if (fog) emitFog(roleplayId, sceneId, fog);
  });

  socket.on('adv:gm:fog:setCells', async ({ roleplayId, sceneId, cells, revealed }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const fog = await adv.setFogCells(roleplayId, getAdvUserId(), sceneId, cells, !!revealed);
    if (fog) emitFog(roleplayId, sceneId, fog);
  });

  socket.on('adv:gm:fog:reset', async ({ roleplayId, sceneId }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    const fog = await adv.resetFog(roleplayId, getAdvUserId(), sceneId);
    if (fog) emitFog(roleplayId, sceneId, fog);
  });

  // ─── Token (déplacement sur la carte, façon Roll20) ─────────
  // Autorisation : le MJ peut déplacer n'importe quel token (PNJ ou personnage), le joueur
  // uniquement le token de l'un de ses propres personnages (il peut en jouer plusieurs) — jamais un PNJ.
  function canMoveToken(roleplayId, characterId, kind) {
    if (advRole === 'gm' && advRoleplayId === roleplayId) return true;
    if (kind === 'npc') return false;
    if (advRole === 'player' && advRoleplayId === roleplayId && advCharacterIds.has(characterId)) return true;
    return false;
  }

  // Scène visée par une action de placement. Le MJ agit sur l'onglet qu'il a sous les yeux (sceneId
  // fourni). Un joueur agit TOUJOURS sur la scène en direct, et seulement si elle est montrée : il ne
  // peut ni viser ni deviner une scène en préparation.
  function targetSceneId(roleplayId, sceneId) {
    const seance = adventureEngine.getSeance(roleplayId);
    if (advRole === 'gm') return (typeof sceneId === 'string' && sceneId) ? sceneId : (seance?.liveSceneId || null);
    return (seance && seance.mapVisible && seance.liveSceneId) ? seance.liveSceneId : null;
  }

  // En lumière dynamique, le glisser d'un PNJ n'est relayé qu'au MJ : les joueurs ne reçoivent sa
  // position qu'au dépôt, et seulement s'ils le voient.
  function tokenRooms(roleplayId, sceneId, kind) {
    if (kind === 'npc' && sceneModes.get(String(sceneId)) === 'dynamic') return [`adv-gm:${roleplayId}`];
    return sceneRooms(roleplayId, sceneId);
  }

  socket.on('adv:token:drag', ({ roleplayId, sceneId, characterId, kind, x, y }) => {
    if (!canMoveToken(roleplayId, characterId, kind)) return;
    const target = targetSceneId(roleplayId, sceneId);
    if (!target) return;
    socket.to(tokenRooms(roleplayId, target, kind)).emit('adv:token:position', { sceneId: target, characterId, kind, x, y, final: false });
  });

  // Rayon (en cases de la grille FIXE du brouillard, voir FOG_GRID_COLUMNS côté client) découvert
  // autour d'un personnage qui se déplace.
  const FOG_REVEAL_RADIUS = 2;

  socket.on('adv:token:drop', async ({ roleplayId, sceneId, characterId, kind, x, y, col, row }) => {
    if (!canMoveToken(roleplayId, characterId, kind)) return;
    const target = targetSceneId(roleplayId, sceneId);
    if (!target) return;
    const scene = await adv.getScene(roleplayId, target);
    if (!scene) return;
    const dynamic = adv.isDynamic(scene);
    sceneModes.set(String(target), dynamic ? 'dynamic' : 'fog');
    // Premier dépôt par un joueur : dans une zone de départ, ou sur ce qu'il voit déjà (jamais dans le
    // noir), et sans rien découvrir du brouillard.
    const premierDepot = advRole !== 'gm' && kind === 'character' && !(scene.tokenPositions || []).some(p => p.characterId === characterId);
    if (premierDepot) {
      const verdict = adv.canPlayerPlaceAt(scene, x, y, { userId: String(getAdvUserId()), characterIds: advCharacterIds });
      if (!verdict.ok) return socket.emit('adv:token:refused', { characterId, message: verdict.message });
    }
    // Lumière dynamique : un joueur ne fait pas traverser un mur à son jeton, il s'arrête contre.
    if (dynamic && advRole !== 'gm') ({ x, y } = adv.limitPlayerMove(scene, characterId, x, y));
    const positions = await adv.setTokenPosition(roleplayId, target, characterId, x, y, kind);
    if (!positions) return;
    const saved = positions.find(p => p.characterId === characterId);
    io.to(tokenRooms(roleplayId, target, kind)).emit('adv:token:position', { sceneId: target, characterId, kind, x: saved?.x ?? x, y: saved?.y ?? y, final: true });

    if (dynamic) {
      if (kind !== 'sprite') await refreshPlayerVision(roleplayId, target);
      return;
    }
    if (kind === 'character' && !premierDepot && Number.isInteger(col) && Number.isInteger(row)) {
      const fog = await adv.autoRevealFog(roleplayId, target, col, row, FOG_REVEAL_RADIUS);
      if (fog) emitFog(roleplayId, target, fog);
    }
  });

  // Pose un nouveau sprite de décor sur une scène (MJ uniquement) — un id d'instance est généré
  // côté serveur pour permettre de poser plusieurs fois le même sprite sur une même scène.
  socket.on('adv:sprite:place', async ({ roleplayId, sceneId, spriteMediaId }) => {
    if (advRole !== 'gm' || advRoleplayId !== roleplayId) return;
    if (!spriteMediaId) return;
    const target = targetSceneId(roleplayId, sceneId);
    if (!target) return;
    const instanceId = `sprite_${randomBytes(6).toString('hex')}`;
    const positions = await adv.setTokenPosition(roleplayId, target, instanceId, 50, 50, 'sprite', spriteMediaId);
    if (!positions) return;
    io.to(sceneRooms(roleplayId, target)).emit('adv:token:position', {
      sceneId: target, characterId: instanceId, kind: 'sprite', spriteMediaId, x: 50, y: 50, final: true
    });
  });

  // Rotation discrète du token (touches Ctrl + flèches côté client)
  socket.on('adv:token:rotate', async ({ roleplayId, sceneId, characterId, kind, rotation }) => {
    if (!canMoveToken(roleplayId, characterId, kind)) return;
    const target = targetSceneId(roleplayId, sceneId);
    if (!target) return;
    const positions = await adv.setTokenRotation(roleplayId, target, characterId, rotation);
    if (!positions) return;
    const safeRotation = ((Number(rotation) || 0) % 360 + 360) % 360;
    const rotated = { sceneId: target, characterId, kind, rotation: safeRotation };
    if (kind === 'npc' && sceneModes.get(String(target)) === 'dynamic') {
      const scene = await adv.getScene(roleplayId, target);
      if (scene) return emitNpcEvent(roleplayId, scene, characterId, 'adv:token:rotated', rotated);
    }
    io.to(sceneRooms(roleplayId, target)).emit('adv:token:rotated', rotated);
  });

  // Retrait du token de la carte (touche Suppr côté client)
  socket.on('adv:token:remove', async ({ roleplayId, sceneId, characterId, kind }) => {
    if (!canMoveToken(roleplayId, characterId, kind)) return;
    const target = targetSceneId(roleplayId, sceneId);
    if (!target) return;
    const positions = await adv.removeTokenPosition(roleplayId, target, characterId);
    if (!positions) return;
    io.to(sceneRooms(roleplayId, target)).emit('adv:token:removed', { sceneId: target, characterId, kind });
    if (kind === 'character' && sceneModes.get(String(target)) === 'dynamic') await refreshPlayerVision(roleplayId, target);
  });

  // Effet visuel (public/js/effets.js) lancé sur la carte par le joueur d'un personnage ou le MJ :
  // transitoire comme un ping, joué chez tous ceux qui voient la scène. Le rayon et le projectile
  // partent du jeton du personnage s'il est posé sur cette scène. 3 effets par seconde au plus.
  let dernierEffet = 0;
  socket.on('adv:fx:play', async ({ roleplayId, sceneId, characterId, kind, effectId, x, y }) => {
    if (!advRole || advRoleplayId !== roleplayId) return;
    const isGm = advRole === 'gm';
    const isNpc = kind === 'npc';
    if (isNpc ? !isGm : (!isGm && !advCharacterIds.has(characterId))) return;
    const maintenant = Date.now();
    if (maintenant - dernierEffet < 330) return;
    dernierEffet = maintenant;
    const target = targetSceneId(roleplayId, sceneId);
    if (!target) return socket.emit('adv:error', 'Aucune carte n\'est montrée : l\'effet ne peut pas être lancé.');
    const px = Number(x), py = Number(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    let character;
    if (isNpc) {
      const doc = await adv.getOwnedAdventure(roleplayId, getAdvUserId());
      character = doc && (doc.npcs || []).find(n => n.id === characterId);
    } else {
      character = await adv.getCharacterById(roleplayId, characterId);
    }
    const effect = character && (character.effects || []).find(e => e.id === effectId);
    if (!effect) return;
    const scene = await adv.getScene(roleplayId, target);
    const jeton = scene && (scene.tokenPositions || []).find(t => t.characterId === characterId && (t.kind || 'character') === (isNpc ? 'npc' : 'character'));
    const fx = {
      sceneId: target, characterId, kind: isNpc ? 'npc' : 'character', name: effect.name, characterName: character.name,
      shape: effect.shape, theme: effect.theme, color: effect.color, size: effect.size,
      image: effect.imageMediaId ? {
        url: `/api/adventures/${roleplayId}/media/${effect.imageMediaId}/file`,
        video: !!effect.imageVideo, mode: effect.imageMode || 'fly', angle: effect.imageAngle || 0, size: effect.imageSize || 1
      } : null,
      from: jeton ? { x: jeton.x, y: jeton.y } : null,
      to: { x: Math.min(100, Math.max(0, px)), y: Math.min(100, Math.max(0, py)) }
    };
    // PNJ caché à un joueur (lumière dynamique) : il voit l'effet arriver, pas d'où ni de qui.
    if (isNpc && jeton && adv.isDynamic(scene)) {
      return emitNpcEvent(roleplayId, scene, characterId, 'adv:fx', fx, { ...fx, characterId: null, characterName: null, from: null });
    }
    io.to(sceneRooms(roleplayId, target)).emit('adv:fx', fx);
  });

  // Ping visuel (clic droit sur la carte ou un token) — purement transitoire, non persisté. Un ping
  // du MJ sur un onglet en préparation ne part pas chez les joueurs.
  socket.on('adv:ping', ({ roleplayId, sceneId, x, y, color }) => {
    if (!advRole || advRoleplayId !== roleplayId) return;
    const target = targetSceneId(roleplayId, sceneId);
    if (!target) return;
    const px = Number(x), py = Number(y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    const safeColor = adv.sanitizeTokenColor(color);
    io.to(sceneRooms(roleplayId, target)).emit('adv:ping', {
      sceneId: target, x: Math.min(100, Math.max(0, px)), y: Math.min(100, Math.max(0, py)), color: safeColor
    });
  });

  socket.on('disconnect', () => {
    if (advRole !== 'player' || !advRoleplayId) return;
    const seance = adventureEngine.getSeance(advRoleplayId);
    if (!seance) return;
    seance.connectedPlayers.delete(socket.id);
    io.to(`adv-gm:${advRoleplayId}`).emit('adv:gm:playerLeft', { characterIds: [...advCharacterIds] });
    io.to(`adv-players:${advRoleplayId}`).emit('adv:player:connectedCount', { count: seance.connectedPlayers.size });
  });
});

// ─── Start ───────────────────────────────────────────
connectDB().then(() => {
  server.listen(PORT, '0.0.0.0', () => {
    const interfaces = os.networkInterfaces();
    let localIP = 'localhost';
    for (const name of Object.keys(interfaces)) {
      for (const iface of interfaces[name]) {
        if (iface.family === 'IPv4' && !iface.internal) { localIP = iface.address; break; }
      }
    }

    console.log('');
    console.log('╔══════════════════════════════════════════════╗');
    console.log('║          🎭  ROLEMASTER  🎭                  ║');
    console.log('╠══════════════════════════════════════════════╣');
    console.log(`║  Dashboard: http://${localIP}:${PORT}/`);
    console.log(`║  Local:     http://localhost:${PORT}/`);
    console.log('╚══════════════════════════════════════════════╝');
    console.log('');
  });
}).catch(err => {
  console.error('[DB] Connexion échouée:', err);
  process.exit(1);
});
