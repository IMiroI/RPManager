// ============================================
// music-gm.js — Tiroir Musique du MJ : bibliothèque (dossiers, renommage, imports) + mini-lecteur.
// Dépend des globales de adventure-gm.html : socket, roleplayId, gmState, esc(), ic(), showToast(),
// ouvrirModale(), fermerModale(), demanderConfirmation(), majDisponibilite(), onMusiqueChange()
// et de music-sync.js (createMusicSync). Style : public/css/musique.css (système « Étain », DESIGN.md).
// ============================================
(function () {
  const $ = (id) => document.getElementById(id);
  const VOLUME_KEY = 'rolemaster.music.volume';
  const OPEN_FOLDERS_KEY = 'rolemaster.music.openFolders';
  const MAX_CONSECUTIVE_ERRORS = 3;

  let library = { folders: [], tracks: [], limits: {}, youtube: { playlistImport: false } };
  let libraryError = null;
  let musicState = null;
  let consecutiveErrors = 0;
  let openFolders = new Set(JSON.parse(localStorage.getItem(OPEN_FOLDERS_KEY) || '[]'));
  let dragTrackId = null;
  let seeking = false;
  let importTab = 'youtube';

  const audio = $('gm-stage-audio');

  // ─── Utilitaires ───────────────────────────────────
  function fmt(sec) {
    sec = Math.max(0, Math.floor(Number(sec) || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }

  async function api(method, url, body) {
    const opts = { method, headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || 'Erreur serveur'), { code: data.code, status: res.status });
    return data;
  }

  const sourceLabel = (t) => (t.source === 'youtube' ? 'YouTube' : 'Fichier');
  const pluriel = (n, mot) => `${n} ${mot}${n > 1 ? 's' : ''}`;
  const isActive = (s) => !!(s && s.track && s.status !== 'stopped');

  // Change l'icône d'un bouton du lecteur (sprite /icones.svg)
  function setIcon(button, name) {
    const use = button.querySelector('use');
    if (use) use.setAttribute('href', `/icones.svg#i-${name}`);
  }

  // ─── Chargement de la bibliothèque ─────────────────
  async function loadLibrary() {
    try {
      library = await api('GET', '/api/music/library');
      libraryError = null;
    } catch (e) {
      libraryError = e.message;
    }
    render();
    updateYoutubeHint();
    // Le MJ a des musiques YouTube : on prépare leur lecteur tout de suite plutôt qu'au premier clic.
    if (library.tracks.some(t => t.source === 'youtube')) sync.preloadYoutube();
  }

  // ─── Rendu de la bibliothèque ──────────────────────
  function trackHtml(t) {
    const current = isActive(musicState) && musicState.track.id === t.id;
    const meta = `${sourceLabel(t)}${t.duration ? `, ${fmt(t.duration)}` : ''}${current ? (musicState.status === 'paused' ? ', en pause' : ', en cours') : ''}`;
    return `
      <li class="musique-piste" draggable="true" data-track="${t.id}"${current ? ' aria-current="true"' : ''}>
        <button type="button" class="musique-piste__lancer" data-act="play" data-focus-id="piste-${t.id}" data-exige="seance" data-explication="expl-musique" aria-label="Lancer « ${esc(t.title)} » pour tous, ${esc(meta)}">
          ${ic(current && musicState.status === 'playing' ? 'volume' : 'lecture', 'icone--petite')}
          <span class="musique-piste__texte">
            <span class="musique-piste__titre" title="${esc(t.title)}">${esc(t.title)}</span>
            <span class="musique-piste__meta" aria-hidden="true">${esc(meta)}</span>
          </span>
        </button>
        <span class="musique-piste__actions">
          <button type="button" class="bouton bouton--discret bouton--icone bouton--petit" data-act="rename-track" data-focus-id="renommer-${t.id}" aria-label="Renommer « ${esc(t.title)} »">${ic('modifier', 'icone--petite')}</button>
          <button type="button" class="bouton bouton--discret bouton--icone bouton--petit" data-act="move-track" data-focus-id="deplacer-${t.id}" aria-label="Ranger « ${esc(t.title)} » dans un dossier">${ic('dossier', 'icone--petite')}</button>
          <button type="button" class="bouton bouton--discret bouton--icone bouton--petit" data-act="delete-track" data-focus-id="supprimer-${t.id}" aria-label="Supprimer « ${esc(t.title)} »…">${ic('supprimer', 'icone--petite')}</button>
        </span>
      </li>`;
  }

  function folderHtml({ id, name, tracks, isRoot, forceOpen }) {
    const open = forceOpen || isRoot || openFolders.has(id);
    const label = isRoot ? 'Sans dossier' : name;
    const bodyId = `musique-dossier-${isRoot ? 'racine' : id}`;
    const toggle = isRoot
      ? `<span class="musique-dossier__bascule musique-dossier__bascule--racine"><span class="musique-dossier__nom">Sans dossier</span><span class="musique-dossier__compte chiffres">${tracks.length}</span></span>`
      : `<button type="button" class="musique-dossier__bascule" data-act="toggle-folder" data-focus-id="dossier-${id}" aria-expanded="${open}" aria-controls="${bodyId}">
          ${ic('chevron', 'icone--petite')}<span class="musique-dossier__nom" title="${esc(name)}">${esc(name)}</span><span class="musique-dossier__compte chiffres"><span class="lecteur-seul">, </span>${pluriel(tracks.length, 'musique')}</span>
        </button>`;
    return `
      <div class="musique-dossier" data-folder="${isRoot ? '' : id}">
        <div class="musique-dossier__tete" data-drop="${isRoot ? '' : id}">
          ${toggle}
          <span class="musique-dossier__actions">
            <button type="button" class="bouton bouton--discret bouton--icone bouton--petit" data-act="random-folder" data-focus-id="hasard-${isRoot ? 'racine' : id}" data-exige="seance" data-explication="expl-musique" aria-label="Jouer « ${esc(label)} » au hasard pour tous"${tracks.length ? '' : ' disabled'}>${ic('aleatoire', 'icone--petite')}</button>
            ${isRoot ? '' : `
            <button type="button" class="bouton bouton--discret bouton--icone bouton--petit" data-act="rename-folder" data-focus-id="renommer-dossier-${id}" aria-label="Renommer le dossier « ${esc(name)} »">${ic('modifier', 'icone--petite')}</button>
            <button type="button" class="bouton bouton--discret bouton--icone bouton--petit" data-act="delete-folder" data-focus-id="supprimer-dossier-${id}" aria-label="Supprimer le dossier « ${esc(name)} »…">${ic('supprimer', 'icone--petite')}</button>`}
          </span>
        </div>
        ${open ? `<ul class="liste musique-dossier__corps" id="${bodyId}">${tracks.length ? tracks.map(trackHtml).join('') : '<li class="musique-dossier__vide">Vide : glissez des musiques sur le nom du dossier.</li>'}</ul>` : ''}
      </div>`;
  }

  function render() {
    const root = $('music-library');
    if (libraryError) {
      root.innerHTML = `<div class="etat-vide"><span class="etat-vide__titre">Bibliothèque indisponible.</span><span>${esc(libraryError)}</span><button type="button" class="bouton bouton--petit" data-act="reload">${ic('recharger', 'icone--petite')}Réessayer</button></div>`;
      return;
    }
    const q = ($('music-search').value || '').trim().toLowerCase();
    const matches = (t) => !q || t.title.toLowerCase().includes(q);

    if (!library.tracks.length && !library.folders.length) {
      root.innerHTML = `<div class="etat-vide">
        <span class="etat-vide__titre">Votre bibliothèque est vide.</span>
        <span>Ajoutez des pistes depuis YouTube (vidéo ou playlist) ou depuis vos fichiers, puis rangez-les dans des dossiers par ambiance : épique, triste, taverne… Elle vous suit dans toutes vos aventures.</span>
      </div>`;
      return;
    }

    const groups = library.folders.map(f => ({ id: f.id, name: f.name, tracks: library.tracks.filter(t => t.folder === f.id && matches(t)) }));
    const rootTracks = library.tracks.filter(t => !t.folder && matches(t));
    const parts = groups
      .filter(g => !q || g.tracks.length)
      .map(g => folderHtml({ ...g, forceOpen: !!q }));
    if (rootTracks.length || !q) parts.push(folderHtml({ id: '', name: '', tracks: rootTracks, isRoot: true }));
    root.innerHTML = parts.join('') || `<div class="etat-vide"><span>Aucune musique ne correspond à « ${esc(q)} ».</span></div>`;
    majDisponibilite();
  }

  // Redessine sans perdre le focus clavier (preserverFocus suit les data-focus-id)
  function rerender() { preserverFocus(render); }

  // ─── Actions (délégation d'événements) ─────────────
  function requireLive() {
    if (gmState && gmState.isLive) return true;
    showToast('Ouvrez la séance pour lancer une musique.', 'info', 'musique');
    return false;
  }

  function persistOpenFolders() {
    localStorage.setItem(OPEN_FOLDERS_KEY, JSON.stringify([...openFolders]));
  }

  function startInlineRename(container, selector, currentValue, label, onSave) {
    const el = container.querySelector(selector);
    if (!el) return;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'champ champ--petit musique-renommer';
    input.value = currentValue;
    input.maxLength = 120;
    input.setAttribute('aria-label', label);
    el.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      if (save && value && value !== currentValue) {
        try { await onSave(value); showToast('Renommé.', 'success'); } catch (e) { showToast(e.message, 'error'); }
      }
      await loadLibrary();
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') { ev.preventDefault(); finish(true); }
      // Échap annule le renommage sans fermer le tiroir
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (ev) => ev.stopPropagation());
  }

  function showMoveSelect(trackEl, track) {
    const wrap = document.createElement('span');
    wrap.className = 'selecteur musique-deplacer';
    const select = document.createElement('select');
    select.className = 'champ champ--petit';
    select.setAttribute('aria-label', `Dossier de « ${track.title} »`);
    select.innerHTML = '<option value="">Sans dossier</option>' + library.folders.map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join('');
    select.value = track.folder || '';
    wrap.appendChild(select);
    trackEl.querySelector('.musique-piste__actions').replaceChildren(wrap);
    select.focus();
    select.addEventListener('change', async () => {
      try { await api('PUT', `/api/music/tracks/${track.id}`, { folder: select.value || null }); }
      catch (e) { showToast(e.message, 'error'); }
      if (select.value) { openFolders.add(select.value); persistOpenFolders(); }
      await loadLibrary();
    });
    select.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); rerender(); } });
    select.addEventListener('blur', () => setTimeout(rerender, 150));
  }

  $('music-library').addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-act]');
    if (!btn || btn.disabled) return;
    const act = btn.dataset.act;
    const trackEl = btn.closest('[data-track]');
    const folderEl = btn.closest('[data-folder]');
    const track = trackEl ? library.tracks.find(t => t.id === trackEl.dataset.track) : null;
    const folderId = folderEl ? folderEl.dataset.folder : '';
    const folder = folderId ? library.folders.find(f => f.id === folderId) : null;

    if (act === 'reload') {
      loadLibrary();
    } else if (act === 'play' && track) {
      if (!requireLive()) return;
      consecutiveErrors = 0;
      socket.emit('adv:gm:music:play', { roleplayId, trackId: track.id });
    } else if (act === 'toggle-folder' && folder) {
      if (openFolders.has(folder.id)) openFolders.delete(folder.id); else openFolders.add(folder.id);
      persistOpenFolders();
      rerender();
    } else if (act === 'random-folder') {
      if (!requireLive()) return;
      consecutiveErrors = 0;
      socket.emit('adv:gm:music:playFolder', { roleplayId, folderId: folderId || null });
    } else if (act === 'rename-track' && track) {
      startInlineRename(trackEl, '.musique-piste__lancer', track.title, `Nouveau nom de « ${track.title} »`,
        (title) => api('PUT', `/api/music/tracks/${track.id}`, { title }));
    } else if (act === 'rename-folder' && folder) {
      startInlineRename(folderEl, '.musique-dossier__bascule', folder.name, `Nouveau nom du dossier « ${folder.name} »`,
        (name) => api('PUT', `/api/music/folders/${folder.id}`, { name }));
    } else if (act === 'move-track' && track) {
      showMoveSelect(trackEl, track);
    } else if (act === 'delete-track' && track) {
      demanderConfirmation({
        titre: `Supprimer « ${track.title} » ?`,
        texte: 'La musique est retirée de votre bibliothèque, pour toutes vos aventures. Si elle joue en ce moment, elle va jusqu\'au bout.',
        action: 'Supprimer la musique',
        danger: true,
        surConfirmation: async () => {
          try { await api('DELETE', `/api/music/tracks/${track.id}`); showToast('Musique supprimée.', 'success'); } catch (e) { showToast(e.message, 'error'); }
          await loadLibrary();
        }
      });
    } else if (act === 'delete-folder' && folder) {
      // Supprimer un dossier ne supprime jamais ses musiques : elles retournent dans « Sans dossier ».
      const count = library.tracks.filter(t => t.folder === folder.id).length;
      demanderConfirmation({
        titre: `Supprimer le dossier « ${folder.name} » ?`,
        texte: count
          ? `Ses ${pluriel(count, 'musique')} ${count > 1 ? 'sont conservées' : 'est conservée'} dans « Sans dossier ».`
          : 'Le dossier est vide.',
        action: 'Supprimer le dossier',
        danger: true,
        surConfirmation: async () => {
          try { await api('DELETE', `/api/music/folders/${folder.id}`); } catch (e) { showToast(e.message, 'error'); }
          openFolders.delete(folder.id);
          persistOpenFolders();
          await loadLibrary();
        }
      });
    }
  });

  // ─── Glisser-déposer : ranger une musique dans un dossier ───
  $('music-library').addEventListener('dragstart', (ev) => {
    const el = ev.target.closest && ev.target.closest('[data-track]');
    if (!el) return;
    dragTrackId = el.dataset.track;
    ev.dataTransfer.effectAllowed = 'move';
    ev.dataTransfer.setData('text/plain', dragTrackId);
  });
  $('music-library').addEventListener('dragend', () => {
    dragTrackId = null;
    document.querySelectorAll('.musique-dossier__tete.est-cible').forEach(el => el.classList.remove('est-cible'));
  });
  $('music-library').addEventListener('dragover', (ev) => {
    const head = ev.target.closest && ev.target.closest('[data-drop]');
    if (!head || !dragTrackId) return;
    ev.preventDefault();
    head.classList.add('est-cible');
  });
  $('music-library').addEventListener('dragleave', (ev) => {
    const head = ev.target.closest && ev.target.closest('[data-drop]');
    if (head && !head.contains(ev.relatedTarget)) head.classList.remove('est-cible');
  });
  $('music-library').addEventListener('drop', async (ev) => {
    const head = ev.target.closest && ev.target.closest('[data-drop]');
    if (!head || !dragTrackId) return;
    ev.preventDefault();
    const trackId = dragTrackId;
    dragTrackId = null;
    try { await api('PUT', `/api/music/tracks/${trackId}`, { folder: head.dataset.drop || null }); }
    catch (e) { showToast(e.message, 'error'); }
    if (head.dataset.drop) { openFolders.add(head.dataset.drop); persistOpenFolders(); }
    await loadLibrary();
  });

  $('music-search').addEventListener('input', render);

  // ─── Création de dossier (modale) ──────────────────
  function createFolder() {
    $('music-folder-name').value = '';
    ouvrirModale($('music-folder-modal'), $('music-folder-name'));
  }

  $('music-folder-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const name = $('music-folder-name').value.trim();
    if (!name) return;
    const submit = ev.submitter || $('music-folder-form').querySelector('[type="submit"]');
    submit.setAttribute('aria-busy', 'true');
    try {
      const folder = await api('POST', '/api/music/folders', { name });
      openFolders.add(folder.id);
      persistOpenFolders();
      fermerModale($('music-folder-modal'));
      showToast(`Dossier « ${name} » créé.`, 'success');
      await loadLibrary();
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      submit.removeAttribute('aria-busy');
    }
  });

  // ─── Modale d'import ───────────────────────────────
  function folderOptions(selected) {
    return '<option value="">Sans dossier</option>' + library.folders.map(f => `<option value="${f.id}"${f.id === selected ? ' selected' : ''}>${esc(f.name)}</option>`).join('');
  }

  function openImport(tab) {
    $('import-yt-folder').innerHTML = folderOptions('');
    $('import-file-folder').innerHTML = folderOptions('');
    $('import-yt-url').value = '';
    $('import-yt-playlist').checked = false; // par défaut : la vidéo seule, jamais une playlist entière par mégarde
    $('import-yt-newfolder').checked = true;
    $('import-file-input').value = '';
    setImportTab(tab || 'youtube');
    onYoutubeUrlInput();
    ouvrirModale($('music-import-modal'), importTab === 'youtube' ? $('import-yt-url') : $('import-file-input'));
  }

  function setImportTab(tab) {
    importTab = tab;
    document.querySelectorAll('#music-import-modal [data-import-tab]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.importTab === tab)));
    $('import-pane-youtube').hidden = tab !== 'youtube';
    $('import-pane-file').hidden = tab !== 'file';
    $('import-yt-submit').hidden = tab !== 'youtube';
    $('import-file-submit').hidden = tab !== 'file';
  }

  function closeImport() { fermerModale($('music-import-modal')); }

  function updateYoutubeHint() {
    const hint = $('import-yt-no-api');
    if (hint) hint.hidden = !!library.youtube.playlistImport;
  }

  // Détecte ce que contient le lien collé, pour n'afficher que les options utiles
  function onYoutubeUrlInput() {
    const raw = $('import-yt-url').value.trim();
    let hasVideo = false, hasList = false;
    try {
      const u = new URL(raw);
      hasList = !!u.searchParams.get('list');
      hasVideo = !!u.searchParams.get('v') || /(^|\.)youtu\.be$/.test(u.hostname) || /^\/(shorts|embed|live)\//.test(u.pathname);
    } catch { /* lien en cours de saisie */ }
    $('import-yt-both').hidden = !(hasVideo && hasList);
    $('import-yt-newfolder-row').hidden = !(hasList && (!hasVideo || $('import-yt-playlist').checked));
    $('import-yt-playlist-hint').hidden = !(hasList && !library.youtube.playlistImport);
  }

  async function submitYoutube() {
    const url = $('import-yt-url').value.trim();
    if (!url) { showToast('Collez un lien YouTube.', 'error'); $('import-yt-url').focus(); return; }
    const submit = $('import-yt-submit');
    if (submit.getAttribute('aria-busy') === 'true') return;
    submit.setAttribute('aria-busy', 'true');
    submit.textContent = 'Import en cours…';
    try {
      const result = await api('POST', '/api/music/import/youtube', {
        url,
        folderId: $('import-yt-folder').value || null,
        importPlaylist: $('import-yt-playlist').checked,
        newFolder: $('import-yt-newfolder').checked
      });
      const n = result.added.length;
      let msg = n ? `${pluriel(n, 'musique')} ajoutée${n > 1 ? 's' : ''}` : 'Rien de nouveau à ajouter';
      if (result.skipped) msg += ` (${result.skipped} déjà présente${result.skipped > 1 ? 's' : ''})`;
      if (result.truncated) msg += ', playlist limitée aux 200 premières vidéos';
      showToast(`${msg}.`, n ? 'success' : 'info');
      if (result.folder) { openFolders.add(result.folder.id); persistOpenFolders(); }
      closeImport();
      await loadLibrary();
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      submit.removeAttribute('aria-busy');
      submit.textContent = 'Importer';
    }
  }

  async function submitFiles() {
    const files = [...$('import-file-input').files];
    if (!files.length) { showToast('Choisissez au moins un fichier.', 'error'); $('import-file-input').focus(); return; }
    const folderId = $('import-file-folder').value;
    const submit = $('import-file-submit');
    if (submit.getAttribute('aria-busy') === 'true') return;
    submit.setAttribute('aria-busy', 'true');
    let ok = 0;
    for (let i = 0; i < files.length; i++) {
      submit.textContent = `Envoi ${i + 1} sur ${files.length}…`;
      const form = new FormData();
      if (folderId) form.append('folderId', folderId);
      form.append('file', files[i]);
      try {
        const res = await fetch('/api/music/import/file', { method: 'POST', body: form });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`${files[i].name} : ${data.error || 'échec de l\'envoi'}`);
        ok++;
      } catch (e) { showToast(e.message, 'error'); }
    }
    submit.removeAttribute('aria-busy');
    submit.textContent = 'Importer';
    if (ok) showToast(`${pluriel(ok, 'fichier')} ajouté${ok > 1 ? 's' : ''}.`, 'success');
    closeImport();
    await loadLibrary();
  }

  // ─── Lecteur audio du MJ + synchronisation avec le serveur ───
  const sync = createMusicSync(audio, {
    onState: (state) => {
      // Le serveur renvoie l'état de lecture à chaque événement de la séance : on ne redessine la liste
      // que si la piste ou le statut a changé, et jamais pendant qu'on saisit un nom (ça le détruirait).
      const changed = !musicState || musicState.status !== state.status || musicState.track?.id !== state.track?.id || musicState.loading !== state.loading;
      musicState = state;
      renderPlayer();
      if (!changed) return;
      const editing = document.activeElement && document.activeElement.closest && document.activeElement.closest('#music-library input, #music-library select');
      if (!editing) rerender();
      if (typeof window.onMusiqueChange === 'function') window.onMusiqueChange(state);
    },
    onMetadata: (duration, trackId) => {
      // Durée découverte à la lecture (fichiers uploadés, vidéos importées une à une) : on la mémorise.
      const known = library.tracks.find(t => t.id === trackId);
      if (known && !known.duration && Number.isFinite(duration) && duration > 0) {
        known.duration = Math.round(duration);
        socket.emit('adv:gm:music:duration', { roleplayId, trackId, duration });
      }
      consecutiveErrors = 0;
    },
    onBlocked: () => showToast('Le navigateur bloque le son : appuyez sur Lecture dans le tiroir Musique.', 'info', 'musique'),
    onError: () => {
      consecutiveErrors++;
      showToast('Cette musique n\'a pas pu être lue.', 'error');
      // Une piste morte au milieu d'un dossier ne doit pas figer l'ambiance : on passe à la suivante,
      // mais on s'arrête après quelques échecs d'affilée (ex : YouTube indisponible).
      if (consecutiveErrors < MAX_CONSECUTIVE_ERRORS && musicState && musicState.queueLength > 1) socket.emit('adv:gm:music:next', { roleplayId });
      else if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) socket.emit('adv:gm:music:stop', { roleplayId });
    }
  });

  // Lecteur de ce navigateur, fichier (<audio>) ou YouTube (lecteur intégré) : même interface (music-sync.js).
  const media = sync.media;
  media.volume = Number(localStorage.getItem(VOLUME_KEY) ?? 0.7);

  // C'est le MJ qui signale la fin de piste au serveur (qui passe alors à la suivante pour tout le monde).
  media.addEventListener('ended', () => {
    const id = sync.getLoadedTrackId();
    if (id) socket.emit('adv:gm:music:ended', { roleplayId, trackId: id });
  });

  media.addEventListener('timeupdate', () => {
    if (seeking) return;
    const duration = media.duration || musicState?.track?.duration || 0;
    const t = media.currentTime;
    $('mp-time').textContent = fmt(t);
    $('mp-duration').textContent = duration ? fmt(duration) : '--:--';
    const seek = $('mp-seek');
    seek.max = duration || 100;
    seek.value = t;
    seek.setAttribute('aria-valuetext', `${fmt(t)} sur ${duration ? fmt(duration) : 'durée inconnue'}`);
  });

  // ─── Mini-lecteur ──────────────────────────────────
  function renderPlayer() {
    const s = musicState;
    const active = isActive(s);
    $('mp-title').textContent = active ? s.track.title : 'Aucune musique en cours';
    $('mp-title').title = active ? s.track.title : '';
    $('mp-sub').textContent = active
      ? `${s.source?.folderName ? `${s.source.folderName}, ` : ''}${s.index + 1} sur ${s.queueLength}${s.shuffle ? ', aléatoire' : ''}${s.status === 'paused' ? ', en pause' : ''}`
      : 'Choisissez une musique, ou un dossier au hasard.';
    const playing = !!(s && s.status === 'playing');
    setIcon($('mp-play'), playing ? 'pause' : 'lecture');
    $('mp-play').setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
    $('mp-shuffle').setAttribute('aria-pressed', String(!!(s && s.shuffle)));
    const loop = s ? s.loop : 'off';
    setIcon($('mp-loop'), loop === 'one' ? 'boucle-une' : 'boucle');
    $('mp-loop').setAttribute('aria-pressed', String(loop !== 'off'));
    $('mp-loop').setAttribute('aria-label', { off: 'Boucle : désactivée', all: 'Boucle : tout le dossier', one: 'Boucle : cette musique' }[loop]);
    $('music-player').classList.toggle('est-inactif', !active);
    if (!active) {
      $('mp-time').textContent = '0:00';
      $('mp-duration').textContent = '--:--';
      $('mp-seek').value = 0;
      $('mp-seek').removeAttribute('aria-valuetext');
    }
  }

  $('mp-play').addEventListener('click', () => {
    const s = musicState;
    if (!isActive(s)) return showToast('Choisissez d\'abord une musique dans la bibliothèque.', 'info', 'musique');
    if (!requireLive()) return;
    // Un clic ici est aussi le geste qui débloque l'autoplay du navigateur.
    if (s.status === 'playing') socket.emit('adv:gm:music:pause', { roleplayId });
    else { socket.emit('adv:gm:music:resume', { roleplayId }); sync.retry(); }
  });
  $('mp-next').addEventListener('click', () => socket.emit('adv:gm:music:next', { roleplayId }));
  $('mp-prev').addEventListener('click', () => socket.emit('adv:gm:music:prev', { roleplayId }));
  $('mp-stop').addEventListener('click', () => socket.emit('adv:gm:music:stop', { roleplayId }));
  $('mp-shuffle').addEventListener('click', () => socket.emit('adv:gm:music:setShuffle', { roleplayId, shuffle: !(musicState && musicState.shuffle) }));
  $('mp-loop').addEventListener('click', () => {
    const next = { off: 'all', all: 'one', one: 'off' }[(musicState && musicState.loop) || 'off'];
    socket.emit('adv:gm:music:setLoop', { roleplayId, mode: next });
  });

  const seekEl = $('mp-seek');
  seekEl.addEventListener('input', () => { seeking = true; $('mp-time').textContent = fmt(seekEl.value); });
  seekEl.addEventListener('change', () => {
    seeking = false;
    socket.emit('adv:gm:music:seek', { roleplayId, position: Number(seekEl.value) });
  });

  const volumeEl = $('mp-volume');
  volumeEl.value = media.volume;
  volumeEl.addEventListener('input', () => {
    media.volume = Number(volumeEl.value);
    localStorage.setItem(VOLUME_KEY, String(media.volume));
    if (media.muted && media.volume > 0) media.muted = false;
    majMuet();
  });

  // Muet : local au MJ (n'affecte pas la table), icône haut-parleur barrée d'une croix quand coupé
  const muteEl = $('mp-mute');
  function majMuet() {
    const muet = media.muted || media.volume === 0;
    muteEl.setAttribute('aria-pressed', String(media.muted));
    muteEl.setAttribute('aria-label', media.muted ? 'Rétablir le son pour vous' : 'Couper le son pour vous');
    setIcon(muteEl, muet ? 'muet' : 'volume');
  }
  muteEl.addEventListener('click', () => { media.muted = !media.muted; majMuet(); });
  majMuet();

  // ─── Intégration avec la page ──────────────────────
  socket.on('adv:music:state', (state) => sync.apply(state));

  document.querySelectorAll('#music-import-modal [data-import-tab]').forEach(b => b.addEventListener('click', () => setImportTab(b.dataset.importTab)));
  $('import-yt-url').addEventListener('input', onYoutubeUrlInput);
  $('import-yt-playlist').addEventListener('change', onYoutubeUrlInput);
  $('import-yt-url').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); submitYoutube(); } });
  $('import-yt-submit').addEventListener('click', submitYoutube);
  $('import-file-submit').addEventListener('click', submitFiles);

  // Exposé pour les attributs onclick du HTML et pour adventure-gm.html
  window.musicUI = {
    openImport, closeImport, createFolder,
    getState: () => musicState,
    // appelé à chaque 'adv:gm:state' : état de lecture initial (reconnexion, rechargement de page)
    onGmState: (state) => { if (state && state.music) sync.apply(state.music); },
    playLegacy: (mediaId) => { if (requireLive()) socket.emit('adv:gm:playMusic', { roleplayId, mediaId }); }
  };

  renderPlayer();
  loadLibrary();
})();
