// ============================================
// public/js/visibilite.js — Lumière dynamique : murs, ligne de vue, exploration, collisions
// ============================================
// Module partagé, sans dépendance : le navigateur l'utilise pour dessiner ce que voient les jetons,
// le serveur pour décider quels PNJ envoyer aux joueurs, noter les cases explorées et arrêter un
// jeton contre un mur. Les deux doivent donc calculer exactement la même chose.
//
// Coordonnées : les positions (jetons, extrémités de murs) sont en % de l'image de la carte
// (0-100 en largeur, 0-100 en hauteur). Pour calculer des angles justes, on passe dans un espace
// où la hauteur vaut 1 et la largeur vaut le ratio de l'image (aspect = largeur / hauteur).
//
// Types de segment :
//   wall   : bloque la vue et le passage ;
//   door   : comme un mur quand elle est fermée, comme rien quand elle est ouverte ;
//   window : laisse voir, mais bloque le passage.
//
// Jour et nuit (options.nuit) : de jour, un jeton voit jusqu'aux murs. De nuit, il ne voit que dans
// sa distance de vision (observateur.vision, sinon options.visionDefaut, en cases de la grille
// tactique de options.colonnes colonnes), arrêtée par les murs ; une zone éclairée par une lumière
// (options.lumieres : { x, y en %, rayon en cases, ombres }) est vue au-delà, si le jeton a une ligne
// de vue dessus. Une lumière sans ombres (ombres === false) traverse les murs.
(function (racine, fabrique) {
  if (typeof module === 'object' && module.exports) module.exports = fabrique();
  else racine.Visibilite = fabrique();
})(typeof self !== 'undefined' ? self : this, function () {
  const EPS = 1e-9;
  const TYPES = ['wall', 'door', 'window'];
  // Grille d'exploration : la même que celle du brouillard manuel (30 colonnes de cases carrées).
  const COLONNES = 30;

  function bloqueVue(w) { return w.type === 'wall' || (w.type === 'door' && !w.open); }
  function bloquePassage(w) { return w.type === 'wall' || w.type === 'window' || (w.type === 'door' && !w.open); }

  function ratio(aspect) { const a = Number(aspect); return Number.isFinite(a) && a > 0.05 && a < 20 ? a : 1; }
  function versEspace(x, y, a) { return { x: (x / 100) * a, y: y / 100 }; }
  function versPourcent(px, py, a) { return { x: (px / a) * 100, y: py * 100 }; }

  function segments(walls, a, filtre) {
    const out = [];
    for (const w of walls || []) {
      if (!filtre(w)) continue;
      const p = versEspace(w.x1, w.y1, a), q = versEspace(w.x2, w.y2, a);
      if (Math.abs(p.x - q.x) < EPS && Math.abs(p.y - q.y) < EPS) continue;
      out.push({ ax: p.x, ay: p.y, bx: q.x, by: q.y });
    }
    return out;
  }

  function bords(a) {
    return [
      { ax: 0, ay: 0, bx: a, by: 0 }, { ax: a, ay: 0, bx: a, by: 1 },
      { ax: a, ay: 1, bx: 0, by: 1 }, { ax: 0, ay: 1, bx: 0, by: 0 }
    ];
  }

  // Distance t le long du rayon o + t·d jusqu'au segment s, ou null s'il ne le touche pas.
  function rayon(ox, oy, dx, dy, s) {
    const sx = s.bx - s.ax, sy = s.by - s.ay;
    const den = dx * sy - dy * sx;
    if (Math.abs(den) < EPS) return null;
    const t = ((s.ax - ox) * sy - (s.ay - oy) * sx) / den;
    const u = ((s.ax - ox) * dy - (s.ay - oy) * dx) / den;
    if (t < 0 || u < -1e-7 || u > 1 + 1e-7) return null;
    return t;
  }

  // Fraction t (0-1) du trajet p→q où il coupe le segment s, ou null. Un trajet qui ne fait que
  // partir d'un mur (t ≈ 0) ne compte pas : un jeton posé contre un mur peut s'en éloigner.
  function coupe(px, py, qx, qy, s) {
    const dx = qx - px, dy = qy - py;
    const sx = s.bx - s.ax, sy = s.by - s.ay;
    const den = dx * sy - dy * sx;
    if (Math.abs(den) < EPS) return null;
    const t = ((s.ax - px) * sy - (s.ay - py) * sx) / den;
    const u = ((s.ax - px) * dy - (s.ay - py) * dx) / den;
    if (t <= 1e-6 || t >= 1 - 1e-9 || u < -1e-7 || u > 1 + 1e-7) return null;
    return t;
  }

  // Polygone de ce que voit un observateur placé en (x, y) %, en % de l'image, trié par angle.
  // portee (facultative, dans l'espace de calcul où la hauteur vaut 1) : seul le carré de ce rayon
  // autour de l'observateur compte, ce qui suffit pour une vision ou une lumière limitée (le
  // polygone est ensuite coupé par le cercle) et évite de parcourir tous les murs de la carte.
  function polygone(x, y, walls, aspect, portee) {
    const a = ratio(aspect);
    const o = versEspace(x, y, a);
    let segs;
    if (Number.isFinite(portee) && portee > 0) {
      const x0 = Math.max(0, o.x - portee), x1 = Math.min(a, o.x + portee);
      const y0 = Math.max(0, o.y - portee), y1 = Math.min(1, o.y + portee);
      segs = segments(walls, a, bloqueVue).filter(sg =>
        Math.max(sg.ax, sg.bx) >= x0 && Math.min(sg.ax, sg.bx) <= x1 && Math.max(sg.ay, sg.by) >= y0 && Math.min(sg.ay, sg.by) <= y1);
      segs.push({ ax: x0, ay: y0, bx: x1, by: y0 }, { ax: x1, ay: y0, bx: x1, by: y1 },
        { ax: x1, ay: y1, bx: x0, by: y1 }, { ax: x0, ay: y1, bx: x0, by: y0 });
    } else {
      segs = segments(walls, a, bloqueVue).concat(bords(a));
    }
    const angles = [];
    for (const s of segs) {
      for (const [px, py] of [[s.ax, s.ay], [s.bx, s.by]]) {
        const ang = Math.atan2(py - o.y, px - o.x);
        angles.push(ang - 1e-5, ang, ang + 1e-5);
      }
    }
    const points = [];
    for (const ang of angles) {
      const dx = Math.cos(ang), dy = Math.sin(ang);
      let tmin = Infinity;
      for (const s of segs) {
        const t = rayon(o.x, o.y, dx, dy, s);
        if (t !== null && t < tmin) tmin = t;
      }
      if (tmin === Infinity) continue;
      points.push({ ang, ...versPourcent(o.x + dx * tmin, o.y + dy * tmin, a) });
    }
    points.sort((p, q) => p.ang - q.ang);
    return points.map(p => ({ x: p.x, y: p.y }));
  }

  // L'observateur voit-il le point cible ? (aucun segment qui bloque la vue entre les deux)
  function voitAvec(o, c, segs) {
    for (const s of segs) if (coupe(o.x, o.y, c.x, c.y, s) !== null) return false;
    return true;
  }

  function voit(from, to, walls, aspect) {
    const a = ratio(aspect);
    return voitAvec(versEspace(from.x, from.y, a), versEspace(to.x, to.y, a), segments(walls, a, bloqueVue));
  }

  // Taille d'une case de la grille tactique dans l'espace de calcul (la largeur vaut a).
  function tailleCase(a, colonnes) {
    const n = Number(colonnes);
    return a / (Number.isFinite(n) && n >= 1 ? n : 20);
  }
  function cases(v, defaut) {
    const n = Number(v);
    if (v !== null && v !== undefined && v !== '' && Number.isFinite(n) && n >= 0) return n;
    return defaut;
  }

  // Prépare ce qu'il faut pour savoir si le groupe voit un point : segments, observateurs avec leur
  // portée (Infinity de jour) et lumières (de nuit seulement).
  function contexteVision(observateurs, walls, aspect, options) {
    const o = options || {};
    const a = ratio(aspect);
    const nuit = !!o.nuit;
    const tc = tailleCase(a, o.colonnes);
    const visionDefaut = cases(o.visionDefaut, 6);
    return {
      a, nuit, tc,
      segs: segments(walls, a, bloqueVue),
      obs: (observateurs || []).map(ob => ({
        ...versEspace(ob.x, ob.y, a),
        r: nuit ? cases(ob.vision, visionDefaut) * tc : Infinity
      })),
      lum: nuit ? (o.lumieres || []).map(l => ({ ...versEspace(l.x, l.y, a), r: cases(l.rayon, 0) * tc, ombres: l.ombres !== false })).filter(l => l.r > 0) : []
    };
  }

  // Point c (dans l'espace de calcul) vu par le groupe : dans la portée d'un observateur qui a une
  // ligne de vue, ou (de nuit) éclairé par une lumière et vu par un observateur.
  function pointVuDans(ctx, c) {
    const distance = (p) => Math.hypot(c.x - p.x, c.y - p.y);
    for (const ob of ctx.obs) if (distance(ob) <= ob.r + EPS && voitAvec(ob, c, ctx.segs)) return true;
    if (!ctx.lum.length) return false;
    const eclaire = ctx.lum.some(l => distance(l) <= l.r + EPS && (!l.ombres || voitAvec(l, c, ctx.segs)));
    return eclaire && ctx.obs.some(ob => voitAvec(ob, c, ctx.segs));
  }

  // Un point (en %) est-il vu par au moins un des observateurs ? options : voir l'en-tête (nuit).
  function vuParUnDes(observateurs, cible, walls, aspect, options) {
    const ctx = contexteVision(observateurs, walls, aspect, options);
    return pointVuDans(ctx, versEspace(cible.x, cible.y, ctx.a));
  }

  // Déplacement from → to (en %) : s'il traverse un mur, une fenêtre ou une porte fermée, le jeton
  // s'arrête juste avant le premier obstacle. Renvoie { x, y, bloque }.
  function limiterDeplacement(from, to, walls, aspect) {
    const a = ratio(aspect);
    const p = versEspace(from.x, from.y, a), q = versEspace(to.x, to.y, a);
    let tmin = null;
    for (const s of segments(walls, a, bloquePassage)) {
      const t = coupe(p.x, p.y, q.x, q.y, s);
      if (t !== null && (tmin === null || t < tmin)) tmin = t;
    }
    if (tmin === null) return { x: to.x, y: to.y, bloque: false };
    const longueur = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    const t = Math.max(0, tmin - 0.006 / longueur); // un peu avant le mur
    const r = versPourcent(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t, a);
    return { x: r.x, y: r.y, bloque: true };
  }

  function lignes(aspect) { return Math.max(1, Math.round(COLONNES / ratio(aspect))); }

  // Centre d'une case d'exploration "col,row", en %.
  function centreCase(col, row, aspect) {
    const a = ratio(aspect);
    const taille = a / COLONNES;
    return versPourcent((col + 0.5) * taille, Math.min(1, (row + 0.5) * taille), a);
  }

  // Cases dont le centre est vu par au moins un observateur, en plus de celles déjà connues.
  // Renvoie la liste des NOUVELLES cases ("col,row").
  function nouvellesCasesVues(observateurs, walls, aspect, dejaVues, options) {
    const ctx = contexteVision(observateurs, walls, aspect, options);
    const a = ctx.a;
    const connues = dejaVues instanceof Set ? dejaVues : new Set(dejaVues || []);
    const nouvelles = [];
    if (!ctx.obs.length) return nouvelles;
    const taille = a / COLONNES;
    const nbLignes = lignes(a);
    for (let r = 0; r < nbLignes; r++) {
      for (let c = 0; c < COLONNES; c++) {
        const cle = `${c},${r}`;
        if (connues.has(cle)) continue;
        const centre = { x: (c + 0.5) * taille, y: Math.min(1, (r + 0.5) * taille) };
        if (pointVuDans(ctx, centre)) nouvelles.push(cle);
      }
    }
    return nouvelles;
  }

  // Navigateur seulement : dessine sur un canvas de w × h px (la taille de la carte à l'écran) ce que
  // les observateurs ne voient pas. Le noir est opaque, les cases explorées sont grisées (on y voit
  // la carte, assombrie), et le champ de vision des observateurs est entièrement découvert.
  //   options : { walls, explored, explorer, observateurs, aspect, couleur, opacite, opaciteExploree,
  //               nuit, colonnes, visionDefaut, lumieres }
  // opacite < 1 donne l'aperçu du MJ, qui voit la carte à travers. De nuit, la vision de chaque jeton
  // et chaque lumière s'éteignent en fondu sur leur dernière case.
  function dessiner(ctx, w, h, o) {
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(0, 0, w, h);
    ctx.globalAlpha = o.opacite == null ? 1 : o.opacite;
    ctx.fillStyle = o.couleur || '#161615';
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'destination-out';
    if (o.explorer !== false && o.explored && o.explored.length) {
      const cote = w / COLONNES;
      ctx.globalAlpha = o.opaciteExploree == null ? 0.5 : o.opaciteExploree;
      ctx.beginPath();
      for (const cle of o.explored) {
        const [c, r] = String(cle).split(',').map(Number);
        if (Number.isFinite(c) && Number.isFinite(r)) ctx.rect(c * cote, r * cote, cote + 0.5, cote + 0.5);
      }
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    const trace = (poly) => {
      ctx.beginPath();
      poly.forEach((p, i) => { const px = (p.x / 100) * w, py = (p.y / 100) * h; if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
      ctx.closePath();
    };
    if (!o.nuit) {
      for (const obs of o.observateurs || []) {
        const poly = polygone(obs.x, obs.y, o.walls, o.aspect);
        if (poly.length < 3) continue;
        trace(poly);
        ctx.fill();
      }
      ctx.restore();
      return;
    }
    // Nuit : vision limitée de chaque jeton, et zones éclairées que ce jeton voit.
    const a = ratio(o.aspect);
    const tc = tailleCase(a, o.colonnes);
    const pxParUnite = h; // l'espace de calcul a une hauteur de 1
    const casePx = tc * pxParUnite;
    const visionDefaut = cases(o.visionDefaut, 6);
    const disque = (x, y, rayonPx) => {
      const cx = (x / 100) * w, cy = (y / 100) * h;
      const fondu = Math.min(casePx, rayonPx * 0.5);
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, rayonPx);
      g.addColorStop(0, 'rgba(0,0,0,1)');
      g.addColorStop(Math.max(0, (rayonPx - fondu) / rayonPx), 'rgba(0,0,0,1)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(cx, cy, rayonPx, 0, Math.PI * 2);
      ctx.fill();
    };
    const lumieres = (o.lumieres || []).map(l => {
      const r = cases(l.rayon, 0) * tc;
      if (!(r > 0)) return null;
      return { l, r, poly: l.ombres === false ? null : polygone(l.x, l.y, o.walls, o.aspect, r) };
    }).filter(Boolean);
    for (const obs of o.observateurs || []) {
      const r = cases(obs.vision, visionDefaut) * tc;
      const poly = polygone(obs.x, obs.y, o.walls, o.aspect, lumieres.length ? undefined : r);
      if (poly.length < 3) continue;
      ctx.save();
      trace(poly);
      ctx.clip();
      if (r > 0) disque(obs.x, obs.y, r * pxParUnite);
      for (const L of lumieres) {
        ctx.save();
        if (L.poly) {
          if (L.poly.length < 3) { ctx.restore(); continue; }
          trace(L.poly);
          ctx.clip();
        }
        disque(L.l.x, L.l.y, L.r * pxParUnite);
        ctx.restore();
      }
      ctx.restore();
    }
    ctx.restore();
  }

  // Le point (en %) est-il dans une case explorée ?
  function dansCaseExploree(x, y, explored, aspect) {
    const a = ratio(aspect);
    const col = Math.floor((x / 100) * COLONNES);
    const row = Math.floor(((y / 100) * COLONNES) / a);
    return new Set(explored || []).has(`${col},${row}`);
  }

  return {
    dessiner, dansCaseExploree,
    TYPES, COLONNES, bloqueVue, bloquePassage, ratio,
    polygone, voit, vuParUnDes, limiterDeplacement, contexteVision,
    lignes, centreCase, nouvellesCasesVues
  };
});
