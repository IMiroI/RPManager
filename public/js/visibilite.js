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
  function polygone(x, y, walls, aspect) {
    const a = ratio(aspect);
    const o = versEspace(x, y, a);
    const segs = segments(walls, a, bloqueVue).concat(bords(a));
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

  // Un point est-il vu par au moins un des observateurs ?
  function vuParUnDes(observateurs, cible, walls, aspect) {
    const a = ratio(aspect);
    const segs = segments(walls, a, bloqueVue);
    const c = versEspace(cible.x, cible.y, a);
    return (observateurs || []).some(o => voitAvec(versEspace(o.x, o.y, a), c, segs));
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
  function nouvellesCasesVues(observateurs, walls, aspect, dejaVues) {
    const a = ratio(aspect);
    const segs = segments(walls, a, bloqueVue);
    const obs = (observateurs || []).map(o => versEspace(o.x, o.y, a));
    const connues = dejaVues instanceof Set ? dejaVues : new Set(dejaVues || []);
    const nouvelles = [];
    if (!obs.length) return nouvelles;
    const taille = a / COLONNES;
    const nbLignes = lignes(a);
    for (let r = 0; r < nbLignes; r++) {
      for (let c = 0; c < COLONNES; c++) {
        const cle = `${c},${r}`;
        if (connues.has(cle)) continue;
        const centre = { x: (c + 0.5) * taille, y: Math.min(1, (r + 0.5) * taille) };
        if (obs.some(o => voitAvec(o, centre, segs))) nouvelles.push(cle);
      }
    }
    return nouvelles;
  }

  // Navigateur seulement : dessine sur un canvas de w × h px (la taille de la carte à l'écran) ce que
  // les observateurs ne voient pas. Le noir est opaque, les cases explorées sont grisées (on y voit
  // la carte, assombrie), et le champ de vision des observateurs est entièrement découvert.
  //   options : { walls, explored, explorer, observateurs, aspect, couleur, opacite, opaciteExploree }
  // opacite < 1 donne l'aperçu du MJ, qui voit la carte à travers.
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
    for (const obs of o.observateurs || []) {
      const poly = polygone(obs.x, obs.y, o.walls, o.aspect);
      if (poly.length < 3) continue;
      ctx.beginPath();
      poly.forEach((p, i) => { const px = (p.x / 100) * w, py = (p.y / 100) * h; if (i) ctx.lineTo(px, py); else ctx.moveTo(px, py); });
      ctx.closePath();
      ctx.fill();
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
    polygone, voit, vuParUnDes, limiterDeplacement,
    lignes, centreCase, nouvellesCasesVues
  };
});
