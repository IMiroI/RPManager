// ============================================
// music-gm.js — Onglet Musique du MJ : bibliothèque (dossiers, renommage, imports) + mini-lecteur.
// Dépend des globales de adventure-gm.html : socket, roleplayId, gmState, esc(), showToast()
// et de music-sync.js (createMusicSync).
// ============================================
(function () {
  const $ = (id) => document.getElementById(id);
  const VOLUME_KEY = 'rolemaster.music.volume';
  const OPEN_FOLDERS_KEY = 'rolemaster.music.openFolders';
  const MAX_CONSECUTIVE_ERRORS = 3;

  let library = { folders: [], tracks: [], limits: {}, youtube: { playlistImport: false } };
  let musicState = null;
  let consecutiveErrors = 0;
  let openFolders = new Set(JSON.parse(localStorage.getItem(OPEN_FOLDERS_KEY) || '[]'));
  let dragTrackId = null;
  let seeking = false;

  const audio = $('gm-stage-audio');
  audio.volume = Number(localStorage.getItem(VOLUME_KEY) ?? 0.7);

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

  const sourceLabel = (t) => (t.source === 'youtube' ? '▶ YouTube' : '🎧 Fichier');

  // ─── Chargement de la bibliothèque ─────────────────
  async function loadLibrary() {
    try {
      library = await api('GET', '/api/music/library');
      render();
      updateYoutubeHint();
    } catch (e) {
      $('music-library').innerHTML = `<p class="text-muted text-sm">Impossible de charger la bibliothèque (${esc(e.message)}).</p>`;
    }
  }

  // ─── Rendu de la bibliothèque ──────────────────────
  function trackHtml(t) {
    const playing = musicState && musicState.track && musicState.track.id === t.id && musicState.status !== 'stopped';
    return `
      <div class="music-track${playing ? ' playing' : ''}" draggable="true" data-track="${t.id}">
        <button class="music-icon-btn" data-act="play" title="Lire">${playing && musicState.status === 'playing' ? '🔊' : '▶'}</button>
        <div class="music-track-info" data-act="play">
          <div class="music-track-title" title="${esc(t.title)}">${esc(t.title)}</div>
          <div class="music-track-meta">${sourceLabel(t)}${t.duration ? ` · ${fmt(t.duration)}` : ''}</div>
        </div>
        <div class="music-track-actions">
          <button class="music-icon-btn" data-act="rename-track" title="Renommer">✏</button>
          <button class="music-icon-btn" data-act="move-track" title="Déplacer dans un dossier">📁</button>
          <button class="music-icon-btn danger" data-act="delete-track" title="Supprimer">🗑</button>
        </div>
      </div>`;
  }

  function folderHtml({ id, name, tracks, isRoot, forceOpen }) {
    const open = forceOpen || isRoot || openFolders.has(id);
    const dropAttr = `data-drop="${isRoot ? '' : id}"`;
    return `
      <div class="music-folder" data-folder="${isRoot ? '' : id}">
        <div class="music-folder-head" ${dropAttr}>
          ${isRoot ? '' : `<button class="music-icon-btn" data-act="toggle-folder" title="${open ? 'Replier' : 'Déplier'}">${open ? '▾' : '▸'}</button>`}
          <span class="music-folder-name" ${isRoot ? '' : 'data-act="toggle-folder"'}>${isRoot ? 'Sans dossier' : esc(name)}</span>
          <span class="music-count">${tracks.length}</span>
          <button class="music-icon-btn" data-act="random-folder" title="Jouer au hasard dans ce dossier"${tracks.length ? '' : ' disabled'}>🎲</button>
          ${isRoot ? '' : `<button class="music-icon-btn" data-act="rename-folder" title="Renommer le dossier">✏</button>
          <button class="music-icon-btn danger" data-act="delete-folder" title="Supprimer le dossier">🗑</button>`}
        </div>
        ${open ? `<div class="music-folder-body">${tracks.length ? tracks.map(trackHtml).join('') : '<p class="text-muted text-sm music-empty">Vide — glissez des musiques ici.</p>'}</div>` : ''}
      </div>`;
  }

  function render() {
    const root = $('music-library');
    const q = ($('music-search').value || '').trim().toLowerCase();
    const matches = (t) => !q || t.title.toLowerCase().includes(q);

    const groups = library.folders.map(f => ({ id: f.id, name: f.name, tracks: library.tracks.filter(t => t.folder === f.id && matches(t)) }));
    const rootTracks = library.tracks.filter(t => !t.folder && matches(t));

    if (!library.tracks.length && !library.folders.length) {
      root.innerHTML = `<div class="music-welcome">
        <p>Votre bibliothèque est vide.</p>
        <p class="text-muted text-sm">Ajoutez des pistes depuis YouTube (vidéo ou playlist) ou depuis vos fichiers avec « + Piste », puis rangez-les dans des dossiers par ambiance : <em>épique</em>, <em>triste</em>, <em>taverne</em>…<br>Elle est conservée pour toutes vos aventures.</p>
      </div>`;
      return;
    }

    const parts = groups
      .filter(g => !q || g.tracks.length)
      .map(g => folderHtml({ ...g, forceOpen: !!q }));
    if (rootTracks.length || !q) parts.push(folderHtml({ id: '', name: '', tracks: rootTracks, isRoot: true }));
    root.innerHTML = parts.join('') || '<p class="text-muted text-sm">Aucune musique ne correspond.</p>';
  }

  // ─── Actions (délégation d'événements) ─────────────
  function requireLive() {
    if (gmState && gmState.isLive) return true;
    showToast('Ouvrez la séance pour lancer une musique.', 'info');
    return false;
  }

  function persistOpenFolders() {
    localStorage.setItem(OPEN_FOLDERS_KEY, JSON.stringify([...openFolders]));
  }

  function startInlineRename(container, selector, currentValue, onSave) {
    const el = container.querySelector(selector);
    if (!el) return;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'form-input music-rename-input';
    input.value = currentValue;
    input.maxLength = 120;
    el.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    const finish = async (save) => {
      if (done) return;
      done = true;
      const value = input.value.trim();
      if (save && value && value !== currentValue) {
        try { await onSave(value); } catch (e) { showToast(e.message, 'error'); }
      }
      await loadLibrary();
    };
    input.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter') finish(true);
      if (ev.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
    input.addEventListener('click', (ev) => ev.stopPropagation());
  }

  function showMoveSelect(trackEl, track) {
    const select = document.createElement('select');
    select.className = 'form-input music-move-select';
    select.innerHTML = `<option value="">Sans dossier</option>` + library.folders.map(f => `<option value="${f.id}">${esc(f.name)}</option>`).join('');
    select.value = track.folder || '';
    const actions = trackEl.querySelector('.music-track-actions');
    actions.replaceChildren(select);
    select.focus();
    select.addEventListener('change', async () => {
      try { await api('PUT', `/api/music/tracks/${track.id}`, { folder: select.value || null }); }
      catch (e) { showToast(e.message, 'error'); }
      await loadLibrary();
    });
    select.addEventListener('blur', () => setTimeout(render, 150));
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

    if (act === 'play' && track) {
      if (!requireLive()) return;
      consecutiveErrors = 0;
      socket.emit('adv:gm:music:play', { roleplayId, trackId: track.id });
    } else if (act === 'toggle-folder' && folder) {
      if (openFolders.has(folder.id)) openFolders.delete(folder.id); else openFolders.add(folder.id);
      persistOpenFolders();
      render();
    } else if (act === 'random-folder') {
      if (!requireLive()) return;
      consecutiveErrors = 0;
      socket.emit('adv:gm:music:playFolder', { roleplayId, folderId: folderId || null });
    } else if (act === 'rename-track' && track) {
      startInlineRename(trackEl, '.music-track-title', track.title, (title) => api('PUT', `/api/music/tracks/${track.id}`, { title }));
    } else if (act === 'rename-folder' && folder) {
      startInlineRename(folderEl, '.music-folder-name', folder.name, (name) => api('PUT', `/api/music/folders/${folder.id}`, { name }));
    } else if (act === 'move-track' && track) {
      showMoveSelect(trackEl, track);
    } else if (act === 'delete-track' && track) {
      if (!confirm(`Supprimer « ${track.title} » de votre bibliothèque ?`)) return;
      try { await api('DELETE', `/api/music/tracks/${track.id}`); } catch (e) { showToast(e.message, 'error'); }
      await loadLibrary();
    } else if (act === 'delete-folder' && folder) {
      // Supprimer un dossier ne supprime jamais ses musiques : elles retournent dans « Sans dossier ».
      const count = library.tracks.filter(t => t.folder === folder.id).length;
      const detail = count ? `\nSes ${count} musique${count > 1 ? 's' : ''} ser${count > 1 ? 'ont' : 'a'} conservée${count > 1 ? 's' : ''} dans « Sans dossier ».` : '';
      if (!confirm(`Supprimer le dossier « ${folder.name} » ?${detail}`)) return;
      try { await api('DELETE', `/api/music/folders/${folder.id}`); } catch (e) { showToast(e.message, 'error'); }
      openFolders.delete(folder.id);
      await loadLibrary();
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
    document.querySelectorAll('.music-folder-head.drop-target').forEach(el => el.classList.remove('drop-target'));
  });
  $('music-library').addEventListener('dragover', (ev) => {
    const head = ev.target.closest && ev.target.closest('[data-drop]');
    if (!head || !dragTrackId) return;
    ev.preventDefault();
    head.classList.add('drop-target');
  });
  $('music-library').addEventListener('dragleave', (ev) => {
    const head = ev.target.closest && ev.target.closest('[data-drop]');
    if (head) head.classList.remove('drop-target');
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

  // ─── Création de dossier ───────────────────────────
  async function createFolder() {
    const name = prompt('Nom du dossier (ex : Épique, Triste, Taverne…)');
    if (!name || !name.trim()) return;
    try {
      const folder = await api('POST', '/api/music/folders', { name });
      openFolders.add(folder.id);
      persistOpenFolders();
      await loadLibrary();
    } catch (e) { showToast(e.message, 'error'); }
  }

  // ─── Modale d'import ───────────────────────────────
  function folderOptions(selected) {
    return `<option value="">Sans dossier</option>` + library.folders.map(f => `<option value="${f.id}"${f.id === selected ? ' selected' : ''}>${esc(f.name)}</option>`).join('');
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
    $('music-import-modal').classList.add('open');
    if ((tab || 'youtube') === 'youtube') $('import-yt-url').focus();
  }

  function setImportTab(tab) {
    document.querySelectorAll('#music-import-modal [data-import-tab]').forEach(b => b.classList.toggle('active', b.dataset.importTab === tab));
    $('import-pane-youtube').style.display = tab === 'youtube' ? '' : 'none';
    $('import-pane-file').style.display = tab === 'file' ? '' : 'none';
  }

  function closeImport() { $('music-import-modal').classList.remove('open'); }

  function updateYoutubeHint() {
    const hint = $('import-yt-no-api');
    if (hint) hint.style.display = library.youtube.playlistImport ? 'none' : '';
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
    $('import-yt-both').style.display = hasVideo && hasList ? '' : 'none';
    $('import-yt-newfolder-row').style.display = hasList && (!hasVideo || $('import-yt-playlist').checked) ? '' : 'none';
    $('import-yt-playlist-hint').style.display = hasList && !library.youtube.playlistImport ? '' : 'none';
  }

  async function submitYoutube() {
    const url = $('import-yt-url').value.trim();
    if (!url) return showToast('Collez un lien YouTube.', 'error');
    const submit = $('import-yt-submit');
    submit.disabled = true;
    submit.textContent = 'Import en cours…';
    try {
      const result = await api('POST', '/api/music/import/youtube', {
        url,
        folderId: $('import-yt-folder').value || null,
        importPlaylist: $('import-yt-playlist').checked,
        newFolder: $('import-yt-newfolder').checked
      });
      const n = result.added.length;
      let msg = n ? `${n} musique${n > 1 ? 's' : ''} ajoutée${n > 1 ? 's' : ''}` : 'Rien de nouveau à ajouter';
      if (result.skipped) msg += ` (${result.skipped} déjà présente${result.skipped > 1 ? 's' : ''})`;
      if (result.truncated) msg += ' — playlist tronquée aux 200 premières vidéos';
      showToast(msg, n ? 'success' : 'info');
      if (result.folder) { openFolders.add(result.folder.id); persistOpenFolders(); }
      closeImport();
      await loadLibrary();
    } catch (e) {
      showToast(e.message, 'error');
    } finally {
      submit.disabled = false;
      submit.textContent = 'Importer';
    }
  }

  async function submitFiles() {
    const files = [...$('import-file-input').files];
    if (!files.length) return showToast('Choisissez au moins un fichier.', 'error');
    const folderId = $('import-file-folder').value;
    const submit = $('import-file-submit');
    submit.disabled = true;
    let ok = 0;
    for (let i = 0; i < files.length; i++) {
      submit.textContent = `Envoi ${i + 1}/${files.length}…`;
      const form = new FormData();
      if (folderId) form.append('folderId', folderId);
      form.append('file', files[i]);
      try {
        const res = await fetch('/api/music/import/file', { method: 'POST', body: form });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(`${files[i].name} : ${data.error || 'échec'}`);
        ok++;
      } catch (e) { showToast(e.message, 'error'); }
    }
    submit.disabled = false;
    submit.textContent = 'Importer';
    if (ok) showToast(`${ok} fichier${ok > 1 ? 's' : ''} ajouté${ok > 1 ? 's' : ''}`, 'success');
    closeImport();
    await loadLibrary();
  }

  // ─── Lecteur audio du MJ + synchronisation avec le serveur ───
  const sync = createMusicSync(audio, {
    onState: (state) => {
      // Le serveur renvoie l'état de lecture à chaque événement de la séance : on ne redessine la liste
      // que si la piste ou le statut a changé, et jamais pendant qu'on saisit un nom (ça le détruirait).
      const changed = !musicState || musicState.status !== state.status || musicState.track?.id !== state.track?.id;
      musicState = state;
      renderPlayer();
      const editing = document.activeElement && document.activeElement.closest && document.activeElement.closest('#music-library');
      if (changed && !editing) render();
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
    onBlocked: () => showToast('Le navigateur bloque le son : cliquez sur ▶ dans le lecteur.', 'info'),
    onError: (err, trackId) => {
      consecutiveErrors++;
      showToast('Cette musique n\'a pas pu être lue.', 'error');
      // Une piste morte au milieu d'un dossier ne doit pas figer l'ambiance : on passe à la suivante,
      // mais on s'arrête après quelques échecs d'affilée (ex : YouTube indisponible).
      if (consecutiveErrors < MAX_CONSECUTIVE_ERRORS && musicState && musicState.queueLength > 1) socket.emit('adv:gm:music:next', { roleplayId });
      else if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) socket.emit('adv:gm:music:stop', { roleplayId });
    }
  });

  audio.addEventListener('ended', () => {
    const id = sync.getLoadedTrackId();
    if (id) socket.emit('adv:gm:music:ended', { roleplayId, trackId: id });
  });

  audio.addEventListener('timeupdate', () => {
    if (seeking) return;
    const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (musicState?.track?.duration || 0);
    $('mp-time').textContent = fmt(audio.currentTime);
    $('mp-duration').textContent = duration ? fmt(duration) : '--:--';
    const seek = $('mp-seek');
    seek.max = duration || 100;
    seek.value = audio.currentTime;
  });

  // ─── Mini-lecteur ──────────────────────────────────
  function renderPlayer() {
    const s = musicState;
    const active = s && s.track && s.status !== 'stopped';
    $('mp-title').textContent = active ? s.track.title : 'Aucune musique en cours';
    $('mp-sub').textContent = active && s.loading
      ? '⏳ Préparation de la vidéo… (quelques secondes la première fois)'
      : active
      ? `${s.source?.folderName ? `${s.source.folderName} · ` : ''}${s.index + 1}/${s.queueLength}${s.shuffle ? ' · aléatoire' : ''}`
      : 'Choisissez une musique ou 🎲 un dossier';
    $('mp-play').textContent = s && s.status === 'playing' ? '⏸' : '▶';
    $('mp-shuffle').classList.toggle('on', !!(s && s.shuffle));
    const loop = s ? s.loop : 'off';
    $('mp-loop').textContent = loop === 'one' ? '🔂' : '🔁';
    $('mp-loop').classList.toggle('on', loop !== 'off');
    $('mp-loop').title = { off: 'Boucle : désactivée', all: 'Boucle : tout le dossier', one: 'Boucle : cette musique' }[loop];
    $('music-player').classList.toggle('idle', !active);
    if (!active) {
      $('mp-time').textContent = '0:00';
      $('mp-duration').textContent = '--:--';
      $('mp-seek').value = 0;
    }
  }

  $('mp-play').addEventListener('click', () => {
    const s = musicState;
    if (!s || s.status === 'stopped') return showToast('Choisissez d\'abord une musique dans la liste.', 'info');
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
  volumeEl.value = audio.volume;
  volumeEl.addEventListener('input', () => {
    audio.volume = Number(volumeEl.value);
    localStorage.setItem(VOLUME_KEY, String(audio.volume));
  });

  // ─── Intégration avec la page ──────────────────────
  socket.on('adv:music:state', (state) => sync.apply(state));

  $('music-import-modal').addEventListener('click', (ev) => { if (ev.target.id === 'music-import-modal') closeImport(); });
  document.querySelectorAll('#music-import-modal [data-import-tab]').forEach(b => b.addEventListener('click', () => setImportTab(b.dataset.importTab)));
  $('import-yt-url').addEventListener('input', onYoutubeUrlInput);
  $('import-yt-playlist').addEventListener('change', onYoutubeUrlInput);
  $('import-yt-url').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') submitYoutube(); });
  $('import-yt-submit').addEventListener('click', submitYoutube);
  $('import-file-submit').addEventListener('click', submitFiles);

  // Exposé pour les attributs onclick du HTML et pour adventure-gm.html
  window.musicUI = {
    openImport, closeImport, createFolder,
    // appelé à chaque 'adv:gm:state' : état de lecture initial (reconnexion, rechargement de page)
    onGmState: (state) => { if (state && state.music) sync.apply(state.music); },
    playLegacy: (mediaId) => { if (requireLive()) socket.emit('adv:gm:playMusic', { roleplayId, mediaId }); }
  };

  renderPlayer();
  loadLibrary();
})();
