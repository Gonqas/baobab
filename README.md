# Baobab

Baobab is an open-source local digital signage system for TVs, office screens, storefront displays and internal monitors.

It is designed to run first on a local network without paid cloud services. A small Node/SQLite backend stores videos, screens and playlists; a React admin panel manages content; and a lightweight HTML player runs on Smart TVs or normal browsers.

## Features

- Private admin panel with login.
- Upload MP4/WebM videos.
- Automatic video optimization for TV-friendly MP4 using ffmpeg.
- SQLite database.
- Playlist creation, ordering and item enable/disable.
- Multiple screens, each with its own public player URL.
- Full-screen TV player with polling, local playlist cache and recovery watchdog.
- Desktop app for Windows using Electron.
- Local backups as ZIP files.
- Works without Firebase, AWS or mandatory cloud hosting.

## Project Structure

- `backend/`: Express API, SQLite database, media serving, auth and video processing.
- `admin/`: React + Vite admin panel.
- `tv-app/`: framework-free TV player and optional Tizen `config.xml`.
- `desktop/`: Electron wrapper that starts the local backend and embeds the admin panel.
- `ops/video/`: optional video optimization helper scripts.

Uploaded videos are stored as files. They are not stored inside SQLite.

## Quick Start

Install dependencies:

```bash
npm install
```

Create backend config:

```powershell
Copy-Item backend/.env.example backend/.env
```

On macOS/Linux:

```bash
cp backend/.env.example backend/.env
```

Edit `backend/.env` and set at least:

```env
ADMIN_USER=admin
ADMIN_PASSWORD=change-this-password
SESSION_SECRET=change-this-long-random-secret
PUBLIC_BASE_URL=http://localhost:4000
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

After uploading a video and adding it to a playlist, open:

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

For another device on the same network, replace `localhost` with the computer IP:

```text
http://192.168.1.50:4000/admin
http://192.168.1.50:4000/player/display-1
```

Set `PUBLIC_BASE_URL` in `backend/.env` to the LAN URL if you want generated player links to use that IP:

```env
PUBLIC_BASE_URL=http://192.168.1.50:4000
```

## Windows Desktop App

The Electron app starts or detects the backend, embeds the admin panel and provides simple controls for:

- server status;
- local IP detection;
- TV URLs;
- backups;
- video folder access;
- logs and diagnostics;
- video optimization.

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

## TV Player Compatibility

The player is intentionally plain HTML/CSS/JavaScript to maximize compatibility. It can run in:

- Samsung Tizen URL Launcher / Tizen Web App;
- LG webOS browser or web app wrappers;
- Android TV browsers;
- Chromium/Edge/Firefox for testing;
- any browser that supports `<video>`.

Important options live in `tv-app/js/config.js`:

```js
OBJECT_FIT: 'cover'
SMART_TV_SAFE_MODE: true
SINGLE_VIDEO_MODE: true
PRELOAD_NEXT_VIDEO: false
BLOB_PLAYBACK: true
```

Recommended defaults:

- Use `cover` for full-screen display.
- Use `contain` when videos must never be cropped: `/player/display-1?fit=contain`.
- Keep safe mode enabled on older TVs.
- Disable `BLOB_PLAYBACK` if TVs have little memory or videos are very large.

## Video Recommendations

For best TV compatibility:

- MP4 container;
- H.264 video;
- AAC audio, even if silent;
- 1920x1080 or lower;
- 30 fps or lower;
- constant or modest bitrate;
- `faststart` enabled.

Baobab can optimize videos automatically on upload when ffmpeg is available. The Windows desktop build bundles ffmpeg for this.

Manual optimization:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File ops/video/optimize-baobab-videos.ps1 -InputPath "C:\Videos"
```

## Tizen Setup

For a Samsung Tizen Web App:

1. Open Tizen Studio.
2. Create or import a Tizen Web Application.
3. Copy the contents of `tv-app/`.
4. Edit `tv-app/js/config.js`.
5. Set:

```js
API_BASE_URL: 'http://192.168.1.50:4000',
SCREEN_KEY: 'display-1'
```

6. Build and install to the TV.

For URL Launcher / browser mode, use:

```text
http://192.168.1.50:4000/player/display-1
```

## Troubleshooting

If the TV opens the page but does not play video:

- confirm the TV URL uses the server LAN IP, not `localhost`;
- open `/api/player/display-1` from another device and check the returned video URL;
- confirm the media URL responds with `206 Partial Content` and `Accept-Ranges: bytes`;
- optimize the video to H.264/AAC MP4;
- try `?fit=contain`;
- try `?blob=0` if the TV has low memory;
- clear the TV browser/app cache after player updates.

If the admin cannot log in:

- confirm the backend is running;
- check `backend/.env`;
- open `http://localhost:4000/api/health`;
- verify `ADMIN_USER` and `ADMIN_PASSWORD`.

## Security Notes

Baobab is designed for trusted local networks by default.

Before exposing it to the internet:

- use HTTPS behind a reverse proxy;
- change `ADMIN_PASSWORD`;
- set a long random `SESSION_SECRET`;
- review CORS settings;
- avoid public write access to media folders.

## Open Source Roadmap

Good future improvements:

- per-screen compatibility profiles;
- first-run setup wizard;
- stronger media validation with ffprobe;
- documented Docker deployment;
- better LG/webOS testing notes;
- resumable/chunked uploads for very large files;
- role-based users;
- GitHub Actions CI and release automation.

## License

MIT. See `LICENSE`.
