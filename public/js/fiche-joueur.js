// ============================================
// fiche-joueur.js — Ce que le joueur écrit sur son personnage : inventaire modifiable, histoire et
// bloc-notes. Utilisé par la fiche du joueur (adventure.html) ; la liste d'inventaire sert aussi à la
// fiche PJ du MJ (adventure-gm.html).
// Routes : adventures.js « Inventaire » (PATCH, une opération à la fois) et « Histoire et notes » (PUT).
// Style : .inventaire-edit et .note-auto dans composants.css.
//
// La page peut redessiner toute la fiche à tout moment (changement venu du MJ, autre personnage…) :
// les saisies en cours et le focus sont gardés ici, par personnage, et repris au montage suivant.
// ============================================
(function (global) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (name, cls = '') => `<svg class="icone icone--petite ${cls}" aria-hidden="true"><use href="/icones.svg#i-${name}"/></svg>`;
  const url = (roleplayId, characterId, fin) => `/api/adventures/${typeof roleplayId === 'function' ? roleplayId() : roleplayId}/character/${characterId}/${fin}`;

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

  async function envoyer(method, adresse, corps) {
    try {
      const res = await fetch(adresse, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corps) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { error: data.error || 'La modification n\'a pas pu être enregistrée.', conflict: res.status === 409 };
      return { data };
    } catch {
      return { error: 'Impossible de contacter le serveur.' };
    }
  }

  // ─── Inventaire ───
  // opts : { roleplayId, getEntity, idPrefix, onUpdated(personnage), onStart(id), afterRender() }
  const etatsInventaire = new Map(); // préfixe|personnage → { editing, draft, ajout, erreur, focus, sel }
  // Focus voulu après une action réussie : la page peut redessiner toute la fiche (nouvelle liste)
  // pendant onUpdated ; la liste suivante du même personnage le reprend.
  let pendingFocus = null; // { uid, entityId, key }
  function createInventoryList(container, opts) {
    const uid = `inventaire-${opts.idPrefix}`;
    const etat = () => {
      const k = `${uid}|${opts.getEntity()?.id}`;
      if (!etatsInventaire.has(k)) etatsInventaire.set(k, { editing: null, draft: '', ajout: '', erreur: null, focus: null, sel: null });
      return etatsInventaire.get(k);
    };
    const f = (key) => `data-focus="${key}" data-focus-id="${uid}-${key}"`;
    let busy = false;

    function render(focusKey) {
      const entity = opts.getEntity();
      if (!entity) { container.innerHTML = ''; return; }
      const active = document.activeElement;
      const e = etat();
      let key = focusKey || (container.contains(active) ? active.dataset.focus : null);
      if (!key && pendingFocus && pendingFocus.uid === uid && pendingFocus.entityId === entity.id) key = pendingFocus.key;
      // Fiche redessinée par la page pendant qu'on était dans la liste : on reprend où on était.
      const perdu = !active || active === document.body || !active.isConnected;
      if (!key && e.focus && perdu) key = e.focus;
      if (container.contains(active) && typeof active.selectionStart === 'number' && active.type === 'text') e.sel = { key: active.dataset.focus, range: [active.selectionStart, active.selectionEnd] };
      const items = entity.inventory || [];
      if (e.editing !== null && e.editing >= items.length) e.editing = null;

      const lignes = items.map((item, i) => {
        if (e.editing === i) {
          return `<li class="inventaire-edit__ligne">
            <form class="inventaire-edit__form" data-form="rename" data-index="${i}" novalidate>
              <input type="text" class="champ champ--petit" data-field="rename" ${f(`renommer-champ-${i}`)} maxlength="200" value="${esc(e.draft)}" aria-label="Nouveau nom de « ${esc(item)} »" autocomplete="off">
              <button type="submit" class="bouton bouton--petit" ${f(`renommer-ok-${i}`)}>Enregistrer</button>
              <button type="button" class="bouton bouton--discret bouton--petit" data-act="cancel" ${f(`renommer-annuler-${i}`)}>Annuler</button>
            </form>
          </li>`;
        }
        const nom = esc(item);
        return `<li class="inventaire-edit__ligne">
          <span class="inventaire-edit__nom">${nom}</span>
          <span class="inventaire-edit__actions">
            <button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="up" data-index="${i}" ${f(`monter-${i}`)} aria-label="Monter ${nom}" title="Monter"${i === 0 ? ' aria-disabled="true"' : ''}>${ic('chevron', 'icone--haut')}</button>
            <button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="down" data-index="${i}" ${f(`descendre-${i}`)} aria-label="Descendre ${nom}" title="Descendre"${i === items.length - 1 ? ' aria-disabled="true"' : ''}>${ic('chevron', 'icone--bas')}</button>
            <button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="edit" data-index="${i}" ${f(`modifier-${i}`)} aria-label="Renommer ${nom}" title="Renommer">${ic('modifier')}</button>
            <button type="button" class="bouton bouton--discret bouton--petit bouton--icone" data-act="remove" data-index="${i}" ${f(`retirer-${i}`)} aria-label="Retirer ${nom}" title="Retirer">${ic('supprimer')}</button>
          </span>
        </li>`;
      }).join('');

      container.innerHTML = `<div class="inventaire-edit">
        ${items.length ? `<ul class="inventaire-edit__liste" aria-label="Objets">${lignes}</ul>` : '<p class="fiche__vide">Aucun objet.</p>'}
        <form class="inventaire-edit__form inventaire-edit__ajout" data-form="add" novalidate>
          <label class="lecteur-seul" for="${uid}-ajout">Nouvel objet</label>
          <input type="text" class="champ champ--petit" id="${uid}-ajout" data-field="add" ${f('ajout-champ')} maxlength="200" value="${esc(e.ajout)}" placeholder="Nouvel objet" autocomplete="off"${e.erreur ? ` aria-invalid="true" aria-describedby="${uid}-erreur"` : ''}>
          <button type="submit" class="bouton bouton--petit" ${f('ajout-ok')}>${ic('ajouter')}Ajouter</button>
        </form>
        ${e.erreur ? `<p class="champ-erreur" id="${uid}-erreur" role="alert">${esc(e.erreur)}</p>` : ''}
      </div>`;

      const cible = key && container.querySelector(`[data-focus="${CSS.escape(key)}"]`);
      if (cible) {
        cible.focus({ preventScroll: true });
        if (typeof cible.setSelectionRange === 'function' && cible.type === 'text') {
          const [a, b] = (e.sel && e.sel.key === key && e.sel.range) || [cible.value.length, cible.value.length];
          cible.setSelectionRange(a, b);
        }
        e.focus = key;
      }
      if (opts.afterRender) opts.afterRender();
    }

    // apresSucces : change l'état (vider le champ d'ajout…) AVANT que la page ne redessine la fiche.
    async function operer(op, focusKey, annonceOk, apresSucces) {
      if (busy) return false;
      busy = true;
      const entity = opts.getEntity();
      if (opts.onStart) opts.onStart(entity.id);
      const { data, error } = await envoyer('PATCH', url(opts.roleplayId, entity.id, 'inventory'), op);
      busy = false;
      if (error) {
        etat().erreur = error;
        render(op.op === 'add' ? 'ajout-champ' : focusKey);
        return false;
      }
      etat().erreur = null;
      if (apresSucces) apresSucces();
      etat().sel = null;
      pendingFocus = { uid, entityId: entity.id, key: focusKey };
      opts.onUpdated(data);
      if (container.isConnected) render(focusKey);
      pendingFocus = null;
      if (annonceOk) annoncer(annonceOk);
      return true;
    }

    // Où est le focus dans la liste (pour le reprendre après un redessin de la page) ; un départ vers
    // un autre endroit l'oublie, un champ retiré par un redessin non.
    container.addEventListener('focusin', (ev) => { if (ev.target.dataset.focus) etat().focus = ev.target.dataset.focus; });
    container.addEventListener('focusout', (ev) => {
      const el = ev.target;
      setTimeout(() => { if (el.isConnected && !container.contains(document.activeElement)) etat().focus = null; }, 0);
    });
    const noterCurseur = (ev) => {
      const el = ev.target;
      if (el.type === 'text' && typeof el.selectionStart === 'number') etat().sel = { key: el.dataset.focus, range: [el.selectionStart, el.selectionEnd] };
    };
    ['keyup', 'click', 'select'].forEach(t => container.addEventListener(t, noterCurseur));

    container.addEventListener('input', (ev) => {
      if (ev.target.dataset.field === 'add') etat().ajout = ev.target.value;
      if (ev.target.dataset.field === 'rename') etat().draft = ev.target.value;
      noterCurseur(ev);
    });
    container.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const form = ev.target;
      const items = opts.getEntity().inventory || [];
      if (form.dataset.form === 'add') {
        const text = form.querySelector('[data-field="add"]').value.trim();
        if (!text) { etat().erreur = 'Nommez l\'objet à ajouter.'; render('ajout-champ'); return; }
        await operer({ op: 'add', text }, 'ajout-champ', `« ${text} » ajouté à l'inventaire.`, () => { etat().ajout = ''; });
      } else {
        const i = Number(form.dataset.index);
        const text = form.querySelector('[data-field="rename"]').value.trim();
        if (!text) { etat().erreur = 'Nommez l\'objet.'; render(`renommer-champ-${i}`); return; }
        const avant = etat().editing;
        etat().editing = null;
        if (!(await operer({ op: 'rename', index: i, expected: items[i], text }, `modifier-${i}`, `Objet renommé en « ${text} ».`))) etat().editing = avant;
      }
    });
    container.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || ev.target.dataset.field !== 'rename') return;
      ev.preventDefault();
      ev.stopPropagation();
      const i = etat().editing;
      etat().editing = null; etat().erreur = null;
      render(`modifier-${i}`);
    });
    container.addEventListener('click', (ev) => {
      const btn = ev.target.closest('[data-act]');
      if (!btn || btn.getAttribute('aria-disabled') === 'true') return;
      const i = Number(btn.dataset.index);
      const items = opts.getEntity().inventory || [];
      switch (btn.dataset.act) {
        case 'edit':
          etat().editing = i; etat().draft = items[i]; etat().erreur = null;
          render(`renommer-champ-${i}`);
          break;
        case 'cancel': {
          const j = etat().editing;
          etat().editing = null; etat().erreur = null;
          render(`modifier-${j}`);
          break;
        }
        case 'remove': {
          // Focus : l'objet qui prend sa place, sinon le précédent, sinon le champ d'ajout.
          const reste = items.length - 1;
          operer({ op: 'remove', index: i, expected: items[i] }, reste ? `retirer-${Math.min(i, reste - 1)}` : 'ajout-champ', `« ${items[i]} » retiré de l'inventaire.`);
          break;
        }
        case 'up':
        case 'down': {
          const to = btn.dataset.act === 'up' ? i - 1 : i + 1;
          // Le focus suit l'objet déplacé (ou passe à l'autre flèche s'il arrive en bout de liste).
          const bout = btn.dataset.act === 'up' ? to === 0 : to === items.length - 1;
          const cle = bout ? `${btn.dataset.act === 'up' ? 'descendre' : 'monter'}-${to}` : `${btn.dataset.act === 'up' ? 'monter' : 'descendre'}-${to}`;
          operer({ op: 'move', index: i, expected: items[i], to }, cle, `« ${items[i]} » déplacé en position ${to + 1} sur ${items.length}.`);
          break;
        }
      }
    });

    return { render: () => render() };
  }

  // ─── Texte enregistré automatiquement (histoire, bloc-notes) ───
  // opts : { roleplayId, getEntity, champ: 'backstory' | 'playerNotes', id, libelle, aide, max, lignes,
  //          onUpdated, onStart }
  const etatsTexte = new Map(); // champ|personnage → { brouillon, sale, minuteur, envoi, statut, selection }
  function createAutoNote(container, opts) {
    const etat = () => {
      const k = `${opts.champ}|${opts.getEntity()?.id}`;
      if (!etatsTexte.has(k)) etatsTexte.set(k, { brouillon: null, sale: false, minuteur: null, envoi: null, statut: '', selection: null, focus: false });
      return etatsTexte.get(k);
    };

    async function enregistrer(entity, e) {
      clearTimeout(e.minuteur); e.minuteur = null;
      if (!e.sale) return;
      const valeur = e.brouillon;
      e.sale = false;
      majStatut('Enregistrement…');
      if (opts.onStart) opts.onStart(entity.id);
      const { data, error } = await envoyer('PUT', url(opts.roleplayId, entity.id, 'writing'), { [opts.champ]: valeur });
      if (error) {
        e.sale = true;
        majStatut(`Non enregistré : ${error}`, 'erreur');
        return;
      }
      // Une frappe pendant l'envoi reste à enregistrer : le brouillon n'est lâché que s'il n'a pas bougé.
      if (!e.sale && e.brouillon === valeur) e.brouillon = null;
      majStatut('Enregistré.');
      opts.onUpdated(data);
    }

    // Le statut est cherché dans la page : la fiche a pu être redessinée depuis le début de l'envoi.
    function majStatut(texte, type) {
      const e = etat();
      e.statut = texte; e.type = type || '';
      const entity = opts.getEntity();
      const el = entity && document.getElementById(`${opts.id}-${entity.id}-statut`);
      if (el) { el.textContent = texte; el.dataset.etat = e.type; }
    }

    function render() {
      const entity = opts.getEntity();
      if (!entity) { container.innerHTML = ''; return; }
      const e = etat();
      const ancien = container.querySelector('textarea');
      const avaitFocus = ancien && document.activeElement === ancien;
      if (avaitFocus) e.selection = [ancien.selectionStart, ancien.selectionEnd];
      const valeur = e.brouillon !== null ? e.brouillon : (entity[opts.champ] || '');
      const id = `${opts.id}-${entity.id}`;
      container.innerHTML = `<div class="note-auto">
        <label class="libelle" for="${id}">${esc(opts.libelle)}</label>
        <textarea class="champ" id="${id}" data-focus-id="${opts.id}" rows="${opts.lignes || 4}" maxlength="${opts.max}" aria-describedby="${id}-aide ${id}-statut">${esc(valeur)}</textarea>
        <p class="note-auto__pied"><span class="texte-aide" id="${id}-aide">${esc(opts.aide)}</span>
          <span class="texte-aide note-auto__statut" id="${id}-statut" role="status" data-etat="${e.type || ''}">${esc(e.statut)}</span></p>
      </div>`;
      const zone = container.querySelector('textarea');
      // Redessin pendant la frappe : focus et curseur repris tels quels.
      if (avaitFocus || e.focus) {
        zone.focus({ preventScroll: true });
        const [a, b] = e.selection || [zone.value.length, zone.value.length];
        zone.setSelectionRange(a, b);
      }
      zone.addEventListener('focus', () => { e.focus = true; });
      zone.addEventListener('blur', () => {
        e.selection = [zone.selectionStart, zone.selectionEnd];
        // Un champ retiré par un redessin de la fiche n'est pas « quitté » : le suivant reprend le focus.
        setTimeout(() => { if (zone.isConnected) e.focus = false; }, 0);
        enregistrer(entity, e);
      });
      zone.addEventListener('select', () => { e.selection = [zone.selectionStart, zone.selectionEnd]; });
      zone.addEventListener('input', () => {
        e.brouillon = zone.value;
        e.sale = true;
        e.selection = [zone.selectionStart, zone.selectionEnd];
        majStatut('Modifications non enregistrées…');
        clearTimeout(e.minuteur);
        e.minuteur = setTimeout(() => enregistrer(entity, e), 1000);
      });
    }

    return { render };
  }

  global.createInventoryList = createInventoryList;
  global.createAutoNote = createAutoNote;
})(window);
