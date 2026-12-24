// ============================================
// public/js/glisser-jeton.js — glisser un personnage depuis un bouton jusqu'à la carte
// ============================================
// Un bouton porteur de data-placer-id (et data-placer-kind) peut être glissé sur la carte : un jeton
// fantôme suit le pointeur, et le lâcher sur la carte appelle depot(id, kind, x, y) avec la position
// en % de l'image. Un simple clic (sans glisser) garde l'action du bouton ; un glisser l'annule.
// Échap pendant le glisser l'annule aussi.
//
//   GlisserJeton.activer({
//     contenu: () => element du plateau (position en % de lui),
//     cadre: () => element visible de la carte (on ne lâche que dedans),
//     accepte: (id, kind, x, y) => true | false   (optionnel : fantôme « refusé » au survol),
//     debut / fin: (id, kind) => …                (optionnel : afficher les zones de départ…),
//     depot: (id, kind, x, y) => …
//   });
(function () {
  const SEUIL = 6; // px avant que l'appui devienne un glisser

  function activer(options) {
    let g = null;

    function nettoyer() {
      if (!g) return;
      if (g.fantome) g.fantome.remove();
      document.body.classList.remove('glisse-jeton');
      const fini = g;
      g = null;
      if (fini.fantome && options.fin) options.fin(fini.id, fini.kind);
    }

    function position(e) {
      const cadre = options.cadre && options.cadre();
      const contenu = options.contenu && options.contenu();
      if (!cadre || !contenu) return null;
      const c = cadre.getBoundingClientRect();
      if (e.clientX < c.left || e.clientX > c.right || e.clientY < c.top || e.clientY > c.bottom) return null;
      const r = contenu.getBoundingClientRect();
      if (!r.width || !r.height) return null;
      const x = ((e.clientX - r.left) / r.width) * 100, y = ((e.clientY - r.top) / r.height) * 100;
      if (x < 0 || x > 100 || y < 0 || y > 100) return null;
      return { x, y };
    }

    document.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const source = e.target.closest && e.target.closest('[data-placer-id]');
      if (!source || source.disabled || source.getAttribute('aria-disabled') === 'true') return;
      g = { source, id: source.dataset.placerId, kind: source.dataset.placerKind || 'character', x0: e.clientX, y0: e.clientY, pointeur: e.pointerId, fantome: null };
    });

    document.addEventListener('pointermove', (e) => {
      if (!g || e.pointerId !== g.pointeur) return;
      if (!g.fantome) {
        if (Math.hypot(e.clientX - g.x0, e.clientY - g.y0) < SEUIL) return;
        g.fantome = document.createElement('div');
        g.fantome.className = 'jeton-fantome';
        g.fantome.setAttribute('aria-hidden', 'true');
        g.fantome.textContent = (g.source.dataset.placerInitiale || '?').slice(0, 1).toUpperCase();
        document.body.appendChild(g.fantome);
        document.body.classList.add('glisse-jeton');
        if (options.debut) options.debut(g.id, g.kind);
      }
      e.preventDefault();
      g.fantome.style.left = `${e.clientX}px`;
      g.fantome.style.top = `${e.clientY}px`;
      const p = position(e);
      const ok = !!p && (!options.accepte || options.accepte(g.id, g.kind, p.x, p.y));
      g.fantome.classList.toggle('est-sur-carte', !!p);
      g.fantome.classList.toggle('est-refuse', !!p && !ok);
    });

    document.addEventListener('pointerup', (e) => {
      if (!g || e.pointerId !== g.pointeur) return;
      if (!g.fantome) { g = null; return; } // simple clic : le bouton fait son action
      const { source, id, kind } = g;
      // Le clic qui suit le relâcher ne doit pas déclencher l'action du bouton (pose au centre).
      // (Lâché hors du bouton, aucun clic n'arrive : le blocage est retiré juste après.)
      const bloquer = (c) => { c.preventDefault(); c.stopImmediatePropagation(); };
      source.addEventListener('click', bloquer, { capture: true, once: true });
      setTimeout(() => source.removeEventListener('click', bloquer, { capture: true }), 0);
      const p = position(e);
      nettoyer();
      if (p) options.depot(id, kind, p.x, p.y);
    });

    document.addEventListener('pointercancel', (e) => { if (g && e.pointerId === g.pointeur) nettoyer(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && g && g.fantome) { e.preventDefault(); e.stopPropagation(); nettoyer(); }
    }, true);
  }

  window.GlisserJeton = { activer };
})();
