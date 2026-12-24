// ============================================
// auth.js — Authentification via SSO VGAMES
// ============================================
const express = require('express');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('./models/User');

const router = express.Router();

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ error: 'Non authentifié' });
  next();
}

// Vérifie le cookie `jwt` posé par VGAMES (même SECRET_KEY, contrat HS256
// { id, username }) — ne touche jamais à la session, juste une lecture.
function readVgamesProfile(req) {
  const token = req.cookies && req.cookies.jwt;
  const secret = process.env.SECRET_KEY;
  if (!token) {
    console.log('[vgames-sso] pas de cookie jwt reçu');
    return null;
  }
  if (!secret) {
    console.error('[vgames-sso] SECRET_KEY manquante côté RoleMaster');
    return null;
  }
  try {
    const payload = jwt.verify(token, secret);
    if (typeof payload.id !== 'string' || typeof payload.username !== 'string') {
      console.error('[vgames-sso] payload JWT valide mais forme inattendue:', payload);
      return null;
    }
    return payload;
  } catch (err) {
    console.error('[vgames-sso] échec de vérification du JWT:', err.message);
    return null;
  }
}

function sanitizeUsername(raw) {
  return String(raw || '').toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30);
}

async function uniqueUsernameFrom(candidate, fallbackId) {
  let base = sanitizeUsername(candidate);
  if (base.length < 3) base = `joueur-${fallbackId.slice(-6)}`;
  let username = base;
  let suffix = 0;
  // eslint-disable-next-line no-await-in-loop
  while (await User.findOne({ username })) {
    suffix += 1;
    username = `${base}-${suffix}`.slice(0, 30);
  }
  return username;
}

// État SSO courant, sans effet de bord — alimente la page de login pour
// choisir entre "créer un compte" et "lier un compte existant".
router.get('/vgames-status', async (req, res) => {
  const vgamesUrl = process.env.VGAMES_URL || 'http://localhost:3000';
  const profile = readVgamesProfile(req);
  if (!profile) return res.json({ vgamesAuthenticated: false, vgamesUrl });

  const linked = await User.findOne({ vgamesId: profile.id });
  res.json({
    vgamesAuthenticated: true,
    linked: !!linked,
    suggestedUsername: linked ? linked.username : sanitizeUsername(profile.username),
    vgamesUrl,
  });
});

// Crée (ou retrouve) le compte RoleMaster "miroir" lié à l'utilisateur VGAMES courant.
router.post('/vgames-provision', async (req, res) => {
  const profile = readVgamesProfile(req);
  if (!profile) return res.status(401).json({ error: 'Cookie VGAMES absent ou invalide' });

  const existing = await User.findOne({ vgamesId: profile.id });
  if (existing) {
    req.session.userId = existing._id.toString();
    req.session.username = existing.username;
    req.session.vgamesId = profile.id;
    return res.json({ username: existing.username });
  }

  const username = await uniqueUsernameFrom(profile.username, profile.id);
  const user = await User.create({ username, vgamesId: profile.id });

  req.session.userId = user._id.toString();
  req.session.username = user.username;
  req.session.vgamesId = profile.id;
  res.status(201).json({ username: user.username });
});

// Lie un compte RoleMaster existant (ancien username/mot de passe) au compte
// VGAMES courant — les Roleplay/AdventureCharacter existants restent intacts
// puisque User._id ne change pas.
router.post('/link-legacy', async (req, res) => {
  const profile = readVgamesProfile(req);
  if (!profile) return res.status(401).json({ error: 'Cookie VGAMES absent ou invalide' });

  const { username, password } = req.body;
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Identifiants invalides.' });
  }

  const user = await User.findOne({ username: username.toLowerCase() });
  if (!user || !user.passwordHash) return res.status(401).json({ error: 'Identifiants incorrects.' });

  const valid = await bcrypt.compare(password, user.passwordHash);
  if (!valid) return res.status(401).json({ error: 'Identifiants incorrects.' });

  if (user.vgamesId && user.vgamesId !== profile.id) {
    return res.status(409).json({ error: 'Ce compte est déjà lié à un autre compte VGAMES.' });
  }

  user.vgamesId = profile.id;
  await user.save();

  req.session.userId = user._id.toString();
  req.session.username = user.username;
  req.session.vgamesId = profile.id;
  res.json({ username: user.username });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.json({ success: true });
  });
});

router.get('/me', (req, res) => {
  if (!req.session.userId) return res.status(401).json({ error: 'Non authentifié' });
  res.json({ username: req.session.username });
});

// ─── Fiche identité VGAMES (onglet « Identité » de la fenêtre « Mon profil ») ───
// VGAMES sert la fiche (pseudo, niveau, titre, décorations équipées) en image SVG publique,
// prévue pour être intégrée par les autres jeux : on donne son adresse, et le texte qu'elle contient
// (titre, pseudo, niveau) pour décrire l'image aux lecteurs d'écran.
async function texteDeLaCarte(url) {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return null;
    const svg = (await res.text()).slice(0, 200000);
    const morceaux = [...svg.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)]
      .map((m) => m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').trim())
      .filter(Boolean)
      .slice(0, 6);
    return morceaux.length ? morceaux.join(', ') : null;
  } catch { return null; }
}

router.get('/identite', requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select('username vgamesId').lean();
    if (!user) return res.status(404).json({ error: 'Compte introuvable' });
    const vgamesUrl = (process.env.VGAMES_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const carteUrl = user.vgamesId ? `${vgamesUrl}/api/identity-card?userId=${encodeURIComponent(user.vgamesId)}` : null;
    res.json({
      username: user.username,
      lieVgames: !!user.vgamesId,
      carteUrl,
      description: carteUrl ? await texteDeLaCarte(carteUrl) : null,
      profilUrl: `${vgamesUrl}/profile/edit`,
    });
  } catch (err) {
    console.error('[identite]', err);
    res.status(500).json({ error: 'Lecture du profil impossible' });
  }
});

// ─── Réglages de l'utilisateur (public/js/preferences.js) ───
const ANIMATIONS = ['effets', 'cartes', 'interface'];
function preferencesPubliques(user) {
  const a = (user && user.preferences && user.preferences.animations) || {};
  const animations = {};
  for (const k of ANIMATIONS) animations[k] = typeof a[k] === 'boolean' ? a[k] : null;
  return { animations };
}

router.get('/preferences', requireAuth, async (req, res) => {
  try {
    const user = await User.findById(req.session.userId).select('preferences').lean();
    if (!user) return res.status(404).json({ error: 'Compte introuvable' });
    res.json(preferencesPubliques(user));
  } catch (err) {
    console.error('[preferences] lecture', err);
    res.status(500).json({ error: 'Lecture des réglages impossible' });
  }
});

// Corps : { animations: { effets?, cartes?, interface? } }, chaque valeur true, false ou null.
// Seules les clés envoyées changent.
router.put('/preferences', requireAuth, async (req, res) => {
  const a = req.body && req.body.animations;
  if (!a || typeof a !== 'object' || Array.isArray(a)) return res.status(400).json({ error: 'Réglages invalides' });
  const set = {};
  for (const [k, v] of Object.entries(a)) {
    if (!ANIMATIONS.includes(k)) return res.status(400).json({ error: `Réglage inconnu : ${k}` });
    if (v !== null && typeof v !== 'boolean') return res.status(400).json({ error: `Valeur invalide pour ${k}` });
    set[`preferences.animations.${k}`] = v;
  }
  if (!Object.keys(set).length) return res.status(400).json({ error: 'Aucun réglage envoyé' });
  try {
    const user = await User.findByIdAndUpdate(req.session.userId, { $set: set }, { new: true, runValidators: true }).select('preferences').lean();
    if (!user) return res.status(404).json({ error: 'Compte introuvable' });
    res.json(preferencesPubliques(user));
  } catch (err) {
    console.error('[preferences] écriture', err);
    res.status(500).json({ error: 'Enregistrement des réglages impossible' });
  }
});

module.exports = { router, requireAuth, readVgamesProfile };
