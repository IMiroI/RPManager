// ============================================
// vgamesXp.js — Succès RoleMaster crédités sur le compte VGAMES du joueur
// ============================================
// Appel de serveur à serveur : POST {VGAMES_URL}/api/xp/grant, authentifié par GAMES_API_SECRET (même
// valeur que dans l'environnement de VGAMES). Les clés de succès et leur XP sont dans le catalogue de
// VGAMES (src/lib/gamification.ts), qui ne crédite un succès qu'une fois par joueur.
const User = require('./models/User');

const SUCCES = {
  premiereCampagne: 'rolemaster-first-campaign',
  coupCritique: 'rolemaster-critical'
};

// Succès déjà transmis (ou en cours d'envoi) depuis le démarrage : évite un appel à chaque critique,
// et deux envois simultanés pour le même joueur.
const transmis = new Set();
let absenceSignalee = false;

// Ne lève jamais d'erreur et n'est pas attendue : VGAMES indisponible ne doit pas gêner une partie.
// Un envoi raté est oublié, l'occasion suivante réessaiera.
async function crediterSucces(userId, achievement) {
  const secret = process.env.GAMES_API_SECRET;
  if (!secret) {
    if (!absenceSignalee) console.warn('[vgames-xp] GAMES_API_SECRET absent : aucun succès ne sera transmis à VGAMES.');
    absenceSignalee = true;
    return;
  }
  const cle = `${userId}:${achievement}`;
  if (transmis.has(cle)) return;
  transmis.add(cle);
  try {
    const user = await User.findById(userId).select('vgamesId').lean();
    // Compte non relié à VGAMES : il pourra l'être plus tard, on ne retient donc rien.
    if (!user?.vgamesId) { transmis.delete(cle); return; }
    const vgamesUrl = (process.env.VGAMES_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const res = await fetch(`${vgamesUrl}/api/xp/grant`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
      body: JSON.stringify({ userId: user.vgamesId, amount: 0, achievement }),
      signal: AbortSignal.timeout(5000)
    });
    if (!res.ok) throw new Error(`réponse ${res.status}`);
  } catch (err) {
    transmis.delete(cle);
    console.error(`[vgames-xp] ${achievement} non transmis : ${err.message}`);
  }
}

// Même règle que l'affichage du journal (public/js/competences.js) : un d100 à 5 ou moins.
function estReussiteCritique(jets) {
  return jets.some(jet => jet.parts.some(p => p.type === 'dice' && p.sides === 100 && p.rolls.some(v => v <= 5)));
}

module.exports = { SUCCES, crediterSucces, estReussiteCritique };
