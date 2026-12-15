// ============================================
// music-sync.js — Applique l'état de lecture envoyé par le serveur à une balise <audio>.
// Partagé par la page MJ et la page joueur : le serveur décide de ce qui joue, ce module ne fait que
// charger la bonne piste, la caler sur la position reçue et lire/mettre en pause.
//
// Usage : const sync = createMusicSync(audioElement, { onState, onBlocked, onMetadata, onError });
//         sync.apply(state)  // state = { status, track:{id,url,...}, position, ... } (adv:music:state)
// ============================================
(function (global) {
  // Écart toléré entre la position du serveur et celle du lecteur avant de recaler : en deçà, on ne
  // touche à rien (un recalage coupe le son). Les latences réseau suffisent à créer quelques secondes d'écart.
  const RESYNC_THRESHOLD_S = 3;
  // Dérive tolérée pendant la lecture avant de recaler sur la position du serveur (contrôle toutes les 3 s).
  // Un recalage de ~1 s coupe un instant le son : en deçà, personne ne remarque le décalage entre MJ et joueurs.
  const DRIFT_TOLERANCE_S = 1.2;
  const DRIFT_CHECK_MS = 3000;

  function createMusicSync(audio, hooks = {}) {
    let loadedTrackId = null;
    let needSeekOnLoad = false;
    let lastState = null;
    let lastStateAt = 0;
    let lastEpoch = null;

    // Certaines pistes très longues sont relayées sans seek (voir youtubeService.pipeThrough) : on ne tente un
    // saut que vers une position que le navigateur sait atteindre.
    function canSeekTo(t) {
      const r = audio.seekable;
      return r && r.length > 0 && t <= r.end(r.length - 1) + 0.5;
    }

    // Où le serveur en est maintenant : la position reçue + le temps écoulé depuis sa réception (durée mesurée
    // sur l'horloge locale uniquement, jamais comparée à celle d'une autre machine). Sert quand le chargement
    // prend du temps : on rejoint le morceau là où il en est, au lieu de repartir en retard.
    function expectedPosition() {
      if (!lastState) return 0;
      const pos = lastState.position + (lastState.status === 'playing' ? (Date.now() - lastStateAt) / 1000 : 0);
      const duration = audio.duration;
      return Number.isFinite(duration) && duration > 0 ? Math.min(pos, duration) : pos;
    }

    function tryPlay() {
      const p = audio.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err) => {
          // Le navigateur refuse de lancer du son sans geste de l'utilisateur sur la page.
          if (err && err.name === 'NotAllowedError' && hooks.onBlocked) hooks.onBlocked();
        });
      }
    }

    audio.addEventListener('loadedmetadata', () => {
      if (needSeekOnLoad) {
        needSeekOnLoad = false;
        const target = expectedPosition();
        if (target > 0.5 && canSeekTo(target)) { try { audio.currentTime = target; } catch { /* flux non seekable : on joue depuis le début */ } }
      }
      if (hooks.onMetadata) hooks.onMetadata(audio.duration, loadedTrackId);
    });

    audio.addEventListener('error', () => {
      if (loadedTrackId && hooks.onError) hooks.onError(audio.error, loadedTrackId);
    });

    function apply(state) {
      lastState = state;
      lastStateAt = Date.now();
      const track = state && state.track;
      // Saut voulu par le MJ (seek, rejouer la même piste en boucle) : à appliquer même s'il est petit.
      const jumped = state && state.epoch !== undefined && state.epoch !== lastEpoch;
      if (state) lastEpoch = state.epoch === undefined ? null : state.epoch;

      if (!track || state.status === 'stopped') {
        audio.pause();
        if (loadedTrackId) { audio.removeAttribute('src'); audio.load(); loadedTrackId = null; }
        if (hooks.onState) hooks.onState(state);
        return;
      }

      // Le serveur prépare encore l'audio (téléchargement YouTube) : on n'ouvre pas de flux qui resterait
      // suspendu, on attend l'état suivant — il arrive avec un nouvel epoch, quand la piste est prête.
      if (state.loading) {
        audio.pause();
        if (loadedTrackId) { audio.removeAttribute('src'); audio.load(); loadedTrackId = null; }
        if (hooks.onState) hooks.onState(state);
        return;
      }

      if (loadedTrackId !== track.id) {
        loadedTrackId = track.id;
        needSeekOnLoad = state.position > 0.5 || state.status === 'playing';
        audio.src = track.url;
      } else if (jumped || Math.abs(audio.currentTime - state.position) > RESYNC_THRESHOLD_S) {
        try { audio.currentTime = state.position; } catch { /* ignore */ }
      }

      if (state.status === 'playing') tryPlay(); else audio.pause();
      if (hooks.onState) hooks.onState(state);
    }

    // Après un blocage d'autoplay : relance la lecture une fois que l'utilisateur a cliqué sur la page.
    // On ne rejoue pas `lastState` (sa position serait périmée du temps passé à attendre le clic) :
    // la page redemande un état frais au serveur, qui repasse par apply().
    function retry() {
      if (lastState && lastState.status === 'playing' && loadedTrackId) tryPlay();
    }

    // Recalage fin : même quand tout se passe bien, un joueur dont le réseau a ramé (mise en mémoire tampon)
    // finit en retard sur le MJ. On le recale discrètement sur la position attendue.
    setInterval(() => {
      if (!lastState || lastState.status !== 'playing' || !loadedTrackId || audio.paused || audio.seeking || audio.readyState < 2) return;
      const target = expectedPosition();
      if (Math.abs(audio.currentTime - target) > DRIFT_TOLERANCE_S && canSeekTo(target)) {
        try { audio.currentTime = target; } catch { /* ignore */ }
      }
    }, DRIFT_CHECK_MS);

    return { apply, retry, getLoadedTrackId: () => loadedTrackId, getState: () => lastState };
  }

  global.createMusicSync = createMusicSync;
})(window);
