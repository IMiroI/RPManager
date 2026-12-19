// ============================================
// galerie-jetons.js — Galerie d'images d'un personnage (PJ ou PNJ) : plusieurs images nommées,
// une seule active, utilisée partout (jeton sur la carte, initiative, fiche, nouveaux messages).
// Utilisée par la fiche du joueur (adventure.html), les fiches PJ/PNJ du MJ (adventure-gm.html)
// et l'éditeur d'aventure (aventure-editor.html). Routes : adventures.js « Galerie d'images ».
// Style : .galerie-jetons dans public/css/composants.css.
//
//   const galerie = createTokenGallery(conteneur, {
//     roleplayId,                            // ou une fonction qui le renvoie (lu à chaque requête)
//     kind: 'character' | 'npc', getEntity: () => personnage,
//     onUpdated: (personnage) => { … },      // personnage à jour renvoyé par le serveur
//     onStart: (personnageId) => { … },      // facultatif : juste avant chaque requête
//     toast: (message, type) => { … },       // facultatif
//     confirmer: (texte) => Promise<bool>,   // facultatif, sinon window.confirm
//   });
//   galerie.render();                        // à rappeler quand le personnage change
// ============================================
(function (global) {
  const MAX_IMAGES = 12;
  const NAME_MAX = 40;
  let compteur = 0;
  // La page redessine souvent la fiche entière quand le personnage change (onUpdated) : la galerie
  // d'avant disparaît et une nouvelle est montée. On garde donc le focus à rendre et l'annonce pour
  // lecteur d'écran hors de l'instance : la prochaine galerie du même personnage reprend le focus.
  let pendingFocus = null; // { entityId, key }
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

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (name) => `<svg class="icone icone--petite" aria-hidden="true"><use href="/icones.svg#i-${name}"/></svg>`;

  // Même règle que le serveur : un personnage d'avant les galeries n'a qu'une image active.
  function imagesOf(entity) {
    const images = Array.isArray(entity?.tokenImages) ? entity.tokenImages.filter(i => i && i.mediaId) : [];
    if (!images.length && entity?.tokenMediaId) return [{ mediaId: entity.tokenMediaId, name: 'Image' }];
    return images.map(i => ({ mediaId: String(i.mediaId), name: String(i.name || 'Image') }));
  }

  function createTokenGallery(container, opts) {
    const uid = `galerie-${++compteur}`;
    const toast = opts.toast || (() => {});
    const confirmer = opts.confirmer || ((texte) => Promise.resolve(global.confirm(texte)));
    let busy = false;
    let renaming = null; // mediaId de l'image en cours de renommage

    const rp = () => (typeof opts.roleplayId === 'function' ? opts.roleplayId() : opts.roleplayId);
    const base = () => `/api/adventures/${rp()}/token-images/${opts.kind}/${opts.getEntity().id}`;
    const urlMedia = (mediaId) => `/api/adventures/${rp()}/media/${encodeURIComponent(mediaId)}/file`;

    // Redessine en gardant le focus sur la même commande (data-focus) quand c'est possible.
    function render(focusKey) {
      const entity = opts.getEntity();
      if (!entity) { container.innerHTML = ''; return; }
      const active = document.activeElement;
      let key = focusKey || (container.contains(active) ? active.dataset.focus : null);
      if (pendingFocus && pendingFocus.entityId === entity.id) { key = pendingFocus.key; pendingFocus = null; }
      const images = imagesOf(entity);
      const plein = images.length >= MAX_IMAGES;

      container.innerHTML = `<div class="galerie-jetons">
        <div class="galerie-jetons__tete">
          <span class="libelle" id="${uid}-titre">Images du jeton</span>
          <span class="texte-aide chiffres">${images.length} sur ${MAX_IMAGES}</span>
        </div>
        ${images.length ? `<ul class="galerie-jetons__liste" aria-labelledby="${uid}-titre">
          ${images.map((img) => {
            const actif = img.mediaId === entity.tokenMediaId;
            const nom = esc(img.name);
            if (renaming === img.mediaId) {
              return `<li class="galerie-jetons__image${actif ? ' est-active' : ''}">
                <span class="galerie-jetons__vignette"><img src="${urlMedia(img.mediaId)}" alt="" loading="lazy"></span>
                <input type="text" class="champ champ--petit galerie-jetons__renommer" data-focus="renommer-${esc(img.mediaId)}" data-media="${esc(img.mediaId)}" value="${nom}" maxlength="${NAME_MAX}" aria-label="Nouveau nom de « ${nom} »">
              </li>`;
            }
            return `<li class="galerie-jetons__image${actif ? ' est-active' : ''}">
              <button type="button" class="galerie-jetons__choix" data-act="activate" data-media="${esc(img.mediaId)}" data-focus="choix-${esc(img.mediaId)}" aria-pressed="${actif}" ${actif ? 'aria-current="true"' : ''}>
                <span class="galerie-jetons__vignette"><img src="${urlMedia(img.mediaId)}" alt="" loading="lazy"></span>
                <span class="galerie-jetons__nom" title="${nom}">${nom}</span>
                ${actif ? '<span class="galerie-jetons__etat">Active</span>' : ''}
              </button>
              <span class="galerie-jetons__actions">
                <button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="rename" data-media="${esc(img.mediaId)}" data-focus="renommer-btn-${esc(img.mediaId)}" aria-label="Renommer « ${nom} »" title="Renommer">${ic('modifier')}</button>
                <button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="delete" data-media="${esc(img.mediaId)}" data-focus="supprimer-${esc(img.mediaId)}" aria-label="Supprimer « ${nom} »" title="Supprimer">${ic('supprimer')}</button>
              </span>
            </li>`;
          }).join('')}
        </ul>` : '<p class="texte-aide">Aucune image : le jeton montre l\'initiale sur sa couleur.</p>'}
        <button type="button" class="bouton bouton--petit" data-act="add" data-focus="ajouter"${plein ? ' disabled' : ''}>${ic('televerser')}Ajouter une image</button>
        ${plein ? `<span class="texte-aide">${MAX_IMAGES} images au maximum : supprimez-en une pour en ajouter.</span>` : ''}
        <input type="file" class="galerie-jetons__fichier" accept="image/png,image/jpeg,image/webp" hidden>
      </div>`;

      const cible = key && container.querySelector(`[data-focus="${CSS.escape(key)}"]`);
      if (cible) {
        cible.focus({ preventScroll: true });
        if (cible.tagName === 'INPUT') cible.select();
      }
    }

    async function call(method, url, body, isForm, focusKey) {
      busy = true;
      if (opts.onStart) opts.onStart(opts.getEntity().id);
      container.querySelector('.galerie-jetons')?.setAttribute('aria-busy', 'true');
      try {
        const init = { method };
        if (isForm) init.body = body;
        else if (body !== undefined) { init.headers = { 'Content-Type': 'application/json' }; init.body = JSON.stringify(body); }
        const res = await fetch(url, init);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) { toast(data.error || 'L\'image n\'a pas pu être modifiée.', 'error'); return null; }
        pendingFocus = focusKey ? { entityId: data.id, key: focusKey } : null;
        opts.onUpdated(data);
        if (container.isConnected) render();
        pendingFocus = null;
        return data;
      } catch {
        toast('Impossible de contacter le serveur.', 'error');
        return null;
      } finally {
        busy = false;
      }
    }

    async function ajouter(file) {
      if (!file) return;
      const form = new FormData();
      form.append('file', file);
      const data = await call('POST', base(), form, true, 'ajouter');
      if (data) annoncer('Image ajoutée et utilisée pour le jeton.');
    }

    async function activer(mediaId) {
      if (mediaId === opts.getEntity().tokenMediaId) return;
      const data = await call('POST', `${base()}/${mediaId}/activate`, undefined, false, `choix-${mediaId}`);
      if (data) annoncer(`Le jeton utilise maintenant « ${imagesOf(data).find(i => i.mediaId === mediaId)?.name || 'cette image'} ».`);
    }

    async function renommer(mediaId, name) {
      renaming = null;
      const image = imagesOf(opts.getEntity()).find(i => i.mediaId === mediaId);
      const propre = String(name || '').trim();
      if (!image || !propre || propre === image.name) { render(`renommer-btn-${mediaId}`); return; }
      const data = await call('PUT', `${base()}/${mediaId}`, { name: propre }, false, `renommer-btn-${mediaId}`);
      if (!data) render(`renommer-btn-${mediaId}`);
      else annoncer(`Image renommée « ${propre} ».`);
    }

    async function supprimer(mediaId) {
      const image = imagesOf(opts.getEntity()).find(i => i.mediaId === mediaId);
      if (!image) return;
      const ok = await confirmer(`Supprimer l'image « ${image.name} » ? Elle sera effacée pour de bon.`);
      if (!ok) return;
      const restantes = imagesOf(opts.getEntity()).filter(i => i.mediaId !== mediaId);
      const actifApres = mediaId === opts.getEntity().tokenMediaId ? restantes[0]?.mediaId : opts.getEntity().tokenMediaId;
      const data = await call('DELETE', `${base()}/${mediaId}`, undefined, false, actifApres ? `choix-${actifApres}` : 'ajouter');
      if (data) annoncer(`Image « ${image.name} » supprimée.`);
    }

    container.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn || btn.disabled || busy) return;
      const mediaId = btn.dataset.media;
      if (btn.dataset.act === 'add') container.querySelector('.galerie-jetons__fichier').click();
      else if (btn.dataset.act === 'activate') activer(mediaId);
      else if (btn.dataset.act === 'rename') { renaming = mediaId; render(`renommer-${mediaId}`); }
      else if (btn.dataset.act === 'delete') supprimer(mediaId);
    });
    container.addEventListener('change', (ev) => {
      if (!ev.target.classList.contains('galerie-jetons__fichier')) return;
      const file = ev.target.files[0];
      ev.target.value = '';
      ajouter(file);
    });
    container.addEventListener('keydown', (ev) => {
      const input = ev.target.closest('.galerie-jetons__renommer');
      if (!input) return;
      if (ev.key === 'Enter') { ev.preventDefault(); renommer(input.dataset.media, input.value); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); renaming = null; render(`renommer-btn-${input.dataset.media}`); }
    });
    container.addEventListener('focusout', (ev) => {
      const input = ev.target.closest('.galerie-jetons__renommer');
      if (input && renaming === input.dataset.media) renommer(input.dataset.media, input.value);
    });

    return { render: () => { if (!renaming) render(); } };
  }

  global.createTokenGallery = createTokenGallery;
})(window);
