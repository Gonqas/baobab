window.BAOBAB_CONFIG = {
  // Si la app se sirve desde el backend, puede quedar vacio y usara el mismo origen.
  API_BASE_URL: '',

  // Para Tizen normalmente se configura aqui, por ejemplo: 'display-1'.
  // En navegador tambien puede venir de /player/display-1 o ?screen=display-1.
  SCREEN_KEY: '',

  // Ajuste visual del video:
  // - 'cover': llena toda la pantalla sin deformar; puede recortar bordes.
  // - 'contain': muestra todo el video sin deformar; puede dejar bandas negras.
  OBJECT_FIT: 'cover',

  // Recomendado para Samsung Smart TV: evita tener dos MP4 cargados a la vez.
  // Si se pone en false, el navegador de escritorio puede precargar el siguiente video.
  SMART_TV_SAFE_MODE: true,
  SINGLE_VIDEO_MODE: true,
  PRELOAD_NEXT_VIDEO: false,
  BLOB_PLAYBACK: true,
  BLOB_DOWNLOAD_TIMEOUT_MS: 180000,
  TRANSITION_MS: 500,

  // Vigilancia activa para Smart TV: si el video se queda pausado,
  // en espera o sin avanzar, el reproductor pasa al siguiente solo.
  START_TIMEOUT_MS: 30000,
  STALL_TIMEOUT_MS: 25000,
  NO_PROGRESS_TIMEOUT_MS: 35000,
  WATCHDOG_INTERVAL_MS: 4000,
  RECOVERY_DELAY_MS: 1200,
  MAX_VIDEO_RETRIES: 6,
  FAILURE_RESET_MS: 300000,

  POLL_INTERVAL_MS: 60000,
  HEARTBEAT_INTERVAL_MS: 30000,
  APP_VERSION: 'baobab-player-0.1.0'
};
