// ============================================
// effets.js — Effets visuels sur la carte, façon Roll20 : une animation courte (explosion, rayon,
// entaille, vague tranchante, lumière…) jouée chez tout le monde, sans laisser de trace. Un effet
// peut porter une image (flèche, dague, sort) qui vole du jeton vers la cible ou apparaît sur la cible.
// Un effet appartient à un personnage (character.effects) ; une compétence peut en désigner un
// (skill.effectId) et le lancer avec son bouton « Effet ».
//
// Partie commune (navigateur et serveur, sans dépendance) : formes, couleurs, validation.
// Partie navigateur : Effets.jouer joue l'effet en WebGL avec PixiJS (effets-pixi.js, chargé à la
// demande) et se rabat sur le rendu 2D ci-dessous si WebGL ou PixiJS manque ; liste de la fiche
// (createEffectList) et visée sur la carte (Effets.viser).
// Routes : adventures.js « Effets d'un PJ ». Relais : socket « adv:fx:play » (server.js).
// ============================================
(function (root) {
  const SHAPES = {
    burst: 'Explosion', wave: 'Onde', slash: 'Entaille',
    beam: 'Rayon', projectile: 'Projectile', line: 'Ligne tranchante', slashwave: 'Vague tranchante',
    light: 'Halo de lumière', rays: 'Gerbe de lumière', sparkle: 'Scintillement',
    none: 'Aucune (image seule)'
  };
  // Regroupement pour le menu du formulaire.
  const SHAPE_GROUPS = [
    ['Impacts, sur la cible', ['burst', 'wave', 'slash']],
    ['Traits, depuis le jeton', ['beam', 'projectile', 'line', 'slashwave']],
    ['Lumières', ['light', 'rays', 'sparkle']],
    ['Image', ['none']]
  ];
  // Formes qui partent du jeton du personnage quand il est sur la scène (sinon : jouées sur la cible).
  const FROM_TOKEN = ['beam', 'projectile', 'line', 'slashwave'];
  const IMAGE_MODES = { fly: 'Vole du jeton vers la cible', target: 'Apparaît sur la cible', stretch: 'Étirée du jeton à la cible' };
  // Sens dans lequel l'image est dessinée (une flèche qui pointe vers la droite : 0) ; sert à l'orienter vers la cible.
  const IMAGE_ANGLES = { 0: 'la droite', 270: 'le haut', 180: 'la gauche', 90: 'le bas' };
  // Couleurs par thème, du cœur (clair) au bord (sombre).
  const THEMES = {
    feu: { label: 'Feu', couleurs: ['#fff3b0', '#ffb347', '#ff5a1f', '#b3200e'] },
    givre: { label: 'Givre', couleurs: ['#ffffff', '#bfe9ff', '#6cc4ff', '#2f7bd6'] },
    foudre: { label: 'Foudre', couleurs: ['#ffffff', '#fdf7a6', '#c9b7ff', '#7d5cff'] },
    poison: { label: 'Poison', couleurs: ['#e9ffb0', '#9be564', '#3fa34d', '#1f5f2c'] },
    sacre: { label: 'Sacré', couleurs: ['#ffffff', '#fff2c2', '#ffd86b', '#e0a526'] },
    ombre: { label: 'Ombre', couleurs: ['#c9b6e4', '#7b5ea7', '#43306b', '#1a1028'] },
    sang: { label: 'Sang', couleurs: ['#ffb3b3', '#e0414f', '#a3132b', '#5c0614'] },
    arcane: { label: 'Arcane', couleurs: ['#ffd6ff', '#ff7ce5', '#b84dff', '#5b2bd6'] }
  };
  const MAX_EFFECTS = 20;
  const NAME_MAX = 40;
  const SIZE_MIN = 1;
  const SIZE_MAX = 10;

  // Valide un effet venu du client. Renvoie { effect } ou { error }. newId() fournit l'id d'un effet neuf.
  function sanitize(e, newId) {
    if (!e || typeof e !== 'object') return { error: 'Effet invalide.' };
    const name = typeof e.name === 'string' ? e.name.trim().replace(/\s+/g, ' ').slice(0, NAME_MAX) : '';
    if (!name) return { error: 'Donnez un nom à l\'effet.' };
    if (!SHAPES[e.shape]) return { error: 'Forme d\'effet inconnue.' };
    const imageMediaId = typeof e.imageMediaId === 'string' && /^[a-f0-9]{24}$/i.test(e.imageMediaId) ? e.imageMediaId : null;
    if (e.shape === 'none' && !imageMediaId) return { error: 'Sans forme, l\'effet a besoin d\'une image.' };
    const imageMode = IMAGE_MODES[e.imageMode] ? e.imageMode : 'fly';
    const imageAngle = [0, 90, 180, 270].includes(Number(e.imageAngle)) ? Number(e.imageAngle) : 0;
    const imageSize = Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(Number(e.imageSize)) || 1));
    const theme = THEMES[e.theme] || e.theme === 'libre' ? e.theme : 'feu';
    const color = /^#[0-9a-f]{6}$/i.test(e.color || '') ? e.color.toLowerCase() : '#ff5a1f';
    const size = Math.min(SIZE_MAX, Math.max(SIZE_MIN, Math.round(Number(e.size)) || 2));
    const id = typeof e.id === 'string' && /^[\w-]{1,40}$/.test(e.id) ? e.id : newId();
    return { effect: { id, name, shape: e.shape, theme, color, size, imageMediaId, imageMode, imageAngle, imageSize } };
  }

  function couleurs(effect) {
    if (effect.theme !== 'libre') return (THEMES[effect.theme] || THEMES.feu).couleurs;
    const c = effect.color || '#ff5a1f';
    return [melanger(c, '#ffffff', 0.75), melanger(c, '#ffffff', 0.35), c, melanger(c, '#000000', 0.45)];
  }
  function melanger(a, b, t) {
    const p = (h) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
    const [r1, g1, b1] = p(a), [r2, g2, b2] = p(b);
    const m = (x, y) => Math.round(x + (y - x) * t).toString(16).padStart(2, '0');
    return `#${m(r1, r2)}${m(g1, g2)}${m(b1, b2)}`;
  }
  function describe(effect) {
    const theme = effect.theme === 'libre' ? 'couleur libre' : (THEMES[effect.theme] || THEMES.feu).label;
    const forme = effect.shape === 'none' ? 'Image seule' : `${SHAPES[effect.shape] || effect.shape} · ${theme} · ${effect.size} case${effect.size > 1 ? 's' : ''}`;
    return effect.imageMediaId && effect.shape !== 'none' ? `${forme} · ${effect.imageVideo ? 'animation' : 'image'}` : effect.imageMediaId && effect.imageVideo ? 'Animation seule' : forme;
  }

  const api = { SHAPES, SHAPE_GROUPS, FROM_TOKEN, IMAGE_MODES, IMAGE_ANGLES, THEMES, MAX_EFFECTS, NAME_MAX, SIZE_MIN, SIZE_MAX, sanitize, couleurs, describe };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }
  root.Effets = api;

  // ════════════════════ Navigateur ════════════════════
  // Réglage « Effets sur la carte » de l'utilisateur (js/preferences.js), sinon celui du système.
  const moinsDeMouvement = () => (root.Preferences
    ? !root.Preferences.anime('effets')
    : !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches));
  const rgba = (hex, a) => {
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    return `rgba(${r},${g},${b},${a})`;
  };
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const clamp01 = (t) => Math.min(1, Math.max(0, t));
  const lerp = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  const decale = (p, angle, d) => ({ x: p.x + Math.cos(angle) * d, y: p.y + Math.sin(angle) * d });
  const DUREES = { burst: 900, wave: 1100, slash: 650, beam: 750, line: 800, light: 1400, rays: 1500, sparkle: 1600, none: 0 };

  // Images des effets, chargées une fois par adresse.
  const images = new Map();
  function videoDe(url) {
    const v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.loop = true; v.src = url;
    v.play().catch(() => {});
    return v;
  }
  function imageDe(url) {
    let img = images.get(url);
    if (!img) { img = new Image(); img.decoding = 'async'; img.src = url; images.set(url, img); }
    return img;
  }
  const imagePrete = (img) => img && (img.tagName === 'VIDEO' ? img.readyState >= 2 : img.complete && img.naturalWidth > 0);
  const dimensions = (img) => (img.tagName === 'VIDEO' ? { w: img.videoWidth, h: img.videoHeight } : { w: img.naturalWidth, h: img.naturalHeight });

  // Un calque <canvas> par plateau, une seule boucle d'animation pour tous ses effets en cours.
  const calques = new Map(); // canvas → { actifs: [], boucle }

  // Joue un effet. fx : { shape, theme, color, size, from: {x,y}|null, to: {x,y},
  //   image: { url, mode: 'fly'|'target', angle, size }|null } en % de l'image ;
  // geom() : { w, h, cellPx } du plateau à l'instant (le zoom peut changer pendant l'animation).
  function jouer2d(canvas, fx, geom) {
    if (!canvas) return;
    let c = calques.get(canvas);
    if (!c) { c = { actifs: [], boucle: null }; calques.set(canvas, c); }
    const reduit = moinsDeMouvement();
    const pal = couleurs(fx);
    const debut = performance.now();
    const g0 = geom();
    const dist = fx.from ? Math.hypot((fx.to.x - fx.from.x) / 100 * g0.w, (fx.to.y - fx.from.y) / 100 * g0.h) : 0;
    const source = fx.from && dist > 2 ? fx.from : null;
    const trajet = source && !reduit ? Math.min(900, Math.max(250, dist * 1.4)) : 0;
    const img = fx.image && fx.image.url ? (fx.image.video ? videoDe(fx.image.url) : imageDe(fx.image.url)) : null;
    const imgVole = !!(img && fx.image.mode === 'fly' && source && !reduit);
    let dureeForme;
    if (reduit) dureeForme = fx.shape === 'none' ? 0 : 700;
    else if (fx.shape === 'projectile') dureeForme = trajet + 900;
    else if (fx.shape === 'slashwave') dureeForme = (trajet || 350) + 550;
    else dureeForme = DUREES[fx.shape] ?? 900;
    // Une image qui vole : les impacts attendent son arrivée ; les traits partent avec elle.
    const debutForme = imgVole && !FROM_TOKEN.includes(fx.shape) ? trajet : 0;
    const dureeImage = !img ? 0 : reduit ? 900 : imgVole ? trajet + 500 : Math.max(1200, dureeForme);
    const duree = Math.max(debutForme + dureeForme, dureeImage, 300);
    // Tirages faits une fois : particules (direction, vitesse, taille, couleur) et étoiles du scintillement.
    const particules = Array.from({ length: reduit ? 0 : 70 }, () => ({
      a: Math.random() * Math.PI * 2, v: 0.35 + Math.random() * 0.65, r: 0.04 + Math.random() * 0.08, col: pal[Math.floor(Math.random() * pal.length)]
    }));
    const etoiles = Array.from({ length: reduit ? 0 : 26 }, () => {
      const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random());
      return { x: Math.cos(a) * d, y: Math.sin(a) * d, t0: Math.random() * 0.6, s: 0.5 + Math.random() * 0.8 };
    });
    c.actifs.push({ fx: { ...fx, from: source }, pal, debut, duree, debutForme, dureeForme, trajet, img, imgVole, dureeImage, reduit, particules, etoiles, geom });
    if (!c.boucle) c.boucle = requestAnimationFrame((t) => dessiner(canvas, c, t));
  }

  function dessiner(canvas, c, t) {
    const g = c.actifs.length ? c.actifs[0].geom() : null;
    if (g && (canvas.width !== Math.round(g.w) || canvas.height !== Math.round(g.h))) {
      canvas.width = Math.round(g.w); canvas.height = Math.round(g.h);
    }
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    c.actifs = c.actifs.filter(a => t - a.debut < a.duree);
    for (const a of c.actifs) dessinerEffet(ctx, a, Math.max(0, t - a.debut), a.geom());
    c.boucle = c.actifs.length ? requestAnimationFrame((t2) => dessiner(canvas, c, t2)) : null;
    if (!c.boucle) ctx.clearRect(0, 0, canvas.width, canvas.height);
  }

  function dessinerEffet(ctx, a, ms, g) {
    const { fx, pal } = a;
    const px = (p) => ({ x: p.x / 100 * g.w, y: p.y / 100 * g.h });
    const cible = px(fx.to);
    const source = fx.from ? px(fx.from) : null;
    const rayon = Math.max(8, fx.size * g.cellPx / 2);
    // Direction du coup : du jeton vers la cible, sinon en diagonale (haut-gauche vers bas-droite).
    const theta = source ? Math.atan2(cible.y - source.y, cible.x - source.x) : Math.PI / 4;
    ctx.save();
    // Mélange normal (pas additif) : l'effet reste lisible sur une carte claire ou très colorée.
    ctx.globalCompositeOperation = 'source-over';

    if (a.reduit) {
      // Moins de mouvement : une forme fixe qui s'efface, sans déplacement.
      const alpha = 1 - ms / a.duree;
      if (fx.shape !== 'none') {
        if (FROM_TOKEN.includes(fx.shape) && source) trait(ctx, source, cible, Math.max(3, rayon * 0.15), pal, alpha);
        if (fx.shape === 'slash' || fx.shape === 'slashwave') croissant(ctx, decale(cible, theta, -rayon * 0.55), rayon, theta - Math.PI * 0.4, theta + Math.PI * 0.4, rayon * 0.2, pal, alpha);
        else disque(ctx, cible, rayon, pal, alpha * 0.8);
      }
      ctx.restore();
      if (a.img) dessinerImage(ctx, a, ms, cible, source, theta, g);
      return;
    }

    // Traînée de l'image qui vole (aux couleurs de l'effet, sauf « image seule »).
    if (a.imgVole && ms < a.trajet && fx.shape !== 'none') {
      const q = ms / a.trajet;
      for (let i = 6; i >= 1; i--) disque(ctx, lerp(source, cible, Math.max(0, q - i * 0.035)), Math.max(3, rayon * 0.16) * (1 - i / 8), pal, 0.22 * (1 - i / 7));
    }

    const m = ms - a.debutForme;
    if (m >= 0 && m <= a.dureeForme) dessinerForme(ctx, a, m, cible, source, rayon, theta);
    ctx.restore();
    if (a.img) dessinerImage(ctx, a, ms, cible, source, theta, g);
  }

  function dessinerForme(ctx, a, m, cible, source, rayon, theta) {
    const { fx, pal } = a;
    const p = clamp01(m / a.dureeForme);
    switch (fx.shape) {
      case 'burst': eclat(ctx, cible, rayon, pal, a.particules, p); break;
      case 'wave': {
        for (let i = 0; i < 3; i++) {
          const q = clamp01((p - i * 0.15) / 0.7);
          if (q <= 0 || q >= 1) continue;
          ctx.strokeStyle = rgba(pal[1 + (i % 3)], (1 - q) * 0.9);
          ctx.lineWidth = Math.max(2, rayon * 0.12 * (1 - q));
          ctx.beginPath(); ctx.arc(cible.x, cible.y, rayon * ease(q), 0, Math.PI * 2); ctx.stroke();
        }
        disque(ctx, cible, rayon * 0.35, pal, Math.max(0, 0.6 - p));
        break;
      }
      case 'beam': {
        const de = source || { x: cible.x, y: cible.y - rayon * 3 };
        const vacille = 0.75 + Math.random() * 0.25;
        const alpha = (p < 0.15 ? p / 0.15 : 1 - (p - 0.15) / 0.85) * vacille;
        trait(ctx, de, cible, Math.max(3, rayon * 0.22), pal, alpha);
        disque(ctx, cible, rayon * 0.5, pal, alpha * 0.8);
        break;
      }
      case 'projectile': {
        if (source && m < a.trajet) {
          if (a.imgVole) break; // l'image tient lieu de projectile, sa traînée est déjà dessinée
          const q = ease(m / a.trajet);
          for (let i = 6; i >= 0; i--) {
            disque(ctx, lerp(source, cible, Math.max(0, q - i * 0.04)), Math.max(3, rayon * 0.22) * (1 - i / 8), pal, 0.25 * (1 - i / 7));
          }
          disque(ctx, lerp(source, cible, q), Math.max(4, rayon * 0.28), pal, 1);
        } else {
          eclat(ctx, cible, rayon, pal, a.particules, (m - a.trajet) / (a.dureeForme - a.trajet));
        }
        break;
      }
      case 'slash': entaille(ctx, cible, rayon, theta, pal, p, a.particules); break;
      case 'line': ligneTranchante(ctx, source || decale(cible, theta, -rayon * 2), cible, rayon, pal, p, a.particules); break;
      case 'slashwave': vagueTranchante(ctx, a, m, cible, source, rayon, theta); break;
      case 'light': halo(ctx, cible, rayon, pal, p); break;
      case 'rays': gerbe(ctx, cible, rayon, pal, p); break;
      case 'sparkle': {
        disque(ctx, cible, rayon * 1.1, pal, 0.18 * Math.sin(Math.PI * p));
        for (const e of a.etoiles) {
          const t = (p - e.t0) / 0.4;
          if (t <= 0 || t >= 1) continue;
          etoile(ctx, { x: cible.x + e.x * rayon, y: cible.y + e.y * rayon - p * rayon * 0.15 }, Math.max(3, rayon * 0.22 * e.s * Math.sin(Math.PI * t)), pal, Math.sin(Math.PI * t));
        }
        break;
      }
      default: break; // « none » : l'image seule
    }
  }

  // Croissant de lame : arc extérieur de rayon R entre a0 et a1, effilé aux deux bouts.
  function croissant(ctx, centre, R, a0, a1, epaisseur, pal, alpha) {
    if (alpha <= 0 || a1 <= a0 || R <= 0) return;
    const n = 28;
    ctx.beginPath();
    for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; ctx.lineTo(centre.x + Math.cos(a) * R, centre.y + Math.sin(a) * R); }
    for (let i = n; i >= 0; i--) {
      const u = i / n, a = a0 + (a1 - a0) * u, r = R - epaisseur * Math.sin(Math.PI * u);
      ctx.lineTo(centre.x + Math.cos(a) * r, centre.y + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.shadowColor = rgba(pal[2], alpha);
    ctx.shadowBlur = Math.max(4, epaisseur * 1.2);
    ctx.fillStyle = rgba(pal[2], alpha * 0.75);
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = rgba(pal[0], alpha);
    ctx.lineWidth = Math.max(1.5, epaisseur * 0.18);
    ctx.beginPath(); ctx.arc(centre.x, centre.y, R, a0, a1); ctx.stroke();
  }

  // Entaille : une lame balaie la cible en arc puis s'efface, avec des étincelles au bout de la lame.
  function entaille(ctx, cible, R, theta, pal, p, particules) {
    const centre = decale(cible, theta, -R * 0.55);
    const ouverture = Math.PI * 0.8;
    const a0 = theta - ouverture / 2, a1 = theta + ouverture / 2;
    const balaye = ease(clamp01(p / 0.35));
    const fondu = p < 0.35 ? 1 : 1 - (p - 0.35) / 0.65;
    const tete = a0 + (a1 - a0) * balaye;
    croissant(ctx, centre, R, a0, tete, R * 0.24 * (0.4 + 0.6 * fondu), pal, fondu);
    const bout = decale(centre, tete, R);
    const q = clamp01(p / 0.6);
    for (const s of particules.slice(0, 18)) {
      const d = R * 0.5 * s.v * ease(q);
      ctx.fillStyle = rgba(s.col, Math.max(0, 1 - q));
      ctx.beginPath(); ctx.arc(bout.x + Math.cos(s.a) * d, bout.y + Math.sin(s.a) * d, Math.max(1, R * s.r * 0.5), 0, Math.PI * 2); ctx.fill();
    }
  }

  // Ligne tranchante : une lame droite file jusqu'à la cible et la dépasse, puis des éclats jaillissent de la coupure.
  function ligneTranchante(ctx, de, vers, R, pal, p, particules) {
    const L = Math.hypot(vers.x - de.x, vers.y - de.y) || 1;
    const ux = (vers.x - de.x) / L, uy = (vers.y - de.y) / L;
    const fin = { x: vers.x + ux * R * 0.4, y: vers.y + uy * R * 0.4 };
    const avance = ease(clamp01(p / 0.3));
    const alpha = p < 0.3 ? 1 : 1 - (p - 0.3) / 0.7;
    const queue = lerp(de, fin, clamp01((p - 0.2) / 0.6) * 0.85);
    trait(ctx, queue, lerp(de, fin, avance), Math.max(2, R * 0.1) * (0.4 + 0.6 * alpha), pal, alpha);
    const q = clamp01((p - 0.25) / 0.75);
    if (q <= 0) return;
    for (const s of particules.slice(0, 40)) {
      const cote = s.a > Math.PI ? 1 : -1;
      const base = lerp(de, fin, s.v);
      const d = R * 0.6 * s.v * ease(q);
      ctx.fillStyle = rgba(s.col, Math.max(0, 1 - q));
      ctx.beginPath(); ctx.arc(base.x - uy * d * cote, base.y + ux * d * cote, Math.max(1, R * s.r * 0.45), 0, Math.PI * 2); ctx.fill();
    }
  }

  // Vague tranchante : un croissant se détache, file vers la cible en grandissant, puis se dissipe.
  function vagueTranchante(ctx, a, m, cible, source, R, theta) {
    const voyage = a.trajet || 350;
    const depart = source || decale(cible, theta, -R * 2.5);
    const q = clamp01(m / voyage);
    const apres = clamp01((m - voyage) / Math.max(1, a.dureeForme - voyage));
    const alpha = m < voyage ? 1 : 1 - apres;
    const r = R * (0.35 + 0.65 * q) * (1 + 0.35 * apres);
    for (let i = 2; i >= 0; i--) {
      const pos = lerp(depart, cible, ease(Math.max(0, q - i * 0.08)));
      const ri = r * (1 - i * 0.08);
      croissant(ctx, decale(pos, theta, -ri * 0.6), ri, theta - Math.PI * 0.42, theta + Math.PI * 0.42, ri * 0.26, a.pal, alpha * (i === 0 ? 1 : 0.3 / i));
    }
  }

  // Halo de lumière : une lueur douce enfle, palpite une fois et s'éteint.
  function halo(ctx, c, R, pal, p) {
    const k = p < 0.3 ? ease(p / 0.3) : p < 0.55 ? 1 - 0.25 * Math.sin((p - 0.3) / 0.25 * Math.PI) : 1 - (p - 0.55) / 0.45;
    if (k <= 0) return;
    const r = R * 1.6;
    const grad = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, r);
    grad.addColorStop(0, rgba(pal[0], 0.9 * k));
    grad.addColorStop(0.3, rgba(pal[1], 0.5 * k));
    grad.addColorStop(0.7, rgba(pal[2], 0.15 * k));
    grad.addColorStop(1, rgba(pal[3], 0));
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(c.x, c.y, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = rgba(pal[1], 0.4 * k);
    ctx.lineWidth = Math.max(1.5, R * 0.05);
    ctx.beginPath(); ctx.arc(c.x, c.y, R * (0.6 + 0.3 * p), 0, Math.PI * 2); ctx.stroke();
  }

  // Gerbe de lumière : des rayons tournent lentement autour d'un cœur lumineux.
  function gerbe(ctx, c, R, pal, p) {
    const k = p < 0.2 ? ease(p / 0.2) : 1 - clamp01((p - 0.6) / 0.4);
    if (k <= 0) return;
    const n = 14, rotation = p * 0.6, larg = 0.07;
    for (let i = 0; i < n; i++) {
      const a = rotation + i * Math.PI * 2 / n;
      const long = R * (0.9 + 0.5 * ((i * 37) % 10) / 10) * (0.6 + 0.4 * k);
      const grad = ctx.createLinearGradient(c.x, c.y, c.x + Math.cos(a) * long, c.y + Math.sin(a) * long);
      grad.addColorStop(0, rgba(pal[0], 0.8 * k));
      grad.addColorStop(1, rgba(pal[2], 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(c.x, c.y);
      ctx.lineTo(c.x + Math.cos(a - larg) * long, c.y + Math.sin(a - larg) * long);
      ctx.lineTo(c.x + Math.cos(a + larg) * long, c.y + Math.sin(a + larg) * long);
      ctx.closePath(); ctx.fill();
    }
    disque(ctx, c, R * 0.45, pal, k);
  }

  // Étoile à quatre branches (scintillement).
  function etoile(ctx, p, r, pal, alpha) {
    if (alpha <= 0) return;
    disque(ctx, p, r * 0.8, pal, alpha * 0.5);
    const i = r * 0.22;
    ctx.fillStyle = rgba(pal[0], alpha);
    ctx.beginPath();
    ctx.moveTo(p.x, p.y - r); ctx.lineTo(p.x + i, p.y - i); ctx.lineTo(p.x + r, p.y); ctx.lineTo(p.x + i, p.y + i);
    ctx.lineTo(p.x, p.y + r); ctx.lineTo(p.x - i, p.y + i); ctx.lineTo(p.x - r, p.y); ctx.lineTo(p.x - i, p.y - i);
    ctx.closePath(); ctx.fill();
  }

  // Image de l'effet : vole du jeton vers la cible (orientée dans le sens du trajet), ou apparaît sur la cible.
  function dessinerImage(ctx, a, ms, cible, source, theta, g) {
    const img = a.img;
    if (!imagePrete(img)) return;
    const im = a.fx.image;
    const L = Math.max(12, (im.size || 1) * g.cellPx);
    const dim = dimensions(img);
    const k = L / Math.max(dim.w, dim.h);
    const w = dim.w * k, h = dim.h * k;
    let pos = cible, rot = 0, alpha = 1, echelle = 1;
    if (a.reduit) {
      alpha = 1 - ms / a.dureeImage;
    } else if (a.imgVole) {
      rot = theta - (im.angle || 0) * Math.PI / 180;
      if (ms < a.trajet) pos = lerp(source, cible, ms / a.trajet);
      else alpha = 1 - (ms - a.trajet) / 500;
    } else {
      const q = ms / a.dureeImage;
      echelle = q < 0.12 ? 0.6 + 0.4 * ease(q / 0.12) : 1;
      alpha = q < 0.6 ? 1 : 1 - (q - 0.6) / 0.4;
    }
    if (alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = clamp01(alpha);
    ctx.translate(pos.x, pos.y);
    ctx.rotate(rot);
    ctx.scale(echelle, echelle);
    ctx.drawImage(img, -w / 2, -h / 2, w, h);
    ctx.restore();
  }

  function disque(ctx, p, r, pal, alpha) {
    if (alpha <= 0 || r <= 0) return;
    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
    grad.addColorStop(0, rgba(pal[0], alpha));
    grad.addColorStop(0.4, rgba(pal[1], alpha * 0.8));
    grad.addColorStop(1, rgba(pal[3], 0));
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
  }
  function trait(ctx, a, b, largeur, pal, alpha) {
    if (alpha <= 0) return;
    ctx.lineCap = 'round';
    [[largeur * 2.4, pal[3], 0.35], [largeur * 1.3, pal[2], 0.7], [largeur * 0.5, pal[0], 1]].forEach(([w, col, k]) => {
      ctx.strokeStyle = rgba(col, alpha * k);
      ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    });
  }
  function eclat(ctx, p, rayon, pal, particules, q) {
    q = clamp01(q);
    disque(ctx, p, rayon * (0.4 + 0.6 * ease(Math.min(1, q * 2))), pal, Math.max(0, 1 - q * 1.4));
    for (const s of particules) {
      const d = rayon * s.v * ease(q);
      ctx.fillStyle = rgba(s.col, Math.max(0, 1 - q));
      ctx.beginPath();
      ctx.arc(p.x + Math.cos(s.a) * d, p.y + Math.sin(s.a) * d, Math.max(1, rayon * s.r * (1 - q * 0.6)), 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // ─── Liste « Effets » de la fiche ───
  // opts : { roleplayId, getEntity, idPrefix, onUpdated, onStart, launch(effectId)?, launchAttrs,
  //          toast, confirmer, afterRender }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const ic = (name) => `<svg class="icone icone--petite" aria-hidden="true"><use href="/icones.svg#i-${name}"/></svg>`;
  const etats = new Map();
  let pendingFocus = null;
  let annonce = null;
  function annoncer(texte) {
    if (!annonce) {
      annonce = document.createElement('p');
      annonce.className = 'lecteur-seul';
      annonce.setAttribute('role', 'status');
      document.body.appendChild(annonce);
    }
    annonce.textContent = '';
    setTimeout(() => { annonce.textContent = texte; }, 50);
  }

  function pastille(effect) {
    const pal = couleurs(effect);
    return `<span class="effet__pastille" style="background: radial-gradient(circle, ${pal[0]} 0%, ${pal[1]} 35%, ${pal[2]} 65%, ${pal[3]} 100%)" aria-hidden="true"></span>`;
  }

  function createEffectList(container, opts) {
    const uid = `effets-${opts.idPrefix}`;
    const etat = () => {
      const k = `${uid}|${opts.getEntity()?.id}`;
      if (!etats.has(k)) etats.set(k, { editing: null, draft: null, erreur: null });
      return etats.get(k);
    };
    const f = (key) => `data-focus="${key}" data-focus-id="${uid}-${key}"`;
    // Propriétaire : « character » (PJ) ou « npc » (PNJ, MJ seul) — même liste, autre adresse.
    const proprio = () => `/api/adventures/${typeof opts.roleplayId === 'function' ? opts.roleplayId() : opts.roleplayId}/${opts.ownerPath || 'character'}/${opts.getEntity().id}`;
    const base = () => `${proprio()}/effects`;
    let busy = false;

    function formHtml(effect) {
      const d = etat().draft || {
        name: effect?.name || '', shape: effect?.shape || 'burst', theme: effect?.theme || 'feu', color: effect?.color || '#ff5a1f', size: effect?.size || 2,
        imageMediaId: effect?.imageMediaId || '', imageVideo: !!effect?.imageVideo, imageMode: effect?.imageMode || 'fly', imageAngle: effect?.imageAngle || 0, imageSize: effect?.imageSize || 1
      };
      const e = etat().erreur;
      const ei = etat().erreurImage;
      const envoi = etat().envoiImage;
      return `<form class="effets__formulaire" data-form="${effect ? esc(effect.id) : 'new'}" novalidate aria-labelledby="${uid}-titre">
        <p class="competences__titre-form" id="${uid}-titre">${effect ? `Modifier « ${esc(effect.name)} »` : 'Nouvel effet'}</p>
        <div class="competences__champ">
          <label class="libelle" for="${uid}-nom">Nom</label>
          <input type="text" class="champ champ--petit" id="${uid}-nom" data-field="name" ${f('champ-nom')} maxlength="${NAME_MAX}" value="${esc(d.name)}" placeholder="Boule de feu" autocomplete="off"${e ? ` aria-invalid="true" aria-describedby="${uid}-err"` : ''}>
          ${e ? `<p class="champ-erreur" id="${uid}-err">${esc(e)}</p>` : ''}
        </div>
        <div class="competences__champ">
          <label class="libelle" for="${uid}-forme">Forme</label>
          <select class="champ champ--petit" id="${uid}-forme" data-field="shape" ${f('champ-forme')}>
            ${SHAPE_GROUPS.map(([titre, cles]) => `<optgroup label="${titre}">${cles.map(k => `<option value="${k}"${d.shape === k ? ' selected' : ''}>${SHAPES[k]}</option>`).join('')}</optgroup>`).join('')}
          </select>
        </div>
        <div class="competences__champ">
          <label class="libelle" for="${uid}-theme">Couleur</label>
          <span class="effets__couleur">
            <select class="champ champ--petit" id="${uid}-theme" data-field="theme" ${f('champ-theme')}>
              ${Object.entries(THEMES).map(([k, v]) => `<option value="${k}"${d.theme === k ? ' selected' : ''}>${v.label}</option>`).join('')}
              <option value="libre"${d.theme === 'libre' ? ' selected' : ''}>Couleur libre…</option>
            </select>
            <input type="color" class="champ champ--couleur" data-field="color" ${f('champ-couleur')} value="${esc(d.color)}" aria-label="Couleur libre de l'effet"${d.theme === 'libre' ? '' : ' hidden'}>
          </span>
        </div>
        <div class="competences__champ">
          <label class="libelle" for="${uid}-taille">Taille, en cases</label>
          <input type="number" class="champ champ--petit chiffres" id="${uid}-taille" data-field="size" ${f('champ-taille')} min="${SIZE_MIN}" max="${SIZE_MAX}" step="1" value="${esc(d.size)}">
        </div>
        <div class="competences__champ competences__champ--large effets__image" role="group" aria-labelledby="${uid}-img-lib">
          <span class="libelle" id="${uid}-img-lib">Image ou animation <span class="texte-aide">(facultatif : flèche, dague, sort…)</span></span>
          <input type="hidden" data-field="imageMediaId" value="${esc(d.imageMediaId || '')}">
          <input type="hidden" data-field="imageVideo" value="${d.imageVideo ? '1' : ''}">
          <span class="effets__image-ligne">
            ${d.imageMediaId ? (d.imageVideo
              ? `<video class="effets__image-vignette" src="${esc(imageUrl(d.imageMediaId))}" muted loop${moinsDeMouvement() ? '' : ' autoplay'} playsinline aria-label="Animation de l'effet"></video>`
              : `<img class="effets__image-vignette" src="${esc(imageUrl(d.imageMediaId))}" alt="Image de l'effet">`) : ''}
            <button type="button" class="bouton bouton--discret bouton--petit" data-act="image-choose" ${f('image-choisir')}${envoi ? ' aria-disabled="true"' : ''} aria-describedby="${uid}-img-aide${ei ? ` ${uid}-img-err` : ''}">${ic('televerser')}${envoi ? 'Envoi…' : d.imageMediaId ? 'Changer l\'image' : 'Choisir une image'}</button>
            ${d.imageMediaId ? `<button type="button" class="bouton bouton--discret bouton--petit" data-act="image-remove" ${f('image-retirer')}>Retirer l'image</button>` : ''}
            <input type="file" class="effets__fichier" accept="image/png,image/jpeg,image/webp,image/gif,video/webm" hidden>
          </span>
          <p class="texte-aide" id="${uid}-img-aide">Image PNG, JPEG, WebP ou GIF (3 Mo au plus), ou animation WebM à fond transparent (8 Mo au plus). Safari affiche le fond des WebM en noir.</p>
          ${ei ? `<p class="champ-erreur" id="${uid}-img-err">${esc(ei)}</p>` : ''}
        </div>
        ${d.imageMediaId ? `
        <div class="competences__champ">
          <label class="libelle" for="${uid}-img-mode">Mouvement de l'image</label>
          <select class="champ champ--petit" id="${uid}-img-mode" data-field="imageMode" ${f('champ-img-mode')}>
            ${Object.entries(IMAGE_MODES).map(([k, v]) => `<option value="${k}"${d.imageMode === k ? ' selected' : ''}>${v}</option>`).join('')}
          </select>
        </div>
        <div class="competences__champ">
          <label class="libelle" for="${uid}-img-angle">Sur l'image, la pointe est vers</label>
          <select class="champ champ--petit" id="${uid}-img-angle" data-field="imageAngle" ${f('champ-img-angle')} aria-describedby="${uid}-img-angle-aide">
            ${Object.entries(IMAGE_ANGLES).map(([k, v]) => `<option value="${k}"${Number(d.imageAngle) === Number(k) ? ' selected' : ''}>${v}</option>`).join('')}
          </select>
          <p class="texte-aide" id="${uid}-img-angle-aide">Pour tourner l'image vers la cible quand elle vole ou qu'elle est étirée.</p>
        </div>
        <div class="competences__champ">
          <label class="libelle" for="${uid}-img-taille">Taille de l'image, en cases</label>
          <input type="number" class="champ champ--petit chiffres" id="${uid}-img-taille" data-field="imageSize" ${f('champ-img-taille')} min="${SIZE_MIN}" max="${SIZE_MAX}" step="1" value="${esc(d.imageSize)}">
        </div>` : ''}
        <div class="competences__champ competences__champ--large effets__apercu">
          <canvas class="effets__apercu-canvas" width="240" height="120" aria-hidden="true"></canvas>
          <button type="button" class="bouton bouton--discret bouton--petit" data-act="preview" ${f('apercu')}>${ic('lecture')}Aperçu</button>
        </div>
        <div class="competences__boutons">
          <button type="submit" class="bouton bouton--petit" ${f('enregistrer')}>${effect ? 'Enregistrer' : 'Ajouter'}</button>
          <button type="button" class="bouton bouton--discret bouton--petit" data-act="cancel">Annuler</button>
        </div>
      </form>`;
    }

    function render(focusKey) {
      const entity = opts.getEntity();
      if (!entity) { container.innerHTML = ''; return; }
      const active = document.activeElement;
      let key = focusKey || (container.contains(active) ? active.dataset.focus : null);
      if (pendingFocus && pendingFocus.uid === uid && pendingFocus.entityId === entity.id) { key = pendingFocus.key; pendingFocus = null; }
      const e = etat();
      const effets = entity.effects || [];
      if (e.editing && e.editing !== 'new' && !effets.some(x => x.id === e.editing)) { e.editing = null; e.draft = null; e.erreur = null; }
      const lignes = effets.map(x => {
        if (e.editing === x.id) return `<li class="competences__ligne">${formHtml(x)}</li>`;
        const nom = esc(x.name), id = esc(x.id);
        return `<li class="competence competences__ligne effet">
          <span class="competence__nom">${pastille(x)}${nom}</span>
          <span class="competence__actions">
            ${opts.launch ? `<button type="button" class="bouton bouton--petit" data-act="launch" data-effect="${id}" ${f(`lancer-${id}`)} aria-label="Lancer ${nom} sur la carte" ${opts.launchAttrs || ''}>${ic('placer')}Sur la carte</button>` : ''}
            <button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="edit" data-effect="${id}" ${f(`modifier-${id}`)} aria-label="Modifier ${nom}" title="Modifier">${ic('modifier')}</button>
            <button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="delete" data-effect="${id}" ${f(`supprimer-${id}`)} aria-label="Supprimer ${nom}" title="Supprimer">${ic('supprimer')}</button>
          </span>
          <span class="competence__detail">${esc(describe(x))}</span>
        </li>`;
      }).join('');
      container.innerHTML = `<div class="competences effets">
        ${effets.length ? `<ul class="competences__liste">${lignes}</ul>` : '<p class="fiche__vide">Aucun effet.</p>'}
        ${e.editing === 'new' ? formHtml(null) : (effets.length < MAX_EFFECTS ? `<button type="button" class="bouton bouton--discret bouton--petit" data-act="add" ${f('ajouter')}>${ic('ajouter')}Créer un effet</button>` : `<p class="texte-aide">${MAX_EFFECTS} effets au plus.</p>`)}
      </div>`;
      const cible = key && container.querySelector(`[data-focus="${CSS.escape(key)}"]`);
      if (cible) {
        cible.focus({ preventScroll: true });
        if (cible.type === 'text') cible.setSelectionRange(cible.value.length, cible.value.length);
      }
      if (opts.afterRender) opts.afterRender();
    }

    function imageUrl(mediaId) {
      const rp = typeof opts.roleplayId === 'function' ? opts.roleplayId() : opts.roleplayId;
      return `/api/adventures/${rp}/media/${mediaId}/file`;
    }

    function lire(form) {
      const val = (champ, defaut) => form.querySelector(`[data-field="${champ}"]`)?.value ?? defaut;
      const ancien = etat().draft || {};
      return {
        name: val('name', ''),
        shape: val('shape', 'burst'),
        theme: val('theme', 'feu'),
        color: val('color', '#ff5a1f'),
        size: Number(val('size', 2)),
        imageMediaId: val('imageMediaId', ''),
        imageMode: val('imageMode', ancien.imageMode || 'fly'),
        imageAngle: Number(val('imageAngle', ancien.imageAngle || 0)),
        imageSize: Number(val('imageSize', ancien.imageSize || 1)),
        imageVideo: val('imageVideo', ancien.imageVideo ? '1' : '') === '1'
      };
    }

    // Image choisie : envoyée tout de suite, retenue dans le brouillon, enregistrée avec l'effet.
    async function envoyerImage(form, fichier) {
      const e = etat();
      e.draft = lire(form);
      e.erreurImage = null;
      const estVideo = fichier.type === 'video/webm';
      if (fichier.size > (estVideo ? 8 : 3) * 1024 * 1024) { e.erreurImage = estVideo ? 'Animation trop lourde : 8 Mo au plus.' : 'Image trop lourde : 3 Mo au plus.'; render('image-choisir'); return; }
      e.envoiImage = true;
      render('image-choisir');
      try {
        const fd = new FormData();
        fd.append('file', fichier);
        const res = await fetch(`${proprio()}/effect-image`, { method: 'POST', body: fd });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) e.erreurImage = data.error || 'L\'image n\'a pas pu être envoyée.';
        else { e.draft = { ...e.draft, imageMediaId: data.mediaId, imageVideo: !!data.video }; annoncer(`${data.video ? 'Animation' : 'Image'} ajoutée à l'effet. Enregistrez pour la garder.`); }
      } catch {
        e.erreurImage = 'Impossible de contacter le serveur.';
      } finally {
        e.envoiImage = false;
        if (container.isConnected) render('image-choisir');
      }
    }

    function apercu(form) {
      const d = lire(form);
      const canvas = form.querySelector('.effets__apercu-canvas');
      // Taille CSS fixe de l'aperçu (le rendu WebGL agrandit le canvas selon la densité de l'écran).
      const geom = () => ({ w: 240, h: 120, cellPx: 120 / Math.max(2, Math.max(d.size, d.imageMediaId ? d.imageSize : 0) + 1) });
      const image = d.imageMediaId ? { url: imageUrl(d.imageMediaId), video: d.imageVideo, mode: d.imageMode, angle: d.imageAngle, size: d.imageSize } : null;
      const from = FROM_TOKEN.includes(d.shape) || (image && image.mode !== 'target') ? { x: 12, y: 75 } : null;
      jouer(canvas, { ...d, image, from, to: from ? { x: 75, y: 40 } : { x: 50, y: 50 } }, geom);
    }

    async function call(method, adresse, corps, focusKey) {
      busy = true;
      if (opts.onStart) opts.onStart(opts.getEntity().id);
      try {
        const init = { method, headers: {} };
        if (corps !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(corps); }
        const res = await fetch(adresse, init);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { error: data.error || 'L\'effet n\'a pas pu être enregistré.' };
        const cle = typeof focusKey === 'function' ? focusKey(data) : focusKey;
        pendingFocus = cle ? { uid, entityId: data.id, key: cle } : null;
        opts.onUpdated(data);
        if (container.isConnected) render();
        pendingFocus = null;
        return { data };
      } catch {
        return { error: 'Impossible de contacter le serveur.' };
      } finally {
        busy = false;
      }
    }

    container.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      if (busy) return;
      const form = ev.target;
      const d = lire(form);
      etat().draft = d;
      if (!d.name.trim()) { etat().erreur = 'Donnez un nom à l\'effet.'; render('champ-nom'); return; }
      if (d.shape === 'none' && !d.imageMediaId) { etat().erreur = null; etat().erreurImage = 'Sans forme, l\'effet a besoin d\'une image.'; render('image-choisir'); return; }
      if (etat().envoiImage) return;
      const nouveau = form.dataset.form === 'new';
      const avant = etat().editing;
      etat().editing = null; etat().erreur = null;
      const { error } = nouveau
        ? await call('POST', base(), d, (rep) => { const x = (rep.effects || []).slice(-1)[0]; return x ? `${opts.launch ? 'lancer' : 'modifier'}-${x.id}` : 'ajouter'; })
        : await call('PUT', `${base()}/${encodeURIComponent(avant)}`, d, `modifier-${avant}`);
      if (error) { etat().editing = avant; etat().erreur = error; render('champ-nom'); return; }
      etat().draft = null; etat().erreurImage = null;
      annoncer(`Effet « ${d.name.trim()} » ${nouveau ? 'créé' : 'enregistré'}.`);
    });
    container.addEventListener('input', (ev) => {
      const form = ev.target.closest('.effets__formulaire');
      if (!form) return;
      etat().draft = lire(form);
      if (ev.target.dataset.field === 'theme') form.querySelector('[data-field="color"]').hidden = ev.target.value !== 'libre';
    });
    container.addEventListener('change', (ev) => {
      if (ev.target.classList.contains('effets__fichier')) {
        const fichier = ev.target.files && ev.target.files[0];
        if (fichier) envoyerImage(ev.target.closest('form'), fichier);
        return;
      }
      if (ev.target.dataset.field === 'theme') ev.target.closest('form').querySelector('[data-field="color"]').hidden = ev.target.value !== 'libre';
    });
    container.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !ev.target.closest('.effets__formulaire')) return;
      ev.preventDefault(); ev.stopPropagation();
      const avant = etat().editing;
      etat().editing = null; etat().draft = null; etat().erreur = null;
      render(avant === 'new' ? 'ajouter' : `modifier-${avant}`);
    });
    container.addEventListener('click', async (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn || btn.disabled || btn.getAttribute('aria-disabled') === 'true') return;
      const id = btn.dataset.effect;
      const e = etat();
      switch (btn.dataset.act) {
        case 'add': e.editing = 'new'; e.draft = null; e.erreur = null; e.erreurImage = null; render('champ-nom'); break;
        case 'edit': e.editing = id; e.draft = null; e.erreur = null; e.erreurImage = null; render('champ-nom'); break;
        case 'cancel': { const avant = e.editing; e.editing = null; e.draft = null; e.erreur = null; render(avant === 'new' ? 'ajouter' : `modifier-${avant}`); break; }
        case 'preview': apercu(btn.closest('form')); break;
        case 'image-choose': btn.closest('form').querySelector('.effets__fichier').click(); break;
        case 'image-remove': {
          const form = btn.closest('form');
          e.draft = { ...lire(form), imageMediaId: '', imageVideo: false };
          e.erreurImage = null;
          render('image-choisir');
          annoncer('Image retirée. Enregistrez pour confirmer.');
          break;
        }
        case 'launch': opts.launch(id); break;
        case 'delete': {
          if (busy) return;
          const effets = opts.getEntity().effects || [];
          const x = effets.find(y => y.id === id);
          if (!x) return;
          const confirmer = opts.confirmer || ((t) => Promise.resolve(root.confirm(t)));
          if (!(await confirmer(`Supprimer l'effet « ${x.name} » ? Les compétences qui l'utilisent n'auront plus d'effet.`))) return;
          const i = effets.indexOf(x);
          const voisin = effets[i + 1] || effets[i - 1];
          const { error } = await call('DELETE', `${base()}/${encodeURIComponent(id)}`, undefined, voisin ? `modifier-${voisin.id}` : 'ajouter');
          if (error) { if (opts.toast) opts.toast(error, 'error'); return; }
          annoncer(`Effet « ${x.name} » supprimé.`);
          break;
        }
      }
    });

    return { render: () => render() };
  }

  // ─── Viser sur la carte ───
  // Le prochain clic sur la carte choisit la cible (avant tout autre outil : glisser, murs, brouillard) ;
  // Échap annule ; Entrée vise le jeton sélectionné, sinon le centre de la partie visible.
  // opts : { scroll, content, nom, cibleClavier() → {x,y}|null, onTarget({x,y}), annoncer(texte) }
  let viseeEnCours = null;
  function viser(opts) {
    if (viseeEnCours) viseeEnCours.annuler(false);
    const { scroll, content } = opts;
    const bandeau = document.createElement('div');
    bandeau.className = 'visee-effet';
    bandeau.setAttribute('role', 'status');
    bandeau.innerHTML = `<span>Cliquez sur la carte pour lancer « ${esc(opts.nom)} ».</span> <span class="texte-aide">Entrée : sur le jeton sélectionné ou au centre. Échap : annuler.</span> <button type="button" class="bouton bouton--discret bouton--petit">Annuler</button>`;
    (scroll.closest('.scene__carte') || scroll.parentElement).appendChild(bandeau);
    scroll.classList.add('est-en-visee');
    const focusAvant = document.activeElement;
    scroll.focus({ preventScroll: true });

    const pourcent = (ev) => {
      const r = content.getBoundingClientRect();
      return { x: Math.min(100, Math.max(0, (ev.clientX - r.left) / r.width * 100)), y: Math.min(100, Math.max(0, (ev.clientY - r.top) / r.height * 100)) };
    };
    const surClic = (ev) => {
      if (ev.button !== 0) return;
      const r = content.getBoundingClientRect();
      const dedans = ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
      ev.preventDefault(); ev.stopPropagation();
      if (!dedans) return;
      const cible = pourcent(ev);
      fin(true);
      opts.onTarget(cible);
    };
    const surTouche = (ev) => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); fin(true); if (opts.annoncer) opts.annoncer('Effet annulé.'); }
      else if (ev.key === 'Enter' && !ev.target.closest('.visee-effet')) {
        ev.preventDefault(); ev.stopPropagation();
        let cible = opts.cibleClavier ? opts.cibleClavier() : null;
        if (!cible) {
          const r = content.getBoundingClientRect(), v = scroll.getBoundingClientRect();
          cible = pourcent({ clientX: (Math.max(r.left, v.left) + Math.min(r.right, v.right)) / 2, clientY: (Math.max(r.top, v.top) + Math.min(r.bottom, v.bottom)) / 2 });
        }
        fin(true);
        opts.onTarget(cible);
      }
    };
    function fin(rendreFocus) {
      scroll.removeEventListener('pointerdown', surClic, true);
      document.removeEventListener('keydown', surTouche, true);
      scroll.classList.remove('est-en-visee');
      bandeau.remove();
      viseeEnCours = null;
      if (rendreFocus && focusAvant && focusAvant.isConnected) focusAvant.focus({ preventScroll: true });
    }
    scroll.addEventListener('pointerdown', surClic, true);
    document.addEventListener('keydown', surTouche, true);
    bandeau.querySelector('button').addEventListener('click', () => { fin(true); if (opts.annoncer) opts.annoncer('Effet annulé.'); });
    viseeEnCours = { annuler: fin };
    if (opts.annoncer) opts.annoncer(`Visez sur la carte pour lancer « ${opts.nom} ». Entrée pour viser le jeton sélectionné ou le centre, Échap pour annuler.`);
  }

  // ─── Rendu WebGL (PixiJS) chargé à la demande, rendu 2D en secours ───
  let chargement = null;
  let pixiEchec = false;
  const canvasEn2d = new WeakSet();
  function script(src) {
    return new Promise((ok, ko) => {
      const el = document.createElement('script');
      el.src = src; el.async = true;
      el.onload = ok; el.onerror = () => ko(new Error(src));
      document.head.appendChild(el);
    });
  }
  function chargerPixi() {
    if (!chargement) {
      chargement = (root.PIXI ? Promise.resolve() : script('/vendor/pixi.min.js'))
        .then(() => (root.EffetsPixi ? null : script('/js/effets-pixi.js')))
        .then(() => { if (!root.EffetsPixi) throw new Error('EffetsPixi absent'); })
        .catch((err) => { pixiEchec = true; console.warn('Effets : PixiJS indisponible, rendu simplifié.', err); });
    }
    return chargement;
  }
  function jouer(canvas, fx, geom) {
    if (!canvas) return;
    if (pixiEchec || canvasEn2d.has(canvas) || !root.WebGLRenderingContext) { jouer2d(canvas, fx, geom); return; }
    if (!root.EffetsPixi) { chargerPixi().then(() => jouer(canvas, fx, geom)); return; }
    root.EffetsPixi.jouer(canvas, fx, geom).then((ok) => {
      if (!ok) { canvasEn2d.add(canvas); jouer2d(canvas, fx, geom); }
    });
  }
  // Chargé en avance, une fois la page calme, pour que le premier effet parte sans attendre.
  if (root.addEventListener) {
    root.addEventListener('load', () => {
      const plusTard = root.requestIdleCallback || ((f) => setTimeout(f, 1500));
      // Inutile de charger PixiJS si l'utilisateur a coupé les effets : il le sera au premier aperçu.
      plusTard(() => { if (!root.Preferences || root.Preferences.anime('effets')) chargerPixi(); });
    }, { once: true });
  }

  root.Effets.viser = viser;
  root.Effets.jouer = jouer;
  root.Effets.jouer2d = jouer2d;
  root.Effets.pastille = pastille;
  root.createEffectList = createEffectList;
})(typeof window !== 'undefined' ? window : globalThis);
