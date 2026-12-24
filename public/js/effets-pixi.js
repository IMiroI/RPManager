// ============================================
// effets-pixi.js — Rendu WebGL (PixiJS) des effets sur la carte : particules texturées, lueur diffuse
// (bloom), traînées, ondes de choc, images et animations WebM transparentes.
// Chargé à la demande par effets.js (Effets.jouer), qui garde son rendu 2D en secours quand WebGL
// ou PixiJS n'est pas disponible. PixiJS est servi par le serveur depuis node_modules (/vendor/pixi.min.js).
//
// Coordonnées : un « monde » de 1000 unités de large (la largeur de la carte). Le zoom de chacun ne
// change que l'échelle du monde : un effet suit la carte si on zoome pendant qu'il joue.
// ============================================
(function (root) {
  const P = root.PIXI;
  const E = root.Effets;
  if (!P || !E) return;

  const LARGEUR = 1000;
  const scenes = new Map(); // canvas → scène PixiJS (une par plateau, et une par aperçu de formulaire)
  const hasard = (a, b) => a + Math.random() * (b - a);
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  const easeQuad = (t) => 1 - (1 - t) * (1 - t);
  const clamp01 = (t) => Math.min(1, Math.max(0, t));
  const lerp = (a, b, t) => a + (b - a) * t;
  const lerpPt = (a, b, t) => ({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
  const decale = (p, angle, d) => ({ x: p.x + Math.cos(angle) * d, y: p.y + Math.sin(angle) * d });
  const num = (hex) => parseInt(String(hex).slice(1), 16);
  function melange(c1, c2, t) {
    const r = lerp((c1 >> 16) & 255, (c2 >> 16) & 255, t), g = lerp((c1 >> 8) & 255, (c2 >> 8) & 255, t), b = lerp(c1 & 255, c2 & 255, t);
    return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
  }
  // Réglage « Effets sur la carte » de l'utilisateur (js/preferences.js), sinon celui du système.
  const moinsDeMouvement = () => (root.Preferences
    ? !root.Preferences.anime('effets')
    : !!(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches));

  // ─── Gabarits de textures, dessinés une fois en 2D (blanc, teintés ensuite) ───
  let gabarits = null;
  function toile(w, h, dessin) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    dessin(c.getContext('2d'), w, h);
    return c;
  }
  function radial(ctx, x, y, r, arrets) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    for (const [o, a] of arrets) g.addColorStop(o, `rgba(255,255,255,${a})`);
    return g;
  }
  function creerGabarits() {
    const glow = toile(128, 128, (c) => { c.fillStyle = radial(c, 64, 64, 64, [[0, 1], [0.2, 0.75], [0.45, 0.28], [0.7, 0.08], [1, 0]]); c.fillRect(0, 0, 128, 128); });
    const dot = toile(32, 32, (c) => { c.fillStyle = radial(c, 16, 16, 16, [[0, 1], [0.35, 0.8], [1, 0]]); c.fillRect(0, 0, 32, 32); });
    const spark = toile(64, 16, (c) => {
      c.translate(32, 8); c.scale(4, 1);
      c.fillStyle = radial(c, 0, 0, 8, [[0, 1], [0.4, 0.7], [1, 0]]);
      c.beginPath(); c.arc(0, 0, 8, 0, Math.PI * 2); c.fill();
    });
    const smoke = toile(128, 128, (c) => {
      for (let i = 0; i < 46; i++) {
        const a = Math.random() * Math.PI * 2, d = Math.random() * 34, r = 14 + Math.random() * 26;
        const x = 64 + Math.cos(a) * d, y = 64 + Math.sin(a) * d;
        c.fillStyle = radial(c, x, y, r, [[0, 0.11], [1, 0]]);
        c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
      }
      c.globalCompositeOperation = 'destination-in';
      c.fillStyle = radial(c, 64, 64, 64, [[0, 1], [0.6, 0.8], [1, 0]]);
      c.fillRect(0, 0, 128, 128);
    });
    const ring = toile(256, 256, (c) => {
      c.shadowColor = '#fff'; c.shadowBlur = 14;
      c.strokeStyle = 'rgba(255,255,255,0.85)'; c.lineWidth = 12;
      c.beginPath(); c.arc(128, 128, 106, 0, Math.PI * 2); c.stroke();
      c.shadowBlur = 0; c.strokeStyle = '#fff'; c.lineWidth = 3;
      c.beginPath(); c.arc(128, 128, 106, 0, Math.PI * 2); c.stroke();
    });
    const star = toile(64, 64, (c) => {
      c.fillStyle = radial(c, 32, 32, 22, [[0, 0.7], [1, 0]]); c.fillRect(0, 0, 64, 64);
      c.fillStyle = '#fff'; c.shadowColor = '#fff'; c.shadowBlur = 6;
      const r = 30, i = 4;
      c.beginPath();
      c.moveTo(32, 32 - r); c.lineTo(32 + i, 32 - i); c.lineTo(32 + r, 32); c.lineTo(32 + i, 32 + i);
      c.lineTo(32, 32 + r); c.lineTo(32 - i, 32 + i); c.lineTo(32 - r, 32); c.lineTo(32 - i, 32 - i);
      c.closePath(); c.fill();
    });
    // Croissant de lame : bombé vers la droite (+x), pointes en haut et en bas. Centre du cercle extérieur
    // en (110, 128), rayon 110 : c'est le point d'ancrage (ancre x = 110 / 256).
    const forme = toile(256, 256, (c) => {
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(110, 128, 110, 0, Math.PI * 2); c.fill();
      c.globalCompositeOperation = 'destination-out';
      c.beginPath(); c.arc(78, 128, 104, 0, Math.PI * 2); c.fill();
    });
    const crescent = toile(256, 256, (c) => {
      c.shadowColor = '#fff'; c.shadowBlur = 8;
      c.drawImage(forme, 0, 0);
      c.shadowBlur = 0;
      c.globalCompositeOperation = 'source-atop';
      const g = c.createLinearGradient(0, 0, 256, 0);
      g.addColorStop(0.55, 'rgba(255,255,255,0.55)'); g.addColorStop(0.86, '#fff');
      c.fillStyle = g; c.fillRect(0, 0, 256, 256);
    });
    const beam = toile(128, 64, (c) => {
      const g = c.createLinearGradient(0, 0, 0, 64);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.32, 'rgba(255,255,255,0.3)');
      g.addColorStop(0.5, 'rgba(255,255,255,1)'); g.addColorStop(0.68, 'rgba(255,255,255,0.3)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, 128, 64);
    });
    // Énergie qui défile dans un rayon : traînées raccordées sur les bords gauche et droit (texture répétée).
    const noise = toile(256, 64, (c) => {
      for (let i = 0; i < 70; i++) {
        const x = Math.random() * 256, y = 32 + (Math.random() - 0.5) * 30, l = 20 + Math.random() * 60, h = 1 + Math.random() * 4;
        c.fillStyle = `rgba(255,255,255,${0.15 + Math.random() * 0.5})`;
        for (const dx of [-256, 0, 256]) { c.beginPath(); c.ellipse(x + dx, y, l / 2, h / 2, 0, 0, Math.PI * 2); c.fill(); }
      }
      c.globalCompositeOperation = 'destination-in';
      const g = c.createLinearGradient(0, 0, 0, 64);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, '#fff'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, 256, 64);
    });
    const rays = toile(256, 256, (c) => {
      for (let i = 0; i < 18; i++) {
        const a = i * Math.PI * 2 / 18 + (Math.random() - 0.5) * 0.15, l = 70 + Math.random() * 56, w = 0.04 + Math.random() * 0.05;
        c.fillStyle = radial(c, 128, 128, l, [[0, 0.9], [0.5, 0.35], [1, 0]]);
        c.beginPath(); c.moveTo(128, 128);
        c.lineTo(128 + Math.cos(a - w) * l, 128 + Math.sin(a - w) * l);
        c.lineTo(128 + Math.cos(a + w) * l, 128 + Math.sin(a + w) * l);
        c.closePath(); c.fill();
      }
    });
    return { glow, dot, spark, smoke, ring, star, crescent, beam, noise, rays };
  }

  // ─── Scène PixiJS d'un canvas ───
  function balayer() {
    for (const [canvas, s] of scenes) {
      if (canvas.isConnected) continue;
      scenes.delete(canvas);
      s.pret.then((ok) => {
        if (!ok) return;
        for (const e of s.effets) e.detruire();
        try { s.app.destroy({ removeView: false }, { children: true, texture: true, textureSource: true }); } catch { /* déjà détruite */ }
      });
    }
  }

  function scene(canvas, geom) {
    let s = scenes.get(canvas);
    if (s) { s.geom = geom; return s; }
    balayer();
    if (!gabarits) gabarits = creerGabarits();
    const g = geom();
    s = { canvas, geom, app: new P.Application(), effets: [], images: new Map(), w: Math.max(1, Math.round(g.w)), h: Math.max(1, Math.round(g.h)) };
    scenes.set(canvas, s);
    s.pret = s.app.init({
      canvas, width: s.w, height: s.h, backgroundAlpha: 0, antialias: true, autoDensity: true,
      resolution: Math.min(2, root.devicePixelRatio || 1), preference: 'webgl', autoStart: false, sharedTicker: false
    }).then(() => {
      s.tex = Object.fromEntries(Object.entries(gabarits).map(([k, c]) => [k, P.Texture.from(c)]));
      s.monde = new P.Container();
      s.fond = new P.Container();
      s.imagesCouche = new P.Container();
      s.lueur = new P.Container();
      s.coeur = new P.Container();
      // Lueur diffuse (bloom) calculée en demi-résolution : le flou ne perd rien, le GPU travaille quatre fois moins.
      s.lueur.filters = [new P.BlurFilter({ strength: 7, quality: 2, resolution: 0.5 })];
      s.monde.addChild(s.fond, s.imagesCouche, s.lueur, s.coeur);
      s.app.stage.addChild(s.monde);
      s.app.ticker.add(() => image(s));
      // Chauffe : une image presque transparente compile tout de suite les shaders (flou, mélange additif,
      // texture répétée), pour que le premier effet de la séance ne saccade pas.
      const chauffe = [new P.Sprite(s.tex.glow), new P.Sprite(s.tex.glow), new P.TilingSprite({ texture: s.tex.noise, width: 8, height: 8 })];
      chauffe.forEach((sp, i) => { sp.alpha = 0.01; sp.blendMode = 'add'; (i === 0 ? s.lueur : s.coeur).addChild(sp); });
      s.app.render();
      chauffe.forEach((sp) => sp.destroy());
      s.app.render();
      return true;
    }).catch((err) => {
      console.warn('Effets : rendu WebGL indisponible, rendu simplifié.', err);
      scenes.delete(canvas);
      return false;
    });
    return s;
  }

  function image(s) {
    // Temps réel mesuré ici (l'horloge de PixiJS plafonne chaque image à 100 ms) : un effet garde sa durée
    // même à peu d'images par seconde ; après une vraie pause (onglet masqué), on repart d'une image.
    const maintenant = performance.now();
    let dt = maintenant - (s.dernier ?? maintenant);
    s.dernier = maintenant;
    if (dt > 1000) dt = 16.7;
    const g = s.geom();
    const w = Math.max(1, Math.round(g.w)), h = Math.max(1, Math.round(g.h));
    if (w !== s.w || h !== s.h) { s.w = w; s.h = h; s.app.renderer.resize(w, h); }
    s.monde.scale.set(w / LARGEUR);
    s.effets = s.effets.filter((e) => { const vivant = e.maj(dt); if (!vivant) e.detruire(); return vivant; });
    if (!s.effets.length) { s.app.ticker.stop(); s.app.render(); }
  }

  // ─── Un effet : des « acteurs » appelés à chaque image jusqu'à ce qu'ils rendent false ───
  function nouvelEffet() {
    return {
      t: 0, acteurs: [], objets: [], nettoyages: [],
      maj(dt) {
        this.t += dt;
        const liste = this.acteurs;
        this.acteurs = [];
        const restants = liste.filter((a) => a(this.t, dt) !== false);
        this.acteurs = restants.concat(this.acteurs); // ceux ajoutés pendant cette image
        return this.acteurs.length > 0;
      },
      detruire() {
        for (const o of this.objets) if (!o.destroyed) o.destroy();
        for (const f of this.nettoyages) { try { f(); } catch { /* rien */ } }
        this.objets = []; this.nettoyages = [];
      }
    };
  }
  // Anime f(p, ms) de p = 0 à 1 sur « duree », à partir de « debut » ms (comptées depuis maintenant).
  function anime(e, debut, duree, f, fini) {
    const t0 = e.t + debut;
    e.acteurs.push((t) => {
      if (t < t0) return true;
      const p = Math.min(1, (t - t0) / duree);
      f(p, t - t0);
      if (p >= 1) { if (fini) fini(); return false; }
      return true;
    });
  }
  function plus_tard(e, debut, f) {
    const t0 = e.t + debut;
    e.acteurs.push((t) => { if (t < t0) return true; f(); return false; });
  }
  // Mélange : la lueur (floue) est additive, elle brille sur une carte sombre ; le cœur net est en mélange
  // normal, il reste visible sur une carte claire ou de la même couleur que l'effet.
  function sprite(e, couche, tex, o = {}) {
    const sp = new P.Sprite(tex);
    sp.anchor.set(o.ax ?? 0.5, o.ay ?? 0.5);
    sp.blendMode = o.blend || (couche === e.scene?.lueur || couche.parent === e.scene?.lueur ? 'add' : 'normal');
    sp.tint = o.tint ?? 0xffffff;
    sp.alpha = o.alpha ?? 1;
    sp.position.set(o.x || 0, o.y || 0);
    sp.rotation = o.rot || 0;
    if (o.taille) sp.scale.set(o.taille / tex.width);
    sp.visible = o.visible ?? true;
    couche.addChild(sp);
    e.objets.push(sp);
    return sp;
  }

  // Particules : n tirages de o(i) → { couche, tex, x, y, vx, vy (unités/ms), duree, debut, taille0, taille1,
  // alpha0, tint0, tint1, drag (par 1/60 s), gravite (unités/ms²), spin, etire, blend }
  function emettre(e, n, o) {
    for (let i = 0; i < n; i++) {
      const p = o(i);
      const sp = sprite(e, p.couche, p.tex, { x: p.x, y: p.y, tint: p.tint0, blend: p.blend, rot: p.rot || Math.random() * Math.PI * 2, visible: false });
      const t0 = e.t + (p.debut || 0);
      let vx = p.vx || 0, vy = p.vy || 0;
      e.acteurs.push((t, dt) => {
        const age = t - t0;
        if (age < 0) return true;
        if (age >= p.duree) { sp.visible = false; return false; }
        sp.visible = true;
        const k = age / p.duree;
        const f = Math.pow(p.drag ?? 1, dt / 16.7);
        vx *= f; vy *= f; vy += (p.gravite || 0) * dt;
        sp.x += vx * dt; sp.y += vy * dt;
        const taille = lerp(p.taille0, p.taille1 ?? p.taille0, k);
        const base = taille / p.tex.width;
        if (p.etire) {
          sp.rotation = Math.atan2(vy, vx);
          sp.scale.set(base * (1 + Math.hypot(vx, vy) * p.etire), base);
        } else {
          sp.scale.set(base);
          sp.rotation += (p.spin || 0) * dt;
        }
        sp.alpha = (p.alpha0 ?? 1) * (k < 0.1 && p.fondu ? k / 0.1 : 1) * Math.pow(1 - k, p.courbe ?? 1.4);
        if (p.tint1 !== undefined) sp.tint = melange(p.tint0, p.tint1, k);
        return true;
      });
    }
  }

  // Deux conteneurs superposés (lueur floue + cœur net), qu'on déplace et tourne ensemble.
  function groupe(e, s) {
    const g = { lueur: new P.Container(), coeur: new P.Container() };
    s.lueur.addChild(g.lueur); s.coeur.addChild(g.coeur);
    e.objets.push(g.lueur, g.coeur);
    g.placer = (x, y, rot, sx, sy, alpha) => {
      for (const c of [g.lueur, g.coeur]) { c.position.set(x, y); c.rotation = rot; c.scale.set(sx, sy ?? sx); c.alpha = alpha ?? 1; }
    };
    return g;
  }

  // ─── Formes ───
  function flash(e, s, c, R, pal, k = 1) {
    const l = sprite(e, s.lueur, s.tex.glow, { x: c.x, y: c.y, tint: pal[1] });
    const n = sprite(e, s.coeur, s.tex.glow, { x: c.x, y: c.y, tint: pal[0] });
    anime(e, 0, 420, (p) => { l.scale.set(lerp(0.6, 4.6, ease(Math.min(1, p * 2))) * R * k / 128); l.alpha = 1 - p; });
    anime(e, 0, 260, (p) => { n.scale.set(lerp(0.8, 3, ease(p)) * R * k / 128); n.alpha = 1 - p; });
  }

  function onde(e, s, c, R, pal, debut, duree, teinte, k = 1) {
    const a = sprite(e, s.coeur, s.tex.ring, { x: c.x, y: c.y, tint: teinte, visible: false });
    const b = sprite(e, s.lueur, s.tex.ring, { x: c.x, y: c.y, tint: pal[2], visible: false });
    anime(e, debut, duree, (p) => {
      const q = ease(p);
      for (const sp of [a, b]) { sp.visible = true; sp.scale.set(lerp(0.15, 1.9, q) * R * k / 106); }
      a.alpha = 0.95 * (1 - p); b.alpha = 0.7 * (1 - p);
    });
  }

  function explosion(e, s, c, R, pal, theme) {
    flash(e, s, c, R, pal);
    onde(e, s, c, R, pal, 0, 520, pal[1]);
    emettre(e, 90, () => {
      const a = Math.random() * Math.PI * 2, v = hasard(0.35, 1.5) * R / 220;
      return { couche: s.coeur, tex: s.tex.spark, x: c.x, y: c.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, duree: hasard(350, 820), drag: 0.92, gravite: R * 1.2e-6, etire: 7, taille0: R * 0.4, taille1: R * 0.12, tint0: pal[0], tint1: pal[2] };
    });
    emettre(e, 28, () => {
      const a = Math.random() * Math.PI * 2, v = hasard(0.08, 0.4) * R / 220;
      return { couche: s.coeur, tex: s.tex.dot, x: c.x + hasard(-0.2, 0.2) * R, y: c.y + hasard(-0.2, 0.2) * R, vx: Math.cos(a) * v, vy: Math.sin(a) * v, duree: hasard(800, 1500), drag: 0.965, gravite: -R * 0.9e-6, taille0: R * 0.14, taille1: R * 0.04, tint0: pal[1], tint1: pal[3], debut: hasard(0, 120) };
    });
    const sombre = melange(num('#000000'), pal[3], theme === 'sacre' || theme === 'givre' ? 0.9 : 0.55);
    emettre(e, 10, () => {
      const a = Math.random() * Math.PI * 2, v = hasard(0.03, 0.09) * R / 220;
      return { couche: s.fond, tex: s.tex.smoke, blend: 'normal', x: c.x + Math.cos(a) * R * 0.2, y: c.y + Math.sin(a) * R * 0.2, vx: Math.cos(a) * v, vy: Math.sin(a) * v, duree: hasard(1300, 1900), gravite: -R * 2.5e-7, spin: hasard(-0.0007, 0.0007), taille0: R * 1.1, taille1: R * 2.6, alpha0: 0.5, tint0: sombre, debut: 60, fondu: true, courbe: 1.2 };
    });
  }

  function ondes(e, s, c, R, pal) {
    for (let i = 0; i < 3; i++) onde(e, s, c, R, pal, i * 150, 900, pal[1 + (i % 3)], 1.05);
    const g = sprite(e, s.lueur, s.tex.glow, { x: c.x, y: c.y, tint: pal[1] });
    anime(e, 0, 650, (p) => { g.scale.set(lerp(1, 2.6, ease(p)) * R / 128); g.alpha = 0.8 * (1 - p); });
    emettre(e, 48, (i) => {
      const a = i / 48 * Math.PI * 2, v = R * 0.95 / 700;
      return { couche: s.coeur, tex: s.tex.dot, x: c.x, y: c.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, duree: 750, drag: 0.985, taille0: R * 0.1, taille1: R * 0.03, tint0: pal[0], tint1: pal[2], debut: (i % 3) * 150 };
    });
  }

  // Croissant teinté (lueur + cœur blanc) dans un groupe ; R = rayon extérieur voulu.
  function croissant(e, s, g, R, pal, alpha = 1) {
    const k = R / 110, ax = 110 / 256;
    sprite(e, g.lueur, s.tex.crescent, { ax, tint: pal[2], alpha: 0.95 * alpha }).scale.set(k * 1.1);
    sprite(e, g.coeur, s.tex.crescent, { ax, tint: pal[1], alpha }).scale.set(k);
    sprite(e, g.coeur, s.tex.crescent, { ax, tint: 0xffffff, alpha: 0.55 * alpha }).scale.set(k * 0.985, k * 0.9);
  }

  function entaille(e, s, c, R, pal, theta) {
    const pivot = decale(c, theta, -R * 0.75);
    const balayage = 160;
    const fantomes = [0.35, 0.2, 0.1].map((a, i) => {
      const g = groupe(e, s); croissant(e, s, g, R, pal, a);
      return { g, retard: (i + 1) * 0.2 };
    });
    const lame = groupe(e, s);
    croissant(e, s, lame, R, pal);
    const rot = (p) => theta + lerp(-1.15, 0.12, ease(p));
    anime(e, 0, balayage, (p) => {
      lame.placer(pivot.x, pivot.y, rot(p), lerp(0.55, 1, ease(p)), 1, 1);
      for (const f of fantomes) f.g.placer(pivot.x, pivot.y, rot(Math.max(0, p - f.retard)), lerp(0.55, 1, ease(p)), 1, 1);
    });
    anime(e, balayage + 50, 430, (p) => {
      lame.placer(pivot.x, pivot.y, rot(1) + p * 0.05, 1 + 0.08 * p, 1 + 0.08 * p, 1 - ease(p));
      for (const f of fantomes) f.g.placer(pivot.x, pivot.y, rot(1), 1, 1, Math.max(0, 1 - p * 2.5));
    });
    emettre(e, 34, () => {
      const u = Math.random(), a = rot(u) + hasard(-0.35, 0.35);
      const pt = decale(pivot, a, R * hasard(0.9, 1.02)), v = hasard(0.25, 0.8) * R / 220, dir = a + Math.PI / 2 * (Math.random() < 0.8 ? 1 : -1) * 0.6;
      return { couche: s.coeur, tex: s.tex.spark, x: pt.x, y: pt.y, vx: Math.cos(dir) * v, vy: Math.sin(dir) * v, duree: hasard(250, 550), drag: 0.9, gravite: R * 1.5e-6, etire: 6, taille0: R * 0.3, taille1: R * 0.08, tint0: pal[0], tint1: pal[2], debut: u * balayage };
    });
    plus_tard(e, 70, () => flash(e, s, c, R, pal, 0.45));
  }

  function ligneTranchante(e, s, de, vers, R, cell, pal) {
    const L0 = Math.hypot(vers.x - de.x, vers.y - de.y) || 1;
    const ux = (vers.x - de.x) / L0, uy = (vers.y - de.y) / L0;
    const fin = { x: vers.x + ux * R * 0.4, y: vers.y + uy * R * 0.4 };
    const L = Math.hypot(fin.x - de.x, fin.y - de.y), rot = Math.atan2(uy, ux);
    const ep = Math.max(cell * 0.08, R * 0.08);
    const couches = [[s.lueur, pal[2], ep * 12], [s.coeur, pal[1], ep * 5], [s.coeur, 0xffffff, ep * 2]].map(([couche, tint, h]) => ({ sp: sprite(e, couche, s.tex.beam, { ax: 0, x: de.x, y: de.y, rot, tint }), h }));
    anime(e, 0, 110, (p) => { for (const c of couches) c.sp.scale.set(L / 128 * ease(p), c.h / 64); });
    anime(e, 110, 480, (p) => { for (const c of couches) { c.sp.scale.set(L / 128, c.h / 64 * (1 - 0.7 * p)); c.sp.alpha = 1 - ease(p); } });
    emettre(e, 50, () => {
      const f = Math.random(), cote = Math.random() < 0.5 ? 1 : -1, v = hasard(0.2, 0.7) * R / 220;
      const vx = -uy * v * cote + ux * v * 0.3, vy = ux * v * cote + uy * v * 0.3;
      return { couche: s.coeur, tex: s.tex.spark, x: lerp(de.x, fin.x, f), y: lerp(de.y, fin.y, f), vx, vy, duree: hasard(350, 750), drag: 0.92, gravite: R * 2e-6, etire: 6, taille0: R * 0.28, taille1: R * 0.06, tint0: pal[0], tint1: pal[2], debut: 50 + f * 110 };
    });
    plus_tard(e, 100, () => flash(e, s, vers, R, pal, 0.55));
  }

  function vagueTranchante(e, s, de, vers, R, pal, theta, voyage) {
    const lame = groupe(e, s);
    croissant(e, s, lame, R, pal);
    let dernierFantome = 0;
    const etat = (p) => ({ pos: lerpPt(de, vers, easeQuad(p)), r: lerp(0.4, 1, p) });
    anime(e, 0, voyage, (p, ms) => {
      const { pos, r } = etat(p);
      const pivot = decale(pos, theta, -R * r * 0.6);
      lame.placer(pivot.x, pivot.y, theta, r, r, 1);
      if (ms - dernierFantome > 26) {
        dernierFantome = ms;
        const f = sprite(e, s.coeur, s.tex.crescent, { ax: 110 / 256, x: pivot.x, y: pivot.y, rot: theta, tint: pal[2], alpha: 0.4 });
        f.scale.set(R * r / 110);
        anime(e, 0, 230, (q) => { f.alpha = 0.4 * (1 - q); });
        emettre(e, 2, () => ({ couche: s.coeur, tex: s.tex.dot, x: pos.x + hasard(-0.3, 0.3) * R * r, y: pos.y + hasard(-0.6, 0.6) * R * r, vx: hasard(-0.02, 0.02), vy: hasard(-0.02, 0.02), duree: 420, taille0: R * 0.09, taille1: R * 0.02, tint0: pal[1], tint1: pal[3] }));
      }
    });
    anime(e, voyage, 460, (p) => {
      const pos = decale(vers, theta, R * 0.4 * p), r = 1 + 0.35 * p;
      const pivot = decale(pos, theta, -R * r * 0.6);
      lame.placer(pivot.x, pivot.y, theta, r, r, 1 - ease(p));
    });
    plus_tard(e, voyage, () => {
      flash(e, s, vers, R, pal, 0.5);
      emettre(e, 22, () => {
        const a = theta + hasard(-1.2, 1.2), v = hasard(0.3, 0.9) * R / 220;
        return { couche: s.coeur, tex: s.tex.spark, x: vers.x, y: vers.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, duree: hasard(250, 500), drag: 0.9, etire: 6, taille0: R * 0.28, taille1: R * 0.06, tint0: pal[0], tint1: pal[2] };
      });
    });
  }

  function rayon(e, s, de, vers, R, cell, pal) {
    const L = Math.hypot(vers.x - de.x, vers.y - de.y) || 1, rot = Math.atan2(vers.y - de.y, vers.x - de.x);
    const ep = Math.max(cell * 0.12, R * 0.22);
    const lueur = sprite(e, s.lueur, s.tex.beam, { ax: 0, x: de.x, y: de.y, rot, tint: pal[2] });
    const corps = sprite(e, s.coeur, s.tex.beam, { ax: 0, x: de.x, y: de.y, rot, tint: pal[1] });
    const energie = new P.TilingSprite({ texture: s.tex.noise, width: L, height: 64 });
    energie.anchor.set(0, 0.5); energie.position.set(de.x, de.y); energie.rotation = rot; energie.tint = pal[0];
    s.coeur.addChild(energie); e.objets.push(energie);
    const ame = sprite(e, s.coeur, s.tex.beam, { ax: 0, x: de.x, y: de.y, rot, tint: 0xffffff });
    const bout = sprite(e, s.lueur, s.tex.glow, { x: vers.x, y: vers.y, tint: pal[1] });
    const depart = sprite(e, s.coeur, s.tex.glow, { x: de.x, y: de.y, tint: pal[0] });
    const duree = 900;
    anime(e, 0, duree, (p, ms) => {
      const env = p < 0.1 ? ease(p / 0.1) : p > 0.78 ? 1 - ease((p - 0.78) / 0.22) : 1;
      const vacille = 0.85 + Math.random() * 0.15;
      lueur.scale.set(L / 128, ep * 2.6 * env / 64); lueur.alpha = vacille;
      corps.scale.set(L / 128, ep * 1.2 * env / 64); corps.alpha = vacille;
      energie.scale.set(1, ep * 1.1 * env / 64); energie.alpha = 0.9 * vacille; energie.tilePosition.x = -ms * 0.9;
      ame.scale.set(L / 128, ep * 0.38 * env / 64);
      bout.scale.set(ep * 6 * env * vacille / 128); depart.scale.set(ep * 3 * env / 128);
    });
    // Étincelles continues à l'impact, renvoyées vers le tireur.
    anime(e, 60, duree - 200, () => {
      emettre(e, 2, () => {
        const a = rot + Math.PI + hasard(-1.1, 1.1), v = hasard(0.25, 0.8) * R / 220;
        return { couche: s.coeur, tex: s.tex.spark, x: vers.x, y: vers.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, duree: hasard(220, 420), drag: 0.9, gravite: R * 1.5e-6, etire: 6, taille0: R * 0.25, taille1: R * 0.05, tint0: pal[0], tint1: pal[2] };
      });
    });
  }

  function projectile(e, s, de, vers, R, pal, trajet, theme, avecOrbe) {
    let orbe = null;
    if (avecOrbe) {
      orbe = [sprite(e, s.lueur, s.tex.glow, { tint: pal[1], taille: R * 1.6 }), sprite(e, s.coeur, s.tex.glow, { tint: pal[0], taille: R * 0.8 }), sprite(e, s.coeur, s.tex.dot, { tint: 0xffffff, taille: R * 0.28 })];
    }
    anime(e, 0, trajet, (p) => {
      const pos = lerpPt(de, vers, Math.pow(p, 1.08));
      if (orbe) for (const o of orbe) o.position.set(pos.x, pos.y);
      emettre(e, 3, () => ({ couche: s.coeur, tex: s.tex.dot, x: pos.x + hasard(-0.12, 0.12) * R, y: pos.y + hasard(-0.12, 0.12) * R, vx: hasard(-0.015, 0.015), vy: hasard(-0.015, 0.015), duree: hasard(260, 420), taille0: R * 0.36, taille1: R * 0.05, tint0: pal[1], tint1: pal[3] }));
      if ((theme === 'feu' || theme === 'ombre' || theme === 'poison') && Math.random() < 0.35) {
        emettre(e, 1, () => ({ couche: s.fond, tex: s.tex.smoke, blend: 'normal', x: pos.x, y: pos.y, vx: 0, vy: -0.01, duree: 700, taille0: R * 0.5, taille1: R * 1.2, alpha0: 0.35, tint0: melange(0, pal[3], 0.5), spin: 0.001, fondu: true }));
      }
    }, () => { if (orbe) for (const o of orbe) o.visible = false; });
    plus_tard(e, trajet, () => explosion(e, s, vers, R, pal, theme));
  }

  function halo(e, s, c, R, pal) {
    const grand = sprite(e, s.lueur, s.tex.glow, { x: c.x, y: c.y, tint: pal[1] });
    const coeur = sprite(e, s.coeur, s.tex.glow, { x: c.x, y: c.y, tint: pal[0] });
    const anneau = sprite(e, s.coeur, s.tex.ring, { x: c.x, y: c.y, tint: pal[1] });
    anime(e, 0, 1600, (p) => {
      const k = p < 0.3 ? ease(p / 0.3) : p < 0.55 ? 1 - 0.25 * Math.sin((p - 0.3) / 0.25 * Math.PI) : 1 - (p - 0.55) / 0.45;
      grand.scale.set(R * 3.6 * (0.6 + 0.4 * k) / 128); grand.alpha = 0.95 * k;
      coeur.scale.set(R * 1.6 * (0.7 + 0.3 * k) / 128); coeur.alpha = 0.85 * k;
      anneau.scale.set(R * (0.7 + 0.35 * p) / 106); anneau.alpha = 0.35 * k;
    });
    emettre(e, 24, () => ({ couche: s.coeur, tex: s.tex.dot, x: c.x + hasard(-0.8, 0.8) * R, y: c.y + hasard(-0.6, 0.8) * R, vx: hasard(-0.01, 0.01), vy: -hasard(0.02, 0.06) * R / 100, duree: hasard(900, 1300), taille0: R * 0.11, taille1: R * 0.02, tint0: pal[0], tint1: pal[2], debut: hasard(0, 600), fondu: true }));
  }

  function gerbe(e, s, c, R, pal) {
    const a = sprite(e, s.coeur, s.tex.rays, { x: c.x, y: c.y, tint: pal[0] });
    const b = sprite(e, s.lueur, s.tex.rays, { x: c.x, y: c.y, tint: pal[1], rot: 0.4 });
    const coeur = sprite(e, s.coeur, s.tex.glow, { x: c.x, y: c.y, tint: pal[0] });
    anime(e, 0, 1600, (p, ms) => {
      const k = p < 0.2 ? ease(p / 0.2) : 1 - clamp01((p - 0.6) / 0.4);
      a.scale.set(R * 2.6 * (0.55 + 0.45 * k) / 256 * 2); a.alpha = 0.8 * k; a.rotation = ms * 0.0004;
      b.scale.set(R * 3.2 * (0.55 + 0.45 * k) / 256 * 2); b.alpha = 0.7 * k; b.rotation = 0.4 - ms * 0.0003;
      coeur.scale.set(R * 1.3 / 128); coeur.alpha = k;
    });
  }

  function scintillement(e, s, c, R, pal) {
    const fond = sprite(e, s.lueur, s.tex.glow, { x: c.x, y: c.y, tint: pal[2] });
    anime(e, 0, 1700, (p) => { fond.scale.set(R * 2.4 / 128); fond.alpha = 0.3 * Math.sin(Math.PI * p); });
    for (let i = 0; i < 30; i++) {
      const ang = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * R;
      const pos = { x: c.x + Math.cos(ang) * d, y: c.y + Math.sin(ang) * d };
      const taille = R * hasard(0.25, 0.55), tint = i % 2 ? pal[0] : pal[1];
      const st = sprite(e, s.coeur, s.tex.star, { x: pos.x, y: pos.y, tint, visible: false });
      const gl = sprite(e, s.lueur, s.tex.dot, { x: pos.x, y: pos.y, tint: pal[1], visible: false });
      const debut = hasard(0, 900), duree = hasard(500, 800), spin = hasard(-0.002, 0.002);
      anime(e, debut, duree, (p, ms) => {
        const k = Math.sin(Math.PI * p);
        st.visible = gl.visible = true;
        st.scale.set(taille * k / 64); st.rotation = ms * spin; st.alpha = k; st.y = pos.y - p * R * 0.12;
        gl.scale.set(taille * 1.6 * k / 32); gl.alpha = 0.6 * k; gl.y = st.y;
      }, () => { st.visible = gl.visible = false; });
    }
  }

  // ─── Image ou animation WebM ───
  function textureImage(s, url) {
    let entree = s.images.get(url);
    if (!entree) {
      entree = { tex: null, echec: false };
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => { entree.tex = P.Texture.from(img); };
      img.onerror = () => { entree.echec = true; };
      img.src = url;
      s.images.set(url, entree);
    }
    return entree;
  }

  function media(e, s, fx, c, src, theta, cell, trajet) {
    const im = fx.image;
    const L = Math.max(10, (im.size || 1) * cell);
    const angle = (im.angle || 0) * Math.PI / 180;
    const mode = (im.mode === 'fly' || im.mode === 'stretch') && src ? im.mode : 'target';
    let sp = null, video = null, tex = null;
    const prete = { ok: false, echec: false };

    if (im.video) {
      video = document.createElement('video');
      video.muted = true; video.playsInline = true; video.preload = 'auto'; video.loop = mode === 'fly';
      video.src = im.url;
      video.addEventListener('loadeddata', () => {
        tex = new P.Texture({ source: new P.VideoSource({ resource: video, autoPlay: true, loop: video.loop, muted: true, playsinline: true, updateFPS: 0 }) });
        prete.ok = true;
        video.play().catch(() => {});
      }, { once: true });
      video.addEventListener('error', () => { prete.echec = true; }, { once: true });
      e.nettoyages.push(() => { video.pause(); video.removeAttribute('src'); video.load(); if (tex) tex.destroy(true); });
    }
    const entree = im.video ? null : textureImage(s, im.url);
    const taille = (t) => {
      const w = t.source?.resource?.videoWidth || t.width, h = t.source?.resource?.videoHeight || t.height;
      return { w: w || 1, h: h || 1 };
    };
    const creer = (t) => {
      sp = new P.Sprite(t);
      sp.blendMode = 'normal';
      s.imagesCouche.addChild(sp);
      e.objets.push(sp);
      const { w, h } = taille(t);
      if (mode === 'stretch') {
        // La queue de l'image sur le jeton, la pointe sur la cible : on étire selon le sens de la pointe.
        const ancres = { 0: [0, 0.5], 180: [1, 0.5], 90: [0.5, 0], 270: [0.5, 1] };
        const [ax, ay] = ancres[im.angle || 0] || ancres[0];
        sp.anchor.set(ax, ay);
        const long = (im.angle || 0) % 180 === 0 ? w : h;
        sp.scale.set(Math.hypot(c.x - src.x, c.y - src.y) / long);
        sp.position.set(src.x, src.y);
        sp.rotation = theta - angle;
      } else {
        sp.anchor.set(0.5);
        sp.scale.set(L / Math.max(w, h));
      }
    };
    const debutAttente = e.t;
    let debutJeu = null;
    e.acteurs.push((t) => {
      if (!sp) {
        const pret = im.video ? (prete.ok && tex) : (entree.tex);
        if (!pret) return !(prete.echec || entree?.echec) && t - debutAttente < 5000;
        creer(im.video ? tex : entree.tex);
        debutJeu = t;
        if (im.video && mode !== 'fly') { try { video.currentTime = 0; } catch { /* rien */ } }
      }
      const ms = t - debutJeu;
      if (mode === 'fly') {
        sp.rotation = theta - angle;
        if (ms < trajet) { const pos = lerpPt(src, c, ms / trajet); sp.position.set(pos.x, pos.y); sp.alpha = 1; return true; }
        sp.position.set(c.x, c.y);
        sp.alpha = 1 - (ms - trajet) / 450;
        return sp.alpha > 0;
      }
      if (mode === 'target') {
        sp.position.set(c.x, c.y);
        const pop = ms < 140 ? lerp(0.6, 1, ease(ms / 140)) : 1;
        const { w, h } = taille(sp.texture);
        sp.scale.set(L / Math.max(w, h) * pop);
      }
      if (im.video) {
        const fin = video.ended || ms > 10000 || (video.duration && ms > video.duration * 1000 + 600);
        if (!fin) { sp.alpha = Math.min(1, ms / 80); return true; }
        if (!sp.finVideo) sp.finVideo = ms;
        sp.alpha = 1 - (ms - sp.finVideo) / 220;
        return sp.alpha > 0;
      }
      const duree = mode === 'stretch' ? 1000 : 1300;
      sp.alpha = ms < 100 ? ms / 100 : ms > duree * 0.65 ? 1 - (ms - duree * 0.65) / (duree * 0.35) : 1;
      return ms < duree;
    });
  }

  // ─── Lancer un effet ───
  function construire(s, fx, geom) {
    const g = geom();
    const ratio = g.h / g.w;
    const pt = (p) => ({ x: p.x / 100 * LARGEUR, y: p.y / 100 * LARGEUR * ratio });
    const cell = g.cellPx * LARGEUR / g.w;
    const R = Math.max(cell * 0.4, fx.size * cell / 2);
    const pal = E.couleurs(fx).map(num);
    const c = pt(fx.to);
    let src = fx.from ? pt(fx.from) : null;
    if (src && Math.hypot(src.x - c.x, src.y - c.y) < 2) src = null;
    const theta = src ? Math.atan2(c.y - src.y, c.x - src.x) : Math.PI / 4;
    const dist = src ? Math.hypot(c.x - src.x, c.y - src.y) * g.w / LARGEUR : 0;
    const trajet = src ? Math.min(900, Math.max(250, dist * 1.4)) : 0;
    const e = nouvelEffet();
    e.scene = s;

    if (moinsDeMouvement()) {
      // Moins de mouvement : une lueur fixe qui s'efface, et l'image posée sur la cible.
      if (fx.shape !== 'none') {
        const l = sprite(e, s.lueur, s.tex.glow, { x: c.x, y: c.y, tint: pal[1], taille: R * 3 });
        anime(e, 0, 700, (p) => { l.alpha = 1 - p; });
      }
      if (fx.image && fx.image.url) media(e, s, { ...fx, image: { ...fx.image, mode: 'target' } }, c, null, theta, cell, 0);
      return e;
    }

    const imageVole = !!(fx.image && fx.image.url && fx.image.mode === 'fly' && src);
    const formeDuJeton = E.FROM_TOKEN.includes(fx.shape);
    const debut = imageVole && !formeDuJeton ? trajet : 0;
    const lancer = () => {
      switch (fx.shape) {
        case 'burst': explosion(e, s, c, R, pal, fx.theme); break;
        case 'wave': ondes(e, s, c, R, pal); break;
        case 'slash': entaille(e, s, c, R, pal, theta); break;
        case 'beam': rayon(e, s, src || { x: c.x, y: c.y - R * 3 }, c, R, cell, pal); break;
        case 'projectile':
          if (src) projectile(e, s, src, c, R, pal, trajet, fx.theme, !imageVole);
          else explosion(e, s, c, R, pal, fx.theme);
          break;
        case 'line': ligneTranchante(e, s, src || decale(c, theta, -R * 2), c, R, cell, pal); break;
        case 'slashwave': vagueTranchante(e, s, src || decale(c, theta, -R * 2.5), c, R, pal, theta, trajet || 380); break;
        case 'light': halo(e, s, c, R, pal); break;
        case 'rays': gerbe(e, s, c, R, pal); break;
        case 'sparkle': scintillement(e, s, c, R, pal); break;
        default: break;
      }
    };
    if (debut) plus_tard(e, debut, lancer); else lancer();
    // Traînée de l'image qui vole (sauf image seule, et sauf projectile qui a déjà la sienne).
    if (imageVole && fx.shape !== 'none' && fx.shape !== 'projectile') {
      anime(e, 0, trajet, (p) => {
        const pos = lerpPt(src, c, p);
        emettre(e, 2, () => ({ couche: s.coeur, tex: s.tex.dot, x: pos.x, y: pos.y, vx: hasard(-0.01, 0.01), vy: hasard(-0.01, 0.01), duree: 320, taille0: R * 0.25, taille1: R * 0.04, tint0: pal[1], tint1: pal[3] }));
      });
    }
    if (fx.image && fx.image.url) media(e, s, fx, c, src, theta, cell, trajet);
    return e;
  }

  // Renvoie une promesse : true si l'effet est joué en WebGL, false s'il faut se rabattre sur le rendu 2D.
  async function jouer(canvas, fx, geom) {
    const s = scene(canvas, geom);
    const ok = await s.pret;
    if (!ok) return false;
    s.geom = geom;
    const e = construire(s, fx, geom);
    s.effets.push(e);
    if (!s.app.ticker.started) { s.dernier = performance.now(); s.app.ticker.start(); }
    return true;
  }

  // État pour les tests et le débogage : nombre d'effets et de sprites en cours par canvas.
  function etat(canvas) {
    const s = scenes.get(canvas);
    if (!s || !s.monde) return null;
    let sprites = 0;
    const compter = (o) => { sprites += 1; for (const ch of o.children || []) compter(ch); };
    compter(s.monde);
    return { effets: s.effets.length, sprites, anime: s.app.ticker.started, detail: s.effets.map((e) => ({ t: Math.round(e.t), acteurs: e.acteurs.length })) };
  }

  root.EffetsPixi = { jouer, etat };
})(typeof window !== 'undefined' ? window : globalThis);
