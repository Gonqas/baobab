# Troubleshooting

## Admin Does Not Open

Check the backend:

```text
http://localhost:4000/api/health
```

If it does not answer:

- start the backend;
- check whether another program is using port `4000`;
- check `backend/.env`;
- check logs in the desktop app or terminal.

## Login Fails

Check:

- `ADMIN_USER`;
- `ADMIN_PASSWORD`;
- whether cookies are blocked;
- whether the admin panel is pointing to the right backend URL.

If Baobab generated a first-run password, check:

```text
backend/storage/first-run-admin.txt
```

## TV Shows the Waiting Screen

Check:

- screen exists in the admin;
- screen key in the URL is correct;
- a playlist is assigned;
- playlist is active;
- playlist has enabled items;
- videos are compatible or optimized.

## TV Plays on Computer but Not on TV

Use the admin Diagnostics page.

Healthy playback should show:

```text
TV connects -> playlist downloaded -> video requested -> 206 Partial Content
```

If the TV connects but does not request video:

- try the Low-Power profile;
- disable blob mode;
- clear TV cache;
- check the browser console if the TV allows it.

If video is requested but no `206 Partial Content` appears:

- check the media URL;
- check network/proxy/firewall behavior;
- confirm the TV is requesting `/media/...` from the same server IP.

If `206 Partial Content` appears but playback fails:

- optimize the video;
- avoid HEVC/H.265;
- reduce resolution/bitrate/FPS;
- try Direct Streaming profile;
- try Low-Power profile.

## Video Freezes After Some Time

- Optimize the video.
- Avoid 4K or high bitrate files.
- Disable blob mode for large files.
- Use a wired network if possible.
- Use the Low-Power profile on older displays.
- Check repeated `video_stalled` or `video_no_progress` events.

## Clipboard Copy Does Not Work

Some browsers restrict clipboard access on non-HTTPS IP addresses.

Baobab tries a fallback copy method, but if it still fails, select and copy the URL manually from the screen list.

## Installer Does Not Open

On Windows:

- check Windows Defender quarantine;
- run the app once as a normal user, not as administrator;
- check `%APPDATA%` for Baobab logs;
- reinstall from the latest GitHub Release.
