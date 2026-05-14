# TV Compatibility Guide

Baobab uses a plain HTML video player because that is the most portable option across Smart TVs and browsers. Even then, TV support varies a lot by brand, year and firmware.

## Recommended Video Format

- MP4 container.
- H.264 video.
- AAC audio.
- 1920x1080 or lower.
- 30 fps or lower.
- Moderate bitrate, ideally below 12 Mbps.
- Faststart enabled.

Avoid relying on:

- HEVC/H.265;
- 4K videos on older screens;
- very high bitrate files;
- variable FPS exports;
- exotic audio codecs;
- huge blob downloads on low-memory TVs.

## Profiles

### Samsung Tizen / MagicInfo / URL Launcher

Best first choice for Samsung commercial displays.

- direct streaming;
- one video element;
- no preloading;
- blob disabled by default.

### LG webOS

For LG screens and webOS browsers.

- direct streaming;
- no blob mode by default;
- conservative watchdog timeouts.

### Android TV / Chromium

For Android TV devices using a Chromium-based browser.

- direct streaming;
- light preloading allowed;
- better desktop-like behavior.

### Normal Browser

For testing on a computer.

### Low-Power TV

Use this when a TV freezes or runs out of memory.

- one video element;
- no preloading;
- contain fit by default;
- longer timeouts.

### Direct Streaming

Best for large videos. Uses byte-range requests from the TV to the backend.

### Optional Blob Mode

Downloads each video before playback. It can help some older browsers, but it can consume too much memory with large videos.

Use only if direct streaming fails and videos are small enough.

## How to Test a TV

1. Open the player URL on the TV.
2. Open Diagnostics in the admin panel.
3. Confirm the TV appears online.
4. Confirm "playlist downloaded".
5. Confirm the TV requested the video.
6. Confirm the server returned `206 Partial Content`.
7. Confirm the codec is H.264.

If a computer works but the TV does not, it is usually one of:

- TV cannot reach the server IP;
- TV is using a `localhost` URL;
- codec unsupported by the TV;
- bitrate too high;
- missing byte-range request/response;
- blob mode consuming too much memory;
- TV cache still serving old player files.
