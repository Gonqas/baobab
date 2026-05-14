export const TV_PROFILES = {
  'samsung-tizen': {
    id: 'samsung-tizen',
    label: 'Samsung Tizen / MagicInfo / URL Launcher',
    description: 'Conservative direct-streaming profile for Samsung commercial displays.',
    settings: {
      objectFit: 'cover',
      smartTvSafeMode: true,
      singleVideoMode: true,
      preloadNextVideo: false,
      blobPlayback: false,
      playbackMode: 'direct',
      startTimeoutMs: 45000,
      stallTimeoutMs: 45000,
      noProgressTimeoutMs: 60000
    }
  },
  'lg-webos': {
    id: 'lg-webos',
    label: 'LG webOS',
    description: 'Direct playback profile for LG webOS displays and browsers.',
    settings: {
      objectFit: 'cover',
      smartTvSafeMode: true,
      singleVideoMode: false,
      preloadNextVideo: false,
      blobPlayback: false,
      playbackMode: 'direct',
      startTimeoutMs: 35000,
      stallTimeoutMs: 35000,
      noProgressTimeoutMs: 50000
    }
  },
  'android-tv': {
    id: 'android-tv',
    label: 'Android TV / Chromium',
    description: 'Modern Chromium-based TV browsers with light preloading.',
    settings: {
      objectFit: 'cover',
      smartTvSafeMode: false,
      singleVideoMode: false,
      preloadNextVideo: true,
      blobPlayback: false,
      playbackMode: 'direct',
      startTimeoutMs: 30000,
      stallTimeoutMs: 30000,
      noProgressTimeoutMs: 45000
    }
  },
  browser: {
    id: 'browser',
    label: 'Normal browser',
    description: 'Desktop browser profile for preview and testing.',
    settings: {
      objectFit: 'cover',
      smartTvSafeMode: false,
      singleVideoMode: false,
      preloadNextVideo: true,
      blobPlayback: false,
      playbackMode: 'direct',
      startTimeoutMs: 20000,
      stallTimeoutMs: 25000,
      noProgressTimeoutMs: 35000
    }
  },
  'low-power': {
    id: 'low-power',
    label: 'Low-power TV',
    description: 'Minimal memory use: one video element, no preload, direct streaming.',
    settings: {
      objectFit: 'contain',
      smartTvSafeMode: true,
      singleVideoMode: true,
      preloadNextVideo: false,
      blobPlayback: false,
      playbackMode: 'direct',
      startTimeoutMs: 50000,
      stallTimeoutMs: 50000,
      noProgressTimeoutMs: 70000
    }
  },
  'blob-optional': {
    id: 'blob-optional',
    label: 'Optional blob mode',
    description: 'Downloads each video before playback. Useful for some older TVs, risky for large files.',
    settings: {
      objectFit: 'cover',
      smartTvSafeMode: true,
      singleVideoMode: true,
      preloadNextVideo: false,
      blobPlayback: true,
      playbackMode: 'blob',
      startTimeoutMs: 60000,
      stallTimeoutMs: 50000,
      noProgressTimeoutMs: 70000
    }
  },
  'direct-stream': {
    id: 'direct-stream',
    label: 'Direct streaming',
    description: 'Always stream from the server using byte ranges. Best default for large videos.',
    settings: {
      objectFit: 'cover',
      smartTvSafeMode: true,
      singleVideoMode: true,
      preloadNextVideo: false,
      blobPlayback: false,
      playbackMode: 'direct',
      startTimeoutMs: 45000,
      stallTimeoutMs: 45000,
      noProgressTimeoutMs: 60000
    }
  }
};

export const DEFAULT_TV_PROFILE = 'samsung-tizen';

export function listTvProfiles() {
  return Object.values(TV_PROFILES);
}

export function normalizeTvProfile(value) {
  const profile = String(value || '').trim();
  return TV_PROFILES[profile] ? profile : DEFAULT_TV_PROFILE;
}

export function normalizeObjectFit(value) {
  return String(value || '').toLowerCase() === 'contain' ? 'contain' : 'cover';
}

export function normalizeBlobPlayback(value) {
  const clean = String(value || 'auto').toLowerCase();
  if (clean === 'enabled' || clean === 'true' || clean === '1') return 'enabled';
  if (clean === 'disabled' || clean === 'false' || clean === '0') return 'disabled';
  return 'auto';
}

export function buildPlayerSettings(screen = {}) {
  const profile = TV_PROFILES[normalizeTvProfile(screen.playbackProfile)];
  const blobOverride = normalizeBlobPlayback(screen.blobPlayback);

  return {
    profile: {
      id: profile.id,
      label: profile.label,
      description: profile.description
    },
    settings: {
      ...profile.settings,
      objectFit: normalizeObjectFit(screen.objectFit || profile.settings.objectFit),
      blobPlayback: blobOverride === 'auto' ? profile.settings.blobPlayback : blobOverride === 'enabled'
    }
  };
}
