// ============================================
// public/js/preferences.js — Réglages de l'utilisateur et fenêtre « Mon profil »
// ============================================
// Chargé dans le <head>, sans defer : il pose data-anim-interface sur <html> avant le premier rendu,
// d'après la dernière copie des réglages gardée dans le navigateur. Les vrais réglages sont ceux du
// compte (GET/PUT /api/auth/preferences) : ils sont relus dès que la page porte un bouton
// [data-parametres], qui ouvre la fenêtre « Mon profil » (onglets « Identité », la fiche VGAMES,
// et « Paramètres ») ; data-parametres="parametres" l'ouvre directement sur les réglages.
//
// Chaque animation vaut true (activée), false (coupée) ou null (suivre le réglage « moins
// d'animations » du système, valeur par défaut).
//   Preferences.anime('effets' | 'cartes' | 'interface') → true si l'animation doit jouer
//   Preferences.definir(type, true | false | null)       → enregistre sur le compte
//   Preferences.ecouter(fn)                              → fn() à chaque changement
(function (root) {
  const CLE = 'rm-preferences';
  const ANCIENNE_CLE_CARTES = 'rm-carte-animation'; // ancien bouton « Carte animée », par navigateur
  const TYPES = ['effets', 'cartes', 'interface'];
  const LIBELLES = {
    effets: {
      titre: 'Effets sur la carte',
      aide: 'Boules de feu, flèches et autres effets lancés en séance. Coupés, ils ne s\'affichent pas : un court message indique seulement qui a lancé quoi.'
    },
    cartes: {
      titre: 'Cartes animées',
      aide: 'Cartes vidéo et GIF. Coupées, elles restent figées sur leur première image. Le bouton « Carte animée » de la séance change aussi ce réglage.'
    },
    interface: {
      titre: 'Animations de l\'interface',
      aide: 'Ouverture des fenêtres et des tiroirs, fondus, déplacement des jetons.'
    }
  };

  const systeme = root.matchMedia ? root.matchMedia('(prefers-reduced-motion: reduce)') : null;
  const systemeReduit = () => !!(systeme && systeme.matches);

  function vide() { return { effets: null, cartes: null, interface: null }; }
  function nettoyer(a) {
    const r = vide();
    if (a && typeof a === 'object') for (const t of TYPES) if (typeof a[t] === 'boolean') r[t] = a[t];
    return r;
  }
  function lireCache() {
    try { return nettoyer(JSON.parse(localStorage.getItem(CLE) || '{}').animations); } catch { return vide(); }
  }
  function ecrireCache() {
    try { localStorage.setItem(CLE, JSON.stringify({ animations: animations })); } catch { /* stockage indisponible */ }
  }

  let animations = lireCache();
  const auditeurs = new Set();

  function anime(type) {
    const v = animations[type];
    return typeof v === 'boolean' ? v : !systemeReduit();
  }
  function appliquer() {
    document.documentElement.dataset.animInterface = anime('interface') ? 'oui' : 'non';
  }
  function prevenir() {
    appliquer();
    auditeurs.forEach((fn) => { try { fn(); } catch (err) { console.error(err); } });
    majFenetre();
  }
  function ecouter(fn) { auditeurs.add(fn); return () => auditeurs.delete(fn); }

  appliquer();
  if (systeme) {
    const changer = () => prevenir();
    if (systeme.addEventListener) systeme.addEventListener('change', changer); else systeme.addListener(changer);
  }
  // Un autre onglet a changé les réglages.
  root.addEventListener('storage', (e) => {
    if (e.key !== CLE) return;
    animations = lireCache();
    prevenir();
  });

  // ─── Échanges avec le compte ───
  let statut = '';
  let statutErreur = false;
  function poserStatut(texte, erreur) { statut = texte; statutErreur = !!erreur; majFenetre(true); }

  async function charger() {
    try {
      const res = await fetch('/api/auth/preferences', { credentials: 'same-origin' });
      if (!res.ok) return;
      const data = await res.json();
      animations = nettoyer(data.animations);
      ecrireCache();
      prevenir();
      migrerAncienBouton();
    } catch { /* hors ligne : on garde la copie locale */ }
  }

  // Le bouton « Carte animée » était mémorisé par navigateur : son dernier choix passe sur le compte.
  function migrerAncienBouton() {
    let ancien = null;
    try { ancien = localStorage.getItem(ANCIENNE_CLE_CARTES); localStorage.removeItem(ANCIENNE_CLE_CARTES); } catch { return; }
    if (animations.cartes === null && (ancien === 'lecture' || ancien === 'pause')) definir('cartes', ancien === 'lecture', { discret: true });
  }

  let envoi = Promise.resolve();
  function definir(type, valeur, { discret = false } = {}) {
    if (!TYPES.includes(type)) throw new Error(`Réglage inconnu : ${type}`);
    const v = typeof valeur === 'boolean' ? valeur : null;
    const avant = animations[type];
    if (avant === v) return Promise.resolve(true);
    animations = { ...animations, [type]: v };
    ecrireCache();
    prevenir();
    if (!discret) poserStatut('Enregistrement…');
    // Les envois partent l'un après l'autre, pour que le dernier choix l'emporte.
    envoi = envoi.then(async () => {
      try {
        const res = await fetch('/api/auth/preferences', {
          method: 'PUT',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ animations: { [type]: v } })
        });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
        if (!discret) poserStatut('Réglage enregistré sur votre compte.');
        return true;
      } catch (err) {
        if (animations[type] === v) { animations = { ...animations, [type]: avant }; ecrireCache(); prevenir(); }
        poserStatut(`Le réglage n'a pas pu être enregistré (${err.message}). Réessayez.`, true);
        return false;
      }
    });
    return envoi;
  }
  function revenirAuSysteme() {
    TYPES.filter((t) => animations[t] !== null).forEach((t) => definir(t, null));
  }

  // ─── Fenêtre « Mon profil » : onglets « Identité » (fiche VGAMES) et « Paramètres » ───
  let fenetre = null;
  let retourFocus = null;
  let identite = null;        // réponse de /api/auth/identite, lue à la première ouverture
  let identiteErreur = false;
  const ONGLETS = ['identite', 'parametres'];
  const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function construire() {
    fenetre = document.createElement('dialog');
    fenetre.className = 'modale parametres';
    fenetre.setAttribute('aria-labelledby', 'parametres-titre');
    fenetre.innerHTML = `
      <div class="modale__tete">
        <h2 class="modale__titre" id="parametres-titre">Mon profil</h2>
        <button type="button" class="bouton bouton--discret bouton--icone" data-action="fermer" aria-label="Fermer"><svg class="icone" aria-hidden="true"><use href="/icones.svg#i-fermer"/></svg></button>
      </div>
      <div class="onglets profil__onglets" role="tablist" aria-label="Mon profil">
        <button type="button" class="onglet" role="tab" id="profil-onglet-identite" aria-controls="profil-panneau-identite" data-onglet="identite">Identité</button>
        <button type="button" class="onglet" role="tab" id="profil-onglet-parametres" aria-controls="profil-panneau-parametres" data-onglet="parametres">Paramètres</button>
      </div>
      <div class="modale__corps">
        <section class="profil__panneau" role="tabpanel" id="profil-panneau-identite" aria-labelledby="profil-onglet-identite" data-panneau="identite">
          <div class="profil__identite" aria-live="polite"></div>
        </section>
        <section class="profil__panneau" role="tabpanel" id="profil-panneau-parametres" aria-labelledby="profil-onglet-parametres" data-panneau="parametres">
          <fieldset class="parametres__groupe">
            <legend class="parametres__legende">Animations</legend>
            <p class="parametres__intro" id="parametres-intro">Ces réglages sont enregistrés sur votre compte et vous suivent sur tous vos appareils. Tant que vous n'avez rien changé, chaque animation suit le réglage « moins d'animations » de votre système.</p>
            ${TYPES.map((t) => `
              <label class="case parametres__case">
                <input type="checkbox" data-type="${t}" aria-describedby="parametres-aide-${t}">
                <span><span class="parametres__nom">${esc(LIBELLES[t].titre)}</span>
                  <span class="parametres__aide" id="parametres-aide-${t}">${esc(LIBELLES[t].aide)} <span class="parametres__origine" data-origine="${t}"></span></span></span>
              </label>`).join('')}
            <button type="button" class="bouton bouton--discret bouton--petit parametres__systeme" data-action="systeme">Suivre le réglage du système</button>
          </fieldset>
          <p class="parametres__statut" role="status" aria-live="polite"></p>
        </section>
      </div>
      <div class="modale__pied">
        <button type="button" class="bouton" data-action="fermer">Fermer</button>
      </div>`;
    fenetre.addEventListener('change', (e) => {
      const t = e.target.dataset && e.target.dataset.type;
      if (t) definir(t, e.target.checked);
    });
    fenetre.addEventListener('click', (e) => {
      if (e.target === fenetre) { fermer(); return; } // clic sur le voile
      const onglet = e.target.closest('[data-onglet]');
      if (onglet) { choisirOnglet(onglet.dataset.onglet); return; }
      const action = e.target.closest('[data-action]');
      if (!action) return;
      if (action.dataset.action === 'fermer') fermer();
      if (action.dataset.action === 'systeme') revenirAuSysteme();
    });
    // Onglets au clavier : flèches gauche/droite, Début, Fin (focus et sélection ensemble).
    fenetre.querySelector('[role="tablist"]').addEventListener('keydown', (e) => {
      const i = ONGLETS.indexOf(ongletActif());
      let j = null;
      if (e.key === 'ArrowRight') j = (i + 1) % ONGLETS.length;
      else if (e.key === 'ArrowLeft') j = (i - 1 + ONGLETS.length) % ONGLETS.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = ONGLETS.length - 1;
      if (j === null) return;
      e.preventDefault();
      choisirOnglet(ONGLETS[j], true);
    });
    fenetre.addEventListener('close', () => {
      if (retourFocus && document.contains(retourFocus)) retourFocus.focus();
      retourFocus = null;
    });
    document.body.appendChild(fenetre);
  }

  function ongletActif() {
    const t = fenetre && fenetre.querySelector('[role="tab"][aria-selected="true"]');
    return t ? t.dataset.onglet : 'identite';
  }
  function choisirOnglet(nom, focus) {
    fenetre.querySelectorAll('[role="tab"]').forEach((t) => {
      const actif = t.dataset.onglet === nom;
      t.setAttribute('aria-selected', String(actif));
      t.tabIndex = actif ? 0 : -1;
      if (actif && focus) t.focus();
    });
    fenetre.querySelectorAll('[role="tabpanel"]').forEach((p) => { p.hidden = p.dataset.panneau !== nom; });
  }

  async function chargerIdentite() {
    identiteErreur = false;
    try {
      const res = await fetch('/api/auth/identite', { credentials: 'same-origin' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      identite = await res.json();
    } catch { identite = null; identiteErreur = true; }
    majIdentite();
  }
  function majIdentite() {
    if (!fenetre) return;
    const zone = fenetre.querySelector('.profil__identite');
    if (identiteErreur) { zone.innerHTML = '<p class="parametres__statut--erreur">Votre profil n\'a pas pu être chargé. Fermez puis rouvrez la fenêtre pour réessayer.</p>'; return; }
    if (!identite) { zone.innerHTML = '<p class="chargement">Chargement de votre fiche…</p>'; return; }
    const lien = `<a class="bouton profil__lien" href="${esc(identite.profilUrl)}" target="_blank" rel="noopener">Modifier ma fiche sur VGAMES<span class="lecteur-seul"> (nouvel onglet)</span></a>`;
    if (!identite.lieVgames) {
      zone.innerHTML = `<p>Votre compte RoleMaster <strong>${esc(identite.username)}</strong> n'est pas lié à un compte VGAMES : il n'a pas de fiche identité.</p>`;
      return;
    }
    // La fiche est une image servie par VGAMES ; sa description reprend le texte qu'elle contient.
    const alt = identite.description ? `Fiche identité VGAMES : ${identite.description}` : `Fiche identité VGAMES de ${identite.username}`;
    zone.innerHTML = `
      <img class="profil__carte" width="320" height="88" alt="${esc(alt)}" src="${esc(identite.carteUrl)}&v=${Date.now()}">
      <p class="profil__carte-erreur parametres__statut--erreur" hidden>La fiche n'a pas pu être chargée depuis VGAMES.</p>
      <p class="profil__texte">Votre fiche identité est celle de VGAMES : pseudo, avatar, niveau, titre et décorations. Elle se modifie sur VGAMES et apparaît ici telle quelle.</p>
      ${lien}`;
    const img = zone.querySelector('.profil__carte');
    img.addEventListener('error', () => { img.hidden = true; zone.querySelector('.profil__carte-erreur').hidden = false; }, { once: true });
  }

  function majFenetre(statutSeul) {
    if (!fenetre) return;
    const s = fenetre.querySelector('.parametres__statut');
    s.textContent = statut;
    s.classList.toggle('parametres__statut--erreur', statutErreur);
    if (statutSeul) return;
    for (const t of TYPES) {
      const c = fenetre.querySelector(`input[data-type="${t}"]`);
      c.checked = anime(t);
      fenetre.querySelector(`[data-origine="${t}"]`).textContent = animations[t] === null
        ? `(suit votre système : ${systemeReduit() ? 'coupé' : 'activé'})`
        : '';
    }
    const systemeBouton = fenetre.querySelector('[data-action="systeme"]');
    const cacher = TYPES.every((t) => animations[t] === null);
    // Le bouton disparaît une fois tout revenu au système : le focus passe à la première case.
    if (cacher && document.activeElement === systemeBouton) fenetre.querySelector('input[data-type]').focus();
    systemeBouton.hidden = cacher;
  }

  // ouvrir('parametres') ouvre directement l'onglet « Paramètres ».
  function ouvrir(onglet) {
    if (!fenetre) construire();
    statut = '';
    statutErreur = false;
    majFenetre();
    choisirOnglet(ONGLETS.includes(onglet) ? onglet : 'identite');
    majIdentite();
    chargerIdentite(); // relue à chaque ouverture : la fiche a pu changer sur VGAMES
    retourFocus = document.activeElement;
    fenetre.showModal();
    fenetre.querySelector('[role="tab"][aria-selected="true"]').focus();
  }
  function fermer() { if (fenetre && fenetre.open) fenetre.close(); }

  function brancher() {
    const boutons = document.querySelectorAll('[data-parametres]');
    boutons.forEach((b) => {
      b.setAttribute('aria-haspopup', 'dialog');
      b.addEventListener('click', () => ouvrir(b.dataset.parametres));
    });
    if (boutons.length) charger();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', brancher, { once: true });
  else brancher();

  root.Preferences = { anime, definir, ecouter, ouvrir, fermer, charger, TYPES };
})(window);
