// ============================================
// carte-media.js — Affichage d'une carte : image fixe, GIF ou vidéo (WebM/MP4) en boucle
// ============================================
// Partagé par la page du MJ et celle des joueurs. Une carte vidéo est jouée en boucle et sans son,
// chaque navigateur pour lui-même (pas de synchronisation). Chacun peut figer l'animation chez lui ;
// elle est figée d'office si le système demande moins d'animations. Le choix est gardé par navigateur.
(function (global) {
  const VIDEO = ['video/webm', 'video/mp4'];

  function estVideo(mime) { return VIDEO.includes(mime); }
  function estAnimee(mime) { return estVideo(mime) || mime === 'image/gif'; }

  // Réglage « Cartes animées » du compte (js/preferences.js) : le bouton de la séance et la fenêtre
  // « Paramètres » changent le même réglage. Sans ce module, le réglage du système.
  function animationVoulue() {
    if (global.Preferences) return global.Preferences.anime('cartes');
    return !(global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }
  function memoriser(lecture) {
    if (global.Preferences) global.Preferences.definir('cartes', lecture);
  }

  const attr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

  // Balisage de la carte. onload est appelé quand les dimensions sont connues (load pour une image,
  // loadedmetadata pour une vidéo). L'élément porte data-mime.
  function html({ id, src, mime, alt, onload, onerror }) {
    if (estVideo(mime)) {
      return `<video id="${id}" data-mime="${attr(mime)}" src="${attr(src)}" muted loop playsinline preload="auto" disablepictureinpicture`
        + ` aria-label="${attr(alt)}" onloadedmetadata="CarteMedia.demarrer(this); ${attr(onload)}" onerror="${attr(onerror)}"></video>`;
    }
    return `<img id="${id}" data-mime="${attr(mime || '')}" alt="${attr(alt)}" src="${attr(src)}"`
      + ` onload="CarteMedia.demarrer(this); ${attr(onload)}" onerror="${attr(onerror)}">`;
  }

  // Dimensions naturelles de la carte (0 tant qu'elles ne sont pas connues).
  function dimensions(el) {
    if (!el || el.hidden) return { w: 0, h: 0 };
    if (el.tagName === 'VIDEO') return { w: el.videoWidth || 0, h: el.videoHeight || 0 };
    return { w: el.naturalWidth || 0, h: el.naturalHeight || 0 };
  }
  function ratio(el) {
    const { w, h } = dimensions(el);
    return w && h ? w / h : 0;
  }

  // GIF figé : on peint l'image du moment sur un canvas posé par-dessus (un GIF ne se met pas en pause).
  function figerGif(img, figer) {
    const parent = img.parentElement;
    if (!parent) return;
    let gel = parent.querySelector('canvas.carte-gelee');
    if (!figer) { if (gel) gel.remove(); img.style.visibility = ''; return; }
    if (!img.naturalWidth) return;
    if (!gel) {
      gel = document.createElement('canvas');
      gel.className = 'carte-gelee';
      gel.setAttribute('aria-hidden', 'true');
      parent.insertBefore(gel, img.nextSibling);
    }
    gel.width = img.naturalWidth;
    gel.height = img.naturalHeight;
    try { gel.getContext('2d').drawImage(img, 0, 0); } catch { gel.remove(); return; }
    img.style.visibility = 'hidden';
  }

  function appliquer(el) {
    if (!el) return;
    const lecture = animationVoulue();
    if (el.tagName === 'VIDEO') {
      if (lecture) { const p = el.play(); if (p && p.catch) p.catch(() => {}); } else el.pause();
    } else if (el.dataset.mime === 'image/gif') {
      figerGif(el, !lecture);
    }
  }

  const boutons = new Set();
  function majBouton(bouton, el) {
    const anime = !!el && estAnimee(el.dataset.mime);
    bouton.hidden = !anime;
    if (!anime) return;
    const lecture = animationVoulue();
    bouton.setAttribute('aria-pressed', String(lecture));
    const libelle = bouton.querySelector('b');
    if (libelle) libelle.textContent = lecture ? 'animée' : 'figée';
    bouton.title = lecture ? 'Figer l\'animation de la carte, pour vous seulement' : 'Animer la carte, pour vous seulement';
  }

  // Appelé au chargement de la carte : applique le choix, puis met à jour les boutons.
  function demarrer(el) {
    appliquer(el);
    boutons.forEach(({ bouton, trouver }) => majBouton(bouton, trouver()));
  }

  // Branche un bouton « Animation » : trouver() renvoie l'élément de la carte affichée.
  function brancherBouton(bouton, trouver) {
    boutons.add({ bouton, trouver });
    bouton.addEventListener('click', () => {
      memoriser(!animationVoulue());
      const el = trouver();
      appliquer(el);
      majBouton(bouton, el);
    });
    majBouton(bouton, trouver());
  }
  // À appeler quand la carte est retirée ou remplacée.
  function rafraichirBoutons() { boutons.forEach(({ bouton, trouver }) => majBouton(bouton, trouver())); }
  // Le réglage a changé (fenêtre « Paramètres », autre onglet, système) : on l'applique aux cartes affichées.
  if (global.Preferences) {
    let precedent = animationVoulue();
    global.Preferences.ecouter(() => {
      const lecture = animationVoulue();
      if (lecture === precedent) return;
      precedent = lecture;
      boutons.forEach(({ bouton, trouver }) => { const el = trouver(); appliquer(el); majBouton(bouton, el); });
    });
  }

  global.CarteMedia = { estVideo, estAnimee, html, dimensions, ratio, demarrer, appliquer, brancherBouton, rafraichirBoutons, animationVoulue };
})(typeof window !== 'undefined' ? window : globalThis);
