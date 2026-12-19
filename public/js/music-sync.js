// ============================================
// music-sync.js — Applique l'état de lecture envoyé par le serveur au lecteur de ce navigateur.
// Partagé par la page MJ et la page joueur : le serveur décide de ce qui joue, ce module ne fait que
// charger la bonne piste, la caler sur la position reçue et lire/mettre en pause.
//
// Deux sources :
//  - fichier envoyé par le MJ : balise <audio> de la page, alimentée par la route d'écoute de l'aventure ;
//  - YouTube : le lecteur intégré officiel de YouTube (API IFrame), dans le navigateur de chaque
//    participant. Rien ne transite par le serveur : YouTube bloque les requêtes venant d'hébergeurs, et
//    c'est le mode de lecture prévu par ses conditions d'utilisation. L'iframe est hors écran (on n'en
//    garde que le son, l'image de la vidéo n'a pas d'intérêt pour l'ambiance d'une table).
//
// Usage : const sync = createMusicSync(audioElement, { onState, onBlocked, onMetadata, onError });
//         sync.apply(state)  // state = { status, track:{id,url,source,youtubeId,...}, position, ... }
//         sync.media         // volume, muted, currentTime, duration + événements 'ended', 'timeupdate',
//                            // 'playing' : la même interface quelle que soit la source.
// ============================================
(function (global) {
  // Écart toléré entre la position du serveur et celle du lecteur avant de recaler : en deçà, on ne
  // touche à rien (un recalage coupe le son). Les latences réseau suffisent à créer quelques secondes d'écart.
  const RESYNC_THRESHOLD_S = 3;
  // Dérive tolérée pendant la lecture avant de recaler sur la position du serveur (contrôle toutes les 3 s).
  // Un recalage de ~1 s coupe un instant le son : en deçà, personne ne remarque le décalage entre MJ et joueurs.
  const DRIFT_TOLERANCE_S = 1.2;
  const DRIFT_CHECK_MS = 3000;
  // Lecture YouTube demandée mais toujours pas lancée après ce délai : le navigateur bloque le son.
  const YT_BLOCKED_AFTER_MS = 2500;
  const YT_TICK_MS = 500;

  // ─── API IFrame de YouTube : chargée une seule fois, à la première piste YouTube ───
  let ytApi = null;
  function loadYoutubeApi() {
    if (global.YT && global.YT.Player) return Promise.resolve(global.YT);
    if (ytApi) return ytApi;
    ytApi = new Promise((resolve, reject) => {
      const previous = global.onYouTubeIframeAPIReady;
      global.onYouTubeIframeAPIReady = () => { if (typeof previous === 'function') previous(); resolve(global.YT); };
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => { ytApi = null; reject(new Error('API YouTube injoignable')); };
      document.head.appendChild(script);
    });
    return ytApi;
  }

  function isYoutube(track) { return !!(track && track.source === 'youtube' && track.youtubeId); }

  function createMusicSync(audio, hooks = {}) {
    let loadedTrackId = null;
    let loadedKind = null; // 'audio' | 'youtube'
    let needSeekOnLoad = false;
    let lastState = null;
    let lastStateAt = 0;
    let lastEpoch = null;
    let volume = 0.7;
    let muted = false;
    const listeners = { ended: new Set(), timeupdate: new Set(), playing: new Set() };
    const emit = (type) => listeners[type].forEach(fn => { try { fn(); } catch (e) { console.error(e); } });

    // ─── Lecteur YouTube (créé à la demande, gardé pour toute la séance) ───
    let yt = null;          // YT.Player
    let ytReady = null;     // Promise résolue quand le lecteur répond
    let ytOk = false;       // onReady reçu : avant, l'objet YT.Player n'a pas encore ses méthodes
    let ytWantPlay = false; // le serveur dit « playing »
    let ytBlockedTimer = null;
    let ytDurationSent = null;

    function ytState() { return ytOk && typeof yt.getPlayerState === 'function' ? yt.getPlayerState() : -1; }
    function ytTime() { return ytOk && typeof yt.getCurrentTime === 'function' ? (yt.getCurrentTime() || 0) : 0; }
    function ytDuration() { return ytOk && typeof yt.getDuration === 'function' ? (yt.getDuration() || 0) : 0; }

    function ensureYoutubePlayer() {
      if (ytReady) return ytReady;
      ytReady = loadYoutubeApi().then((YT) => new Promise((resolve) => {
        const host = document.createElement('div');
        host.className = 'lecteur-youtube';
        host.setAttribute('aria-hidden', 'true');
        const target = document.createElement('div');
        host.appendChild(target);
        document.body.appendChild(host);
        yt = new YT.Player(target, {
          // Mode « confidentialité renforcée » : pas de cookie YouTube tant que la vidéo n'est pas lue.
          host: 'https://www.youtube-nocookie.com',
          width: 200,
          height: 200,
          playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, iv_load_policy: 3, playsinline: 1, rel: 0, origin: location.origin },
          events: {
            onReady: () => {
              ytOk = true;
              const iframe = yt.getIframe && yt.getIframe();
              if (iframe) { iframe.setAttribute('tabindex', '-1'); iframe.setAttribute('title', 'Lecteur de musique YouTube'); }
              applyVolume();
              resolve(yt);
            },
            onStateChange: (e) => onYoutubeState(e.data),
            onError: (e) => {
              // 2 : identifiant invalide, 5 : lecture HTML5 impossible, 100 : vidéo supprimée ou privée,
              // 101 / 150 : intégration interdite par son propriétaire.
              if (loadedKind === 'youtube' && loadedTrackId && hooks.onError) hooks.onError({ code: e.data, source: 'youtube' }, loadedTrackId);
            }
          }
        });
      })).catch((err) => {
        ytReady = null;
        if (loadedKind === 'youtube' && loadedTrackId && hooks.onError) hooks.onError({ code: 'api', source: 'youtube', message: err.message }, loadedTrackId);
        throw err;
      });
      return ytReady;
    }

    function onYoutubeState(s) {
      if (loadedKind !== 'youtube') return;
      if (s === 1) { // PLAYING
        clearTimeout(ytBlockedTimer);
        if (!ytWantPlay) { if (ytOk) yt.pauseVideo(); return; } // une pause est arrivée pendant le chargement
        const d = ytDuration();
        if (d > 0 && ytDurationSent !== loadedTrackId) { ytDurationSent = loadedTrackId; if (hooks.onMetadata) hooks.onMetadata(d, loadedTrackId); }
        emit('playing');
      } else if (s === 0) { // ENDED
        emit('ended');
      }
    }

    function ytScheduleBlockedCheck() {
      clearTimeout(ytBlockedTimer);
      ytBlockedTimer = setTimeout(() => {
        if (loadedKind !== 'youtube' || !ytWantPlay) return;
        const s = ytState();
        if (s !== 1 && s !== 3 && hooks.onBlocked) hooks.onBlocked(); // ni en lecture, ni en mémoire tampon
      }, YT_BLOCKED_AFTER_MS);
    }

    function ytPlay() {
      ytWantPlay = true;
      if (!ytOk) return; // le lecteur se prépare : loadYoutube() lancera la lecture une fois prêt
      yt.playVideo();
      ytScheduleBlockedCheck();
    }
    function ytPause() {
      ytWantPlay = false;
      clearTimeout(ytBlockedTimer);
      if (ytOk) yt.pauseVideo();
    }
    function ytStop() {
      ytWantPlay = false;
      clearTimeout(ytBlockedTimer);
      if (ytOk) yt.stopVideo();
    }

    function loadYoutube(track, playing) {
      ytWantPlay = playing;
      ensureYoutubePlayer().then(() => {
        if (loadedTrackId !== track.id || loadedKind !== 'youtube') return; // une autre piste a pris la place
        const start = Math.max(0, expectedPosition());
        if (ytWantPlay) { yt.loadVideoById({ videoId: track.youtubeId, startSeconds: start }); ytScheduleBlockedCheck(); }
        else yt.cueVideoById({ videoId: track.youtubeId, startSeconds: start });
      }).catch(() => { /* signalé par onError */ });
    }

    // ─── Commun aux deux sources ───
    function applyVolume() {
      audio.volume = volume;
      audio.muted = muted;
      if (ytOk) {
        yt.setVolume(Math.round(volume * 100));
        if (muted || volume === 0) yt.mute(); else yt.unMute();
      }
    }

    function currentTime() { return loadedKind === 'youtube' ? ytTime() : audio.currentTime; }
    function duration() {
      const d = loadedKind === 'youtube' ? ytDuration() : audio.duration;
      return Number.isFinite(d) && d > 0 ? d : 0;
    }

    // Certaines pistes ne permettent pas le saut (flux sans plage connue) : on ne tente un saut que vers
    // une position que le navigateur sait atteindre. YouTube, lui, sait toujours se positionner.
    function canSeekTo(t) {
      if (loadedKind === 'youtube') return true;
      const r = audio.seekable;
      return r && r.length > 0 && t <= r.end(r.length - 1) + 0.5;
    }
    function seekTo(t) {
      if (loadedKind === 'youtube') { if (ytOk) yt.seekTo(t, true); return; }
      try { audio.currentTime = t; } catch { /* flux non seekable */ }
    }

    // Où le serveur en est maintenant : la position reçue + le temps écoulé depuis sa réception (durée mesurée
    // sur l'horloge locale uniquement, jamais comparée à celle d'une autre machine). Sert quand le chargement
    // prend du temps : on rejoint le morceau là où il en est, au lieu de repartir en retard.
    function expectedPosition() {
      if (!lastState) return 0;
      const pos = lastState.position + (lastState.status === 'playing' ? (Date.now() - lastStateAt) / 1000 : 0);
      const d = duration();
      return d > 0 ? Math.min(pos, d) : pos;
    }

    function tryPlayAudio() {
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => {
          // Le navigateur refuse de lancer du son sans geste de l'utilisateur sur la page.
          if (err && err.name === 'NotAllowedError' && hooks.onBlocked) hooks.onBlocked();
        });
      }
    }

    audio.addEventListener('loadedmetadata', () => {
      if (loadedKind !== 'audio') return;
      if (needSeekOnLoad) {
        needSeekOnLoad = false;
        const target = expectedPosition();
        if (target > 0.5 && canSeekTo(target)) seekTo(target);
      }
      if (hooks.onMetadata) hooks.onMetadata(audio.duration, loadedTrackId);
    });
    audio.addEventListener('error', () => {
      if (loadedKind === 'audio' && loadedTrackId && hooks.onError) hooks.onError(audio.error, loadedTrackId);
    });
    audio.addEventListener('ended', () => { if (loadedKind === 'audio') emit('ended'); });
    audio.addEventListener('timeupdate', () => { if (loadedKind === 'audio') emit('timeupdate'); });
    audio.addEventListener('playing', () => { if (loadedKind === 'audio') emit('playing'); });
    // YouTube n'a pas d'événement de progression : on l'interroge.
    setInterval(() => { if (loadedKind === 'youtube' && ytState() === 1) emit('timeupdate'); }, YT_TICK_MS);

    function unload() {
      if (loadedKind === 'audio') { audio.pause(); audio.removeAttribute('src'); audio.load(); }
      if (loadedKind === 'youtube') ytStop();
      loadedTrackId = null;
      loadedKind = null;
    }

    function apply(state) {
      lastState = state;
      lastStateAt = Date.now();
      const track = state && state.track;
      // Saut voulu par le MJ (seek, rejouer la même piste en boucle) : à appliquer même s'il est petit.
      const jumped = state && state.epoch !== undefined && state.epoch !== lastEpoch;
      if (state) lastEpoch = state.epoch === undefined ? null : state.epoch;

      // Rien à jouer, ou le serveur prépare encore la piste : on se tait et on attend l'état suivant.
      if (!track || state.status === 'stopped' || state.loading) {
        unload();
        if (hooks.onState) hooks.onState(state);
        return;
      }

      const kind = isYoutube(track) ? 'youtube' : 'audio';
      const playing = state.status === 'playing';
      if (loadedTrackId !== track.id || loadedKind !== kind) {
        unload();
        loadedTrackId = track.id;
        loadedKind = kind;
        if (kind === 'youtube') {
          loadYoutube(track, playing);
        } else {
          needSeekOnLoad = state.position > 0.5 || playing;
          audio.src = track.url;
          if (playing) tryPlayAudio();
        }
      } else {
        if (jumped || Math.abs(currentTime() - state.position) > RESYNC_THRESHOLD_S) seekTo(state.position);
        if (kind === 'youtube') { if (playing) ytPlay(); else ytPause(); }
        else if (playing) tryPlayAudio(); else audio.pause();
      }
      if (hooks.onState) hooks.onState(state);
    }

    // Après un blocage d'autoplay : relance la lecture une fois que l'utilisateur a cliqué sur la page.
    // À appeler DANS le gestionnaire du clic (le geste de l'utilisateur doit accompagner la demande).
    // On ne rejoue pas `lastState` (sa position serait périmée du temps passé à attendre le clic) :
    // la page redemande un état frais au serveur, qui repasse par apply().
    function retry() {
      if (!lastState || lastState.status !== 'playing' || !loadedTrackId) return;
      if (loadedKind === 'youtube') ytPlay(); else tryPlayAudio();
    }

    // Recalage fin : même quand tout se passe bien, un joueur dont le réseau a ramé (mise en mémoire tampon)
    // finit en retard sur le MJ. On le recale discrètement sur la position attendue.
    setInterval(() => {
      if (!lastState || lastState.status !== 'playing' || !loadedTrackId) return;
      if (loadedKind === 'audio' && (audio.paused || audio.seeking || audio.readyState < 2)) return;
      if (loadedKind === 'youtube' && ytState() !== 1) return;
      const target = expectedPosition();
      if (Math.abs(currentTime() - target) > DRIFT_TOLERANCE_S && canSeekTo(target)) seekTo(target);
    }, DRIFT_CHECK_MS);

    // Interface unique pour la page (volume et muet sont propres à ce participant, jamais diffusés).
    const media = {
      get currentTime() { return currentTime(); },
      get duration() { return duration(); },
      get volume() { return volume; },
      set volume(v) { volume = Math.min(1, Math.max(0, Number(v) || 0)); applyVolume(); },
      get muted() { return muted; },
      set muted(m) { muted = !!m; applyVolume(); },
      addEventListener(type, fn) { if (listeners[type]) listeners[type].add(fn); }
    };

    // Prépare le lecteur YouTube à l'avance (API + iframe, ~5 s au premier appel) pour que la première
    // piste parte dès le clic. À n'appeler que si une piste YouTube est probable : charger l'API
    // transmet l'adresse IP du navigateur à Google.
    function preloadYoutube() { ensureYoutubePlayer().catch(() => {}); }

    return { apply, retry, media, preloadYoutube, getLoadedTrackId: () => loadedTrackId, getState: () => lastState };
  }

  global.createMusicSync = createMusicSync;
})(window);
