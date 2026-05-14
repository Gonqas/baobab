# Baobab

[![CI](https://github.com/Gonqas/baobab/actions/workflows/ci.yml/badge.svg)](https://github.com/Gonqas/baobab/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Windows installer](https://img.shields.io/github/v/release/Gonqas/baobab?label=Windows%20installer)](https://github.com/Gonqas/baobab/releases)

Baobab is an open-source local digital signage system for TVs, office screens, storefront displays and internal monitors.

It runs on your own computer or local server: no paid cloud, no Firebase, no AWS requirement. Upload videos, create playlists, assign them to screens and open a player URL on each TV.

## What It Includes

- Private web admin panel with login.
- MP4/WebM upload.
- Automatic TV-friendly video optimization with ffmpeg.
- SQLite database.
- Playlists with ordering and enabled/disabled items.
- Per-screen player URLs.
- Per-screen TV compatibility profiles.
- Full-screen HTML player for Smart TVs and browsers.
- Playback heartbeat and diagnostics.
- Local backups.
- Optional Windows desktop app with an embedded admin panel.

## Download

For non-technical Windows users, download the latest installer from:

[GitHub Releases](https://github.com/Gonqas/baobab/releases)

Developers can install from source using the steps below.

Uploaded videos are stored as files in `backend/storage/media`. They are not stored inside SQLite.

## Screenshots

Screenshots are not committed yet. Recommended screenshots for future releases:

- Admin dashboard.
- Video upload with compatibility status.
- Playlist editor.
- Screen settings with TV profiles.
- TV player waiting screen.
- Diagnostics page.

## Project Structure

```text
baobab/
├── backend/   Express API, SQLite, auth, media serving, backups, video analysis
├── admin/     React + Vite admin panel
├── tv-app/    Framework-free TV player and Tizen config.xml
├── desktop/   Electron Windows desktop wrapper
├── ops/       Operational helper scripts
└── .github/   CI, release workflow and issue templates
```

More documentation:

- [Windows installer guide](docs/WINDOWS-INSTALLER.md)
- [TV compatibility guide](docs/TV-COMPATIBILITY.md)
- [Troubleshooting guide](docs/TROUBLESHOOTING.md)
- [Roadmap](ROADMAP.md)
- [Changelog](CHANGELOG.md)

## Quick Local Install

Install dependencies:

```bash
npm install
```

Create backend configuration:

```powershell
Copy-Item backend/.env.example backend/.env
```

On macOS/Linux:

```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env` and set:

```env
ADMIN_USER=admin
ADMIN_PASSWORD=change-this-password
SESSION_SECRET=change-this-long-random-secret
PUBLIC_BASE_URL=http://localhost:4000
```

If `backend/.env` does not exist, Baobab creates one automatically on first backend start and writes the generated password to:

```text
backend/storage/first-run-admin.txt
```

Seed demo data:

```bash
npm run seed
```

Start the backend:

```bash
npm run dev:backend
```

Start the admin panel in another terminal:

```bash
npm run dev:admin
```

Open:

```text
http://localhost:5173
```

The demo seed creates:

- `Display 1` with key `display-1`
- `Display 2` with key `display-2`
- `Demo playlist`

After uploading a video and adding it to a playlist, test the player:

```text
http://localhost:4000/player/display-1
```

## Production-Style Local Mode

Build the admin:

```bash
npm run build
```

Start the backend:

```bash
npm run start:local
```

Open:

```text
http://localhost:4000/admin
http://localhost:4000/player/display-1
```

For another device on the same network, replace `<SERVER_IP>` with the computer IP:

```text
http://<SERVER_IP>:4000/admin
http://<SERVER_IP>:4000/player/display-1
```

Set `PUBLIC_BASE_URL` in `backend/.env` if generated links should use the LAN URL:

```env
PUBLIC_BASE_URL=http://<SERVER_IP>:4000
```

## Windows Desktop App

The Electron app starts or detects the backend, embeds the admin panel and provides controls for local IP, TV URLs, backups, logs and diagnostics.

Run in development:

```bash
npm run build
npm run desktop:dev
```

Create a Windows installer:

```bash
npm run desktop:dist
```

The installer is generated as:

```text
Baobab-Setup-0.1.0.exe
```

Generated installers should be uploaded to GitHub Releases, not committed to the repository.

## Connecting a TV

1. Start Baobab on the computer or local server.
2. Open the admin panel.
3. Create or choose a screen, for example `Display 1`.
4. Choose the TV profile that best matches the device.
5. Assign a playlist.
6. Copy the player URL.
7. Open that URL on the TV browser, URL launcher, MagicInfo, webOS browser or Android TV browser.

Example:

```text
http://<SERVER_IP>:4000/player/display-1
```

The TV must be on the same network and must be able to reach the server IP and port.

## TV Compatibility Profiles

Baobab supports per-screen profiles. You can change them in the admin under `Screens`.

| Profile | Use Case | Notes |
| --- | --- | --- |
| Samsung Tizen / MagicInfo / URL Launcher | Samsung commercial displays | Conservative direct streaming, one video element |
| LG webOS | LG displays and webOS browsers | Direct playback without blob downloads |
| Android TV / Chromium | Modern Android TV browsers | Allows light preloading |
| Normal browser | Desktop testing | Uses browser-friendly preload |
| Low-power TV | Older or weak devices | Minimal memory use, no preload |
| Direct streaming | Large videos | Uses byte-range streaming from the server |
| Optional blob mode | Some older TVs | Downloads each video first; can use too much memory on large videos |

Blob playback is intentionally configurable per screen. It can help some Samsung models, but direct streaming is safer for large files.

Useful player query parameters:

```text
/player/display-1?fit=contain
/player/display-1?blob=0
/player/display-1?safe=1
```

## Preparing Videos

Recommended format:

- MP4 container.
- H.264 video.
- AAC audio, even if silent.
- 1920x1080 or lower.
- 30 fps or lower.
- Moderate bitrate, ideally below 12 Mbps.
- Faststart enabled.

Baobab analyzes each upload and marks it as:

- compatible;
- needs optimization;
- unsupported codec;
- high bitrate;
- 4K or over 1080p;
- high or irregular FPS;
- missing faststart;
- HEVC/H.265 risk.

Use the `Optimize for TV` button when a video is not compatible. The Windows desktop build includes ffmpeg.

Manual optimization:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ops/video/optimize-baobab-videos.ps1 -InputPath "C:\Videos"
```

## Playback Diagnostics

The admin diagnostics page helps answer the common question: "Why does it play on my computer but not on the TV?"

For each screen it shows:

- whether the TV is connecting;
- whether the TV downloaded the playlist;
- whether the TV requested the video URL;
- whether the server returned `206 Partial Content`;
- the detected codec/resolution/FPS/bitrate;
- the TV IP address;
- the last player error;
- the real video URL used by the TV.

For healthy playback, you normally want to see:

```text
TV connects -> playlist downloaded -> media request -> 206 Partial Content
```

## Troubleshooting TV Playback

If the TV opens the player but does not play video:

1. Make sure the URL uses `<SERVER_IP>`, not `localhost`.
2. Open `http://<SERVER_IP>:4000/api/health` from another device.
3. Open `http://<SERVER_IP>:4000/api/player/display-1` and check that it returns playlist items.
4. Check Diagnostics in the admin.
5. Confirm media requests return `206 Partial Content`.
6. Optimize the video to H.264/AAC MP4.
7. Try the `Direct streaming` or `Low-power TV` profile.
8. Disable blob mode for large files.
9. Clear the TV browser/app cache after player updates.

If playback freezes after one video:

- check that the playlist has more than one enabled item;
- check Diagnostics for repeated `video_no_progress`, `video_stalled` or `video_play_failed`;
- optimize or replace videos that appear repeatedly under warnings;
- use the low-power profile on older TVs.

## Environment Variables

Backend:

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `4000` | Backend port |
| `HOST` | `0.0.0.0` | Bind address; use `0.0.0.0` for LAN access |
| `ADMIN_USER` | generated/example | Admin username |
| `ADMIN_PASSWORD` | generated/example | Admin password |
| `SESSION_SECRET` | generated/example | Session signing secret |
| `DATABASE_PATH` | `./storage/db/baobab.sqlite` | SQLite path |
| `MEDIA_DIR` | `./storage/media` | Uploaded video folder |
| `BACKUP_DIR` | `./storage/backups` | Backup folder |
| `MAX_UPLOAD_MB` | `500` | Upload size limit |
| `CORS_ORIGIN` | localhost Vite URLs | Admin dev origins |
| `PUBLIC_BASE_URL` | empty/local | Base URL used when generating TV links |
| `AUTO_OPTIMIZE_UPLOADS` | `true` | Optimize uploads automatically |

Admin:

| Variable | Description |
| --- | --- |
| `VITE_API_BASE_URL` | Optional backend URL for Vite development |

## API Overview

- `POST /api/auth/login`
- `GET /api/videos`
- `POST /api/videos/upload`
- `POST /api/videos/:id/optimize`
- `GET /api/screens`
- `POST /api/screens`
- `PUT /api/screens/:id`
- `GET /api/player/:screenKey`
- `POST /api/player/:screenKey/heartbeat`
- `POST /api/player/:screenKey/events`
- `GET /api/player/status`
- `GET /api/player/events`
- `POST /api/maintenance/backup`

## Tizen Setup

For a Samsung Tizen Web App:

1. Open Tizen Studio.
2. Create or import a Tizen Web Application.
3. Copy the contents of `tv-app/`.
4. Edit `tv-app/js/config.js`.
5. Set:

```js
API_BASE_URL: 'http://<SERVER_IP>:4000',
SCREEN_KEY: 'display-1'
```

6. Build and install to the TV.

For URL Launcher, MagicInfo or browser mode, use:

```text
http://<SERVER_IP>:4000/player/display-1
```

## Security Notes

Baobab is designed for trusted local networks.

Before exposing it to the internet:

- use HTTPS behind a reverse proxy;
- change `ADMIN_PASSWORD`;
- set a long random `SESSION_SECRET`;
- restrict access to `/admin`;
- review `CORS_ORIGIN`;
- do not expose backup folders;
- understand that the TV player endpoint is public by design inside the LAN.

See `SECURITY.md`.

## Known Limitations

- Not a multi-tenant SaaS.
- No advanced analytics.
- No mobile app.
- No DRM.
- TV compatibility still depends on each TV browser/player engine.
- Very large videos may still perform poorly on weak TVs unless optimized.
- Blob playback can consume a lot of memory and should be used only when needed.

## Contributing

Pull requests are welcome. Please run:

```bash
npm run validate
```

See `CONTRIBUTING.md`.

## License

MIT. See `LICENSE`.
