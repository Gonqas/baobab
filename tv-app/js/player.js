(function () {
  'use strict';

  var config = window.BAOBAB_CONFIG || {};
  var apiBaseUrl = String(config.API_BASE_URL || window.location.origin || '').replace(/\/$/, '');
  var screenKey = resolveScreenKey();
  var objectFit = resolveObjectFit();
  var pollInterval = Number(config.POLL_INTERVAL_MS || 60000);
  var heartbeatInterval = Number(config.HEARTBEAT_INTERVAL_MS || 30000);
  var transitionMs = Number(config.TRANSITION_MS || 500);
  var startTimeoutMs = Number(config.START_TIMEOUT_MS || 30000);
  var stallTimeoutMs = Number(config.STALL_TIMEOUT_MS || 25000);
  var noProgressTimeoutMs = Number(config.NO_PROGRESS_TIMEOUT_MS || 35000);
  var watchdogIntervalMs = Number(config.WATCHDOG_INTERVAL_MS || 4000);
  var recoveryDelayMs = Number(config.RECOVERY_DELAY_MS || 1200);
  var maxVideoRetries = Number(config.MAX_VIDEO_RETRIES || 6);
  var failureResetMs = Number(config.FAILURE_RESET_MS || 300000);
  var appVersion = String(config.APP_VERSION || 'baobab-player');
  var activeProfile = 'local-default';
  var safeMode = resolveSafeMode();
  var singleVideoMode = safeMode && config.SINGLE_VIDEO_MODE !== false;
  var useBlobPlayback = resolveBlobPlayback();
  var canPreloadNext = !safeMode && !singleVideoMode && config.PRELOAD_NEXT_VIDEO !== false;
  var videos = [document.getElementById('videoA'), document.getElementById('videoB')];
  var waiting = document.getElementById('waiting');
  var statusText = document.getElementById('statusText');

  var activeVideoIndex = 0;
  var currentItemIndex = 0;
  var currentPlaylist = null;
  var pendingPlaylist = null;
  var activeItem = null;
  var startingItem = null;
  var startingVideoIndex = null;
  var preparedItem = null;
  var preparedVideoIndex = null;
  var failedItemIds = {};
  var itemFailureCounts = {};
  var isPlaying = false;
  var isStarting = false;
  var isSwitching = false;
  var recoveryInProgress = false;
  var pollTimer = null;
  var heartbeatTimer = null;
  var watchdogTimer = null;
  var cleanupTimers = [];
  var playbackStartedAt = 0;
  var lastProgressAt = 0;
  var lastCurrentTime = 0;
  var lastWaitingAt = 0;
  var lastFailureResetAt = Date.now();

  document.documentElement.style.setProperty('--fit-mode', objectFit);
  document.documentElement.style.setProperty('--transition-ms', transitionMs + 'ms');

  videos.forEach(function (video, index) {
    if (singleVideoMode && index > 0) {
      video.style.display = 'none';
      video.setAttribute('aria-hidden', 'true');
    } else {
      video.style.display = '';
      video.removeAttribute('aria-hidden');
    }

    video.controls = false;
    video.autoplay = true;
    video.muted = true;
    video.defaultMuted = true;
    video.loop = false;
    video.preload = 'auto';
    video.playsInline = true;
    video.setAttribute('autoplay', '');
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('x-webkit-airplay', 'deny');
    video.addEventListener('ended', handleEnded);
    video.addEventListener('error', handleVideoError);
    video.addEventListener('loadeddata', function () {
      markProgress(video);
    });
    video.addEventListener('playing', function () {
      markProgress(video);
      lastWaitingAt = 0;
    });
    video.addEventListener('timeupdate', function () {
      markProgress(video);
    });
    video.addEventListener('stalled', function () {
      lastWaitingAt = Date.now();
      console.warn('[Baobab] Video stalled:', video.currentSrc || video.src);
    });
    video.addEventListener('waiting', function () {
      lastWaitingAt = Date.now();
      console.info('[Baobab] Buffering video:', video.currentSrc || video.src);
    });
    video.addEventListener('pause', function () {
      if (video === videos[activeVideoIndex] && isPlaying && !video.ended && !recoveryInProgress) {
        console.warn('[Baobab] Video pausado inesperadamente, se intentara reanudar.');
      }
    });
  });

  boot();

  function resolveScreenKey() {
    var screenParam = getQueryParam('screen');
    if (screenParam) return screenParam;
    if (config.SCREEN_KEY) return config.SCREEN_KEY;
    var parts = window.location.pathname.split('/');
    for (var index = 0; index < parts.length; index += 1) {
      if (parts[index] === 'player' && parts[index + 1]) return decodeURIComponent(parts[index + 1]);
    }
    return '';
  }

  function resolveObjectFit() {
    var requested = String(getQueryParam('fit') || config.OBJECT_FIT || 'cover').toLowerCase();
    return requested === 'contain' ? 'contain' : 'cover';
  }

  function resolveSafeMode() {
    var safeParam = getQueryParam('safe');
    var userAgent = navigator.userAgent || '';
    var looksLikeSmartTv = /Tizen|SmartTV|SMART-TV|SamsungBrowser|Maple|TV/i.test(userAgent);
    if (safeParam === '0') return false;
    if (safeParam === '1') return true;
    if (config.SMART_TV_SAFE_MODE === true) return true;
    return looksLikeSmartTv;
  }

  function resolveBlobPlayback() {
    var blobParam = getQueryParam('blob');
    if (blobParam === '0') return false;
    if (blobParam === '1') return true;
    if (config.BLOB_PLAYBACK === false) return false;
    return safeMode &&
      typeof XMLHttpRequest !== 'undefined' &&
      typeof Blob !== 'undefined' &&
      window.URL &&
      typeof window.URL.createObjectURL === 'function' &&
      typeof window.URL.revokeObjectURL === 'function';
  }

  function getQueryParam(name) {
    var pattern = new RegExp('[?&]' + name.replace(/[\[\]]/g, '\\$&') + '=([^&#]*)');
    var match = pattern.exec(window.location.search);
    return match ? decodeURIComponent(match[1].replace(/\+/g, ' ')) : '';
  }

  function boot() {
    if (!screenKey) {
      showWaiting('Contenido no disponible temporalmente');
      console.warn('[Baobab] SCREEN_KEY no configurado.');
      return;
    }

    showWaiting('Preparando contenido...');
    console.info('[Baobab] Modo reproductor:', singleVideoMode ? 'samsung-omr-single-video' : (safeMode ? 'smart-tv-safe' : 'desktop-preload'));
    sendPlayerEvent('info', 'player_mode', 'Reproductor iniciado.', {
      mode: singleVideoMode ? 'samsung-omr-single-video' : (safeMode ? 'smart-tv-safe' : 'desktop-preload'),
      blobPlayback: useBlobPlayback,
      userAgent: navigator.userAgent || '',
      watchdogIntervalMs: watchdogIntervalMs,
      startTimeoutMs: startTimeoutMs,
      stallTimeoutMs: stallTimeoutMs,
      noProgressTimeoutMs: noProgressTimeoutMs
    });

    var cached = readCachedPlaylist();
    if (isValidPlaylist(cached)) {
      console.info('[Baobab] Usando ultima playlist valida en cache.');
      applyPlaylist(normalizePlaylist(cached));
    }

    refreshPlaylist();
    pollTimer = window.setInterval(refreshPlaylist, pollInterval);
    heartbeatTimer = window.setInterval(sendHeartbeat, heartbeatInterval);
    watchdogTimer = window.setInterval(runWatchdog, watchdogIntervalMs);
    window.addEventListener('beforeunload', cleanup);
    window.addEventListener('pagehide', cleanup);
  }

  function playerUrl() {
    return apiBaseUrl + '/api/player/' + encodeURIComponent(screenKey);
  }

  function heartbeatUrl() {
    return apiBaseUrl + '/api/player/' + encodeURIComponent(screenKey) + '/heartbeat';
  }

  function eventUrl() {
    return apiBaseUrl + '/api/player/' + encodeURIComponent(screenKey) + '/events';
  }

  function refreshPlaylist() {
    getJson(playerUrl())
      .then(function (data) {
        data = normalizePlaylist(data);
        applyServerSettings(data);
        console.info('[Baobab] Playlist recibida:', data);
        sendPlayerEvent('info', 'playlist_loaded', 'The TV connected and downloaded its playlist.', {
          playlistId: data && data.playlist ? data.playlist.id : null,
          itemCount: data && data.items ? data.items.length : 0,
          profile: activeProfile,
          settings: data ? data.settings : null
        });
        sendHeartbeat('online', data);

        if (!isValidPlaylist(data)) {
          if (isPlaying || isStarting) {
            pendingPlaylist = data;
            clearPreparedVideo();
            console.info('[Baobab] La pantalla queda sin contenido al terminar el video actual.');
          } else {
            currentPlaylist = data;
            clearPreparedVideo();
            stopVideos();
            showWaiting('Contenido no disponible temporalmente');
          }
          return;
        }

        writeCachedPlaylist(data);

        if (!currentPlaylist || playlistSignature(data) !== playlistSignature(currentPlaylist)) {
          if (isPlaying || isStarting) {
            pendingPlaylist = data;
            clearPreparedVideo();
            console.info('[Baobab] Playlist nueva preparada para el siguiente ciclo.');
          } else {
            applyPlaylist(data);
          }
          return;
        }

        // En sesiones largas conviene permitir reintentos si antes fallo algun archivo.
        if (!isPlaying && !isStarting && hasFailures()) {
          clearFailureMemory();
          applyPlaylist(data);
        }
      })
      .catch(function (error) {
        console.warn('[Baobab] No se pudo consultar la API:', error);
        sendPlayerEvent('warn', 'api_unavailable', 'No se pudo consultar la API del reproductor.', { error: String(error) });
        if (!isPlaying && !isStarting) {
          var cached = readCachedPlaylist();
          if (isValidPlaylist(cached)) {
            applyPlaylist(normalizePlaylist(cached));
          } else {
            showWaiting('Contenido no disponible temporalmente');
          }
        }
      });
  }

  function applyPlaylist(playlist) {
    currentPlaylist = playlist;
    pendingPlaylist = null;
    activeItem = null;
    startingItem = null;
    startingVideoIndex = null;
    preparedItem = null;
    preparedVideoIndex = null;
    clearFailureMemory();
    resetPlaybackMonitor();
    currentItemIndex = 0;
    clearPreparedVideo();
    console.info('[Baobab] Reproduciendo playlist:', playlist.playlist);
    sendHeartbeat('online', playlist);
    playNextItem();
  }

  function applyServerSettings(data) {
    if (!data || !data.settings) return;
    var settings = data.settings || {};

    activeProfile = data.profile && data.profile.id ? data.profile.id : activeProfile;
    objectFit = getQueryParam('fit') || settings.objectFit || objectFit;
    objectFit = String(objectFit).toLowerCase() === 'contain' ? 'contain' : 'cover';
    var safeParam = getQueryParam('safe');
    if (safeParam === '0') {
      safeMode = false;
    } else if (safeParam === '1') {
      safeMode = true;
    } else {
      safeMode = typeof settings.smartTvSafeMode === 'boolean' ? settings.smartTvSafeMode : safeMode;
    }
    singleVideoMode = typeof settings.singleVideoMode === 'boolean' ? settings.singleVideoMode : singleVideoMode;
    canPreloadNext = !safeMode && !singleVideoMode && settings.preloadNextVideo !== false;
    var blobParam = getQueryParam('blob');
    if (blobParam === '0') {
      useBlobPlayback = false;
    } else if (blobParam === '1') {
      useBlobPlayback = true;
    } else {
      useBlobPlayback = typeof settings.blobPlayback === 'boolean' ? settings.blobPlayback : useBlobPlayback;
    }
    startTimeoutMs = Number(settings.startTimeoutMs || startTimeoutMs);
    stallTimeoutMs = Number(settings.stallTimeoutMs || stallTimeoutMs);
    noProgressTimeoutMs = Number(settings.noProgressTimeoutMs || noProgressTimeoutMs);

    document.documentElement.style.setProperty('--fit-mode', objectFit);
    videos.forEach(function (video, index) {
      if (singleVideoMode && index > 0 && index !== activeVideoIndex) {
        resetVideo(video);
        video.style.display = 'none';
        video.setAttribute('aria-hidden', 'true');
      } else {
        video.style.display = '';
        video.removeAttribute('aria-hidden');
      }
    });
  }

  function playlistSignature(playlist) {
    var playlistId = playlist.playlist ? playlist.playlist.id : 'none';
    var updatedAt = playlist.playlist ? playlist.playlist.updatedAt : 'none';
    var itemIds = (playlist.items || []).map(function (item) {
      return item.id + ':' + item.url + ':' + item.sortOrder;
    }).join('|');
    return playlistId + ':' + updatedAt + ':' + itemIds;
  }

  function isValidPlaylist(playlist) {
    return Boolean(playlist && Array.isArray(playlist.items) && playlist.items.length > 0);
  }

  function hasFailures() {
    return Object.keys(failedItemIds).length > 0;
  }

  function clearFailureMemory() {
    failedItemIds = {};
    itemFailureCounts = {};
    lastFailureResetAt = Date.now();
  }

  function maybeResetOldFailures() {
    if (!hasFailures()) return;
    if (Date.now() - lastFailureResetAt < failureResetMs) return;
    console.info('[Baobab] Reintentando videos marcados como fallidos tras espera de recuperacion.');
    clearFailureMemory();
  }

  function playNextItem() {
    if (recoveryInProgress) return;
    maybeResetOldFailures();

    if (pendingPlaylist) {
      if (isValidPlaylist(pendingPlaylist)) {
        applyPlaylist(pendingPlaylist);
      } else {
        currentPlaylist = pendingPlaylist;
        pendingPlaylist = null;
        stopVideos();
        showWaiting('Contenido no disponible temporalmente');
      }
      return;
    }

    if (canPreloadNext && preparedItem && preparedVideoIndex !== null) {
      playPreparedVideo();
      return;
    }

    var item = takeNextPlayableItem();
    if (!item) {
      if (hasFailures()) {
        console.info('[Baobab] Reiniciando ciclo de playlist tras fallos temporales.');
        clearFailureMemory();
        currentItemIndex = 0;
        isPlaying = false;
        isStarting = false;
        schedule(playNextItem, 1000);
        return;
      }
      isPlaying = false;
      stopVideos();
      showWaiting('Contenido no disponible temporalmente');
      return;
    }

    playItemInVideo(item, singleVideoMode ? 0 : inactiveVideoIndex(), false);
  }

  function takeNextPlayableItem() {
    var items = currentPlaylist && currentPlaylist.items ? currentPlaylist.items : [];
    if (!items.length) return null;

    for (var attempts = 0; attempts < items.length; attempts += 1) {
      var item = items[currentItemIndex % items.length];
      currentItemIndex = (currentItemIndex + 1) % items.length;
      if (!failedItemIds[item.id]) return item;
    }
    return null;
  }

  function inactiveVideoIndex() {
    if (singleVideoMode) return 0;
    return activeVideoIndex === 0 ? 1 : 0;
  }

  function prepareNextVideo() {
    if (!canPreloadNext) return;
    if (pendingPlaylist || preparedItem) return;

    var item = takeNextPlayableItem();
    if (!item) return;

    var index = inactiveVideoIndex();
    var video = videos[index];
    resetVideo(video);
    video.dataset.itemId = item.id;
    video.dataset.prepared = 'true';
    video.src = item.url;
    video.load();

    preparedItem = item;
    preparedVideoIndex = index;
    console.info('[Baobab] Siguiente video precargado:', item.title);
  }

  function playPreparedVideo() {
    if (!preparedItem || preparedVideoIndex === null) {
      playNextItem();
      return;
    }

    var item = preparedItem;
    var index = preparedVideoIndex;
    preparedItem = null;
    preparedVideoIndex = null;
    playItemInVideo(item, index, true);
  }

  function playItemInVideo(item, index, alreadyLoaded) {
    if (isSwitching || isStarting || recoveryInProgress) return;
    isStarting = true;
    isPlaying = false;
    startingItem = item;
    startingVideoIndex = index;
    playbackStartedAt = Date.now();
    lastProgressAt = playbackStartedAt;
    lastCurrentTime = 0;
    lastWaitingAt = 0;

    var nextVideo = videos[index];
    var activeVideo = videos[activeVideoIndex];
    var sourceReady = Promise.resolve();

    if (!alreadyLoaded) {
      resetVideo(nextVideo);
      nextVideo.dataset.itemId = item.id;
      nextVideo.preload = 'auto';
      sourceReady = setVideoSource(nextVideo, item.url);
    }

    nextVideo.muted = true;
    nextVideo.defaultMuted = true;
    nextVideo.controls = false;
    nextVideo.dataset.prepared = '';
    console.info('[Baobab] Iniciando video:', item.title);
    sendHeartbeat('playing');

    sourceReady
      .then(function () {
        return startVideo(nextVideo);
      })
      .then(function () {
        isStarting = false;
        hideWaiting();
        markProgress(nextVideo);
        if (!singleVideoMode) {
          isSwitching = true;
          activeVideo.classList.remove('is-visible');
        }
        nextVideo.classList.add('is-visible');
        activeVideoIndex = index;
        activeItem = item;
        startingItem = null;
        startingVideoIndex = null;
        isPlaying = true;
        itemFailureCounts[item.id] = 0;

        if (singleVideoMode) {
          isSwitching = false;
          return;
        }

        schedule(function () {
          resetVideo(activeVideo);
          isSwitching = false;
          if (canPreloadNext) prepareNextVideo();
        }, transitionMs + 250);
      })
      .catch(function (error) {
        console.warn('[Baobab] No se pudo reproducir el video:', item, error);
        registerItemFailure(item);
        sendPlayerEvent('warn', 'video_play_failed', 'Un video no se pudo reproducir y se salto al siguiente.', {
          item: item,
          error: String(error),
          videoState: describeVideoState(nextVideo),
          attempts: itemFailureCounts[item.id] || 1,
          maxVideoRetries: maxVideoRetries
        });
        resetVideo(nextVideo);
        isStarting = false;
        isSwitching = false;
        isPlaying = false;
        startingItem = null;
        startingVideoIndex = null;
        schedule(playNextItem, recoveryDelayMs);
      });
  }

  function handleEnded(event) {
    if (event.currentTarget !== videos[activeVideoIndex]) return;
    console.info('[Baobab] Video terminado:', activeItem && activeItem.title);
    resetPlaybackMonitor();
    if (singleVideoMode) {
      isPlaying = false;
      resetVideo(event.currentTarget);
    }
    schedule(playNextItem, singleVideoMode ? 250 : 0);
  }

  function handleVideoError(event) {
    var video = event.currentTarget;
    var itemId = video.dataset.itemId;
    var isActive = video === videos[activeVideoIndex];

    if (video.dataset.resetting === 'true' || (!itemId && !(video.currentSrc || video.src))) {
      console.info('[Baobab] Ignorando error producido durante limpieza de video.');
      return;
    }

    console.warn('[Baobab] Video fallido:', video.currentSrc || video.src);
    sendPlayerEvent('warn', 'video_error', 'Un video ha fallado durante la reproduccion.', {
      itemId: itemId,
      src: video.currentSrc || video.src,
      videoState: describeVideoState(video)
    });

    if (!isActive) {
      if (itemId) registerItemFailure(findItemById(itemId) || { id: itemId });
      if (preparedVideoIndex !== null && video === videos[preparedVideoIndex]) {
        preparedItem = null;
        preparedVideoIndex = null;
      }
      resetVideo(video);
      if (isPlaying && canPreloadNext) prepareNextVideo();
      return;
    }

    skipActiveVideo('video_error', { itemId: itemId, src: video.currentSrc || video.src });
  }

  function runWatchdog() {
    if (!screenKey || recoveryInProgress) return;
    maybeResetOldFailures();

    if (!isValidPlaylist(currentPlaylist)) return;

    var now = Date.now();

    if (isStarting) {
      if (playbackStartedAt && now - playbackStartedAt > startTimeoutMs + 3000) {
        console.warn('[Baobab] Watchdog: el video tarda demasiado en arrancar.');
        skipActiveVideo('video_start_timeout', { elapsedMs: now - playbackStartedAt });
      }
      return;
    }

    if (!isPlaying) {
      console.warn('[Baobab] Watchdog: no hay video activo, se intenta continuar.');
      schedule(playNextItem, 0);
      return;
    }

    var video = videos[activeVideoIndex];
    if (!video) return;

    if (video.error && video.dataset.resetting !== 'true') {
      skipActiveVideo('video_error_watchdog', { code: video.error.code });
      return;
    }

    if (video.ended || hasReachedEnd(video)) {
      handleEnded({ currentTarget: video });
      return;
    }

    if (video.paused && !isSwitching) {
      tryResumeActiveVideo(video);
      return;
    }

    if (Math.abs(Number(video.currentTime || 0) - Number(lastCurrentTime || 0)) > 0.05) {
      markProgress(video);
      return;
    }

    if (video.readyState < 2 && lastProgressAt && now - lastProgressAt > stallTimeoutMs) {
      skipActiveVideo('video_not_ready', {
        readyState: video.readyState,
        networkState: video.networkState,
        elapsedMs: now - lastProgressAt
      });
      return;
    }

    if (lastWaitingAt && now - lastWaitingAt > stallTimeoutMs) {
      skipActiveVideo('video_stalled', {
        readyState: video.readyState,
        networkState: video.networkState,
        elapsedMs: now - lastWaitingAt
      });
      return;
    }

    if (lastProgressAt && now - lastProgressAt > noProgressTimeoutMs) {
      skipActiveVideo('video_no_progress', {
        currentTime: video.currentTime,
        readyState: video.readyState,
        networkState: video.networkState,
        elapsedMs: now - lastProgressAt
      });
    }
  }

  function tryResumeActiveVideo(video) {
    if (isStarting || recoveryInProgress) return;
    console.info('[Baobab] Intentando reanudar video pausado.');
    sendPlayerEvent('info', 'video_resume_attempt', 'La TV pauso un video y se intento reanudar automaticamente.', {
      item: activeItem,
      currentTime: video.currentTime
    });
    isStarting = true;
    startVideo(video)
      .then(function () {
        isStarting = false;
        isPlaying = true;
        markProgress(video);
      })
      .catch(function (error) {
        isStarting = false;
        skipActiveVideo('video_resume_failed', { error: String(error) });
      });
  }

  function skipActiveVideo(reason, details) {
    if (recoveryInProgress) return;

    var wasStarting = isStarting;
    recoveryInProgress = true;
    isPlaying = false;
    isStarting = false;
    isSwitching = false;

    var videoIndex = wasStarting && startingVideoIndex !== null ? startingVideoIndex : activeVideoIndex;
    var video = videos[videoIndex];
    var item = startingItem || activeItem || findItemById(video && video.dataset ? video.dataset.itemId : null);
    if (item) registerItemFailure(item);

    console.warn('[Baobab] Saltando video por recuperacion automatica:', reason, details || null);
    sendPlayerEvent('warn', reason, 'La TV detecto un bloqueo de video y paso al siguiente automaticamente.', {
      item: item,
      details: details || null,
      videoState: describeVideoState(video),
      attempts: item && item.id ? (itemFailureCounts[item.id] || 0) : 0,
      maxVideoRetries: maxVideoRetries
    });

    clearPreparedVideo();
    if (video) resetVideo(video);
    resetPlaybackMonitor();
    startingItem = null;
    startingVideoIndex = null;

    schedule(function () {
      recoveryInProgress = false;
      playNextItem();
    }, recoveryDelayMs);
  }

  function registerItemFailure(item) {
    if (!item || !item.id) return;
    var id = String(item.id);
    itemFailureCounts[id] = (itemFailureCounts[id] || 0) + 1;
    if (itemFailureCounts[id] >= maxVideoRetries) {
      failedItemIds[id] = true;
    }
  }

  function findItemById(itemId) {
    if (!itemId || !currentPlaylist || !currentPlaylist.items) return null;
    for (var index = 0; index < currentPlaylist.items.length; index += 1) {
      if (String(currentPlaylist.items[index].id) === String(itemId)) {
        return currentPlaylist.items[index];
      }
    }
    return null;
  }

  function hasReachedEnd(video) {
    var duration = Number(video.duration || 0);
    if (!duration || !isFinite(duration)) return false;
    return Number(video.currentTime || 0) >= duration - 0.25;
  }

  function markProgress(video) {
    if (video !== videos[activeVideoIndex] && video.dataset.prepared === 'true') return;
    lastProgressAt = Date.now();
    lastCurrentTime = Number(video.currentTime || 0);
  }

  function resetPlaybackMonitor() {
    playbackStartedAt = 0;
    lastProgressAt = 0;
    lastCurrentTime = 0;
    lastWaitingAt = 0;
  }

  function showWaiting(message) {
    statusText.textContent = message || 'Contenido no disponible temporalmente';
    waiting.classList.add('is-visible');
    sendHeartbeat('waiting');
  }

  function hideWaiting() {
    waiting.classList.remove('is-visible');
  }

  function clearPreparedVideo() {
    if (preparedVideoIndex !== null) resetVideo(videos[preparedVideoIndex]);
    preparedItem = null;
    preparedVideoIndex = null;
  }

  function stopVideos() {
    videos.forEach(resetVideo);
    isPlaying = false;
    isStarting = false;
    recoveryInProgress = false;
    startingItem = null;
    startingVideoIndex = null;
    resetPlaybackMonitor();
  }

  function resetVideo(video) {
    try {
      video.dataset.resetting = 'true';
      revokeVideoObjectUrl(video);
      video.pause();
      video.classList.remove('is-visible');
      video.removeAttribute('src');
      video.removeAttribute('data-item-id');
      video.removeAttribute('data-prepared');
      video.removeAttribute('data-original-src');
      video.load();
      schedule(function () {
        video.removeAttribute('data-resetting');
      }, 0);
    } catch (error) {
      video.removeAttribute('data-resetting');
      console.warn('[Baobab] No se pudo limpiar video:', error);
    }
  }

  function setVideoSource(video, url) {
    video.dataset.originalSrc = url || '';
    sendPlayerEvent('info', 'video_source_selected', 'The player selected a video URL.', {
      url: url,
      blobPlayback: useBlobPlayback,
      profile: activeProfile
    });

    if (!useBlobPlayback) {
      video.src = url;
      video.load();
      return Promise.resolve();
    }

    showWaiting('Preparando contenido...');
    console.info('[Baobab] Descargando video para reproduccion local en Samsung:', url);

    return fetchVideoBlob(url)
      .then(function (blob) {
        revokeVideoObjectUrl(video);
        var objectUrl = window.URL.createObjectURL(blob);
        video.dataset.objectUrl = objectUrl;
        video.src = objectUrl;
        video.load();
      })
      .catch(function (error) {
        console.warn('[Baobab] No se pudo preparar Blob, se usara reproduccion directa:', error);
        video.src = url;
        video.load();
      });
  }

  function revokeVideoObjectUrl(video) {
    var objectUrl = video && video.dataset ? video.dataset.objectUrl : '';
    if (!objectUrl) return;
    try {
      window.URL.revokeObjectURL(objectUrl);
    } catch (error) {
      console.warn('[Baobab] No se pudo liberar URL temporal de video:', error);
    }
    video.removeAttribute('data-object-url');
  }

  function fetchVideoBlob(url) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      var lastProgressLog = 0;

      xhr.open('GET', url, true);
      xhr.responseType = 'blob';
      xhr.timeout = Number(config.BLOB_DOWNLOAD_TIMEOUT_MS || 180000);
      xhr.onprogress = function (event) {
        if (!event.lengthComputable) return;
        var percent = Math.round((event.loaded / event.total) * 100);
        if (percent >= lastProgressLog + 25 || percent === 100) {
          lastProgressLog = percent;
          console.info('[Baobab] Preparando video:', percent + '%');
        }
      };
      xhr.onload = function () {
        if (xhr.status < 200 || xhr.status >= 300) {
          reject(new Error('HTTP ' + xhr.status));
          return;
        }
        if (!xhr.response || !xhr.response.size) {
          reject(new Error('Respuesta de video vacia.'));
          return;
        }
        resolve(xhr.response);
      };
      xhr.onerror = function () {
        reject(new Error('Error de red descargando video.'));
      };
      xhr.ontimeout = function () {
        reject(new Error('Timeout descargando video.'));
      };
      xhr.send();
    });
  }

  function startVideo(video) {
    return new Promise(function (resolve, reject) {
      var settled = false;
      var timeout = null;
      var retryTimer = null;
      var lastPlayError = null;

      function cleanupStartListeners() {
        video.removeEventListener('playing', handlePlaying);
        video.removeEventListener('canplay', handleCanPlay);
        video.removeEventListener('loadeddata', handleCanPlay);
        video.removeEventListener('timeupdate', handleTimeUpdate);
        video.removeEventListener('error', handleStartError);
        if (retryTimer) window.clearInterval(retryTimer);
        if (timeout) window.clearTimeout(timeout);
      }

      function finish() {
        if (settled) return;
        settled = true;
        cleanupStartListeners();
        resolve();
      }

      function fail(error) {
        if (settled) return;
        settled = true;
        cleanupStartListeners();
        reject(error || new Error('No se pudo iniciar el video.'));
      }

      function handlePlaying() {
        finish();
      }

      function handleCanPlay() {
        if (!video.paused && video.readyState >= 2) finish();
      }

      function handleTimeUpdate() {
        if (Number(video.currentTime || 0) > 0) finish();
      }

      function handleStartError() {
        fail(new Error('El video ha emitido error al arrancar. ' + JSON.stringify(describeVideoState(video))));
      }

      video.addEventListener('playing', handlePlaying);
      video.addEventListener('canplay', handleCanPlay);
      video.addEventListener('loadeddata', handleCanPlay);
      video.addEventListener('timeupdate', handleTimeUpdate);
      video.addEventListener('error', handleStartError);

      function attemptPlay() {
        if (settled) return;
        try {
          video.muted = true;
          video.defaultMuted = true;
          video.autoplay = true;
          video.playsInline = true;
          video.setAttribute('autoplay', '');
          video.setAttribute('muted', '');
          video.setAttribute('playsinline', '');
          video.setAttribute('webkit-playsinline', '');

          if (!video.currentSrc && video.src) video.load();

          var playResult = video.play();
          if (playResult && typeof playResult.then === 'function') {
            playResult.then(function () {
              if (!video.paused && video.readyState >= 2) finish();
            }).catch(function (error) {
              lastPlayError = error;
              console.warn('[Baobab] Intento de play rechazado, se reintentara:', error);
            });
          } else if (!video.paused && video.readyState >= 2) {
            finish();
          }
        } catch (error) {
          lastPlayError = error;
          console.warn('[Baobab] Intento de play fallido, se reintentara:', error);
        }
      }

      attemptPlay();
      retryTimer = window.setInterval(attemptPlay, 1500);

      // Algunas Samsung antiguas arrancan el decoder lento y no resuelven la
      // Promise de play(). Aceptamos cualquier senal real de progreso antes
      // de marcar el archivo como fallido.
      timeout = window.setTimeout(function () {
        if ((!video.paused && video.readyState >= 2) || Number(video.currentTime || 0) > 0) {
          finish();
        } else {
          fail(new Error('Timeout iniciando video. ' + JSON.stringify(describeVideoState(video)) + (lastPlayError ? ' Ultimo error: ' + String(lastPlayError) : '')));
        }
      }, startTimeoutMs);
    });
  }

  function describeVideoState(video) {
    if (!video) return null;
    var error = video.error ? {
      code: video.error.code,
      message: video.error.message || ''
    } : null;

    return {
      src: video.currentSrc || video.src || '',
      originalSrc: video.dataset ? (video.dataset.originalSrc || '') : '',
      readyState: video.readyState,
      networkState: video.networkState,
      paused: video.paused,
      ended: video.ended,
      currentTime: Number(video.currentTime || 0),
      duration: Number(video.duration || 0),
      error: error
    };
  }

  function schedule(callback, delay) {
    var timer = window.setTimeout(function () {
      cleanupTimers = cleanupTimers.filter(function (candidate) {
        return candidate !== timer;
      });
      callback();
    }, delay);
    cleanupTimers.push(timer);
    return timer;
  }

  function cacheKey() {
    return 'baobab-playlist-' + screenKey;
  }

  function readCachedPlaylist() {
    try {
      return JSON.parse(localStorage.getItem(cacheKey()) || 'null');
    } catch (_error) {
      return null;
    }
  }

  function writeCachedPlaylist(data) {
    try {
      localStorage.setItem(cacheKey(), JSON.stringify(data));
    } catch (error) {
      console.warn('[Baobab] No se pudo guardar cache:', error);
    }
  }

  function normalizePlaylist(data) {
    if (!data || !Array.isArray(data.items)) return data;
    var normalized = Object.assign({}, data);
    normalized.items = data.items.map(function (item) {
      return Object.assign({}, item, {
        url: normalizeMediaUrl(item.url)
      });
    });
    return normalized;
  }

  function normalizeMediaUrl(url) {
    if (!url) return url;

    var rawUrl = String(url);
    var base = apiBaseUrl || window.location.origin || '';

    if (rawUrl.indexOf('/media/') === 0) {
      return base.replace(/\/$/, '') + rawUrl;
    }

    try {
      var parsed = new URL(rawUrl, base);
      var current = new URL(base || window.location.origin);

      if (parsed.pathname.indexOf('/media/') === 0 && parsed.host !== current.host && isLocalNetworkHost(parsed.hostname)) {
        return current.origin + parsed.pathname + parsed.search;
      }

      return parsed.href;
    } catch (error) {
      console.warn('[Baobab] URL de video no valida:', rawUrl, error);
      return rawUrl;
    }
  }

  function isLocalNetworkHost(host) {
    return host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      /^192\.168\./.test(host) ||
      /^10\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
  }

  function sendHeartbeat(status, playlistOverride) {
    if (!screenKey) return;
    var playlist = playlistOverride || currentPlaylist || {};
    var body = {
      status: status || (isPlaying ? 'playing' : 'waiting'),
      playlistId: playlist.playlist ? playlist.playlist.id : null,
      playlistName: playlist.playlist ? playlist.playlist.name : null,
      currentItemId: activeItem ? activeItem.id : null,
      currentTitle: activeItem ? activeItem.title : null,
      currentVideoUrl: activeItem ? activeItem.url : null,
      playbackProfile: activeProfile,
      appVersion: appVersion
    };
    postJson(heartbeatUrl(), body).catch(function (error) {
      console.warn('[Baobab] No se pudo enviar heartbeat:', error);
    });
  }

  function sendPlayerEvent(level, type, message, details) {
    if (!screenKey) return;
    postJson(eventUrl(), { level: level, type: type, message: message, details: details || null }).catch(function (error) {
      console.warn('[Baobab] No se pudo registrar evento:', error);
    });
  }

  function getJson(url) {
    if (window.fetch) {
      return fetch(url, { cache: 'no-store' }).then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      });
    }

    return xhrJson('GET', url, null);
  }

  function postJson(url, body) {
    if (window.fetch) {
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
    }

    return xhrJson('POST', url, body);
  }

  function xhrJson(method, url, body) {
    return new Promise(function (resolve, reject) {
      var xhr = new XMLHttpRequest();
      xhr.open(method, url, true);
      xhr.setRequestHeader('Accept', 'application/json');
      if (method !== 'GET') xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        if (xhr.status < 200 || xhr.status >= 300) {
          reject(new Error('HTTP ' + xhr.status));
          return;
        }
        if (!xhr.responseText) {
          resolve({});
          return;
        }
        try {
          resolve(JSON.parse(xhr.responseText));
        } catch (error) {
          reject(error);
        }
      };
      xhr.onerror = function () {
        reject(new Error('Error de red'));
      };
      xhr.send(body ? JSON.stringify(body) : null);
    });
  }

  function cleanup() {
    if (pollTimer) window.clearInterval(pollTimer);
    if (heartbeatTimer) window.clearInterval(heartbeatTimer);
    if (watchdogTimer) window.clearInterval(watchdogTimer);
    cleanupTimers.forEach(function (timer) {
      window.clearTimeout(timer);
    });
    cleanupTimers = [];
    stopVideos();
  }
})();

