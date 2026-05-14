# Windows Installer Guide

The Windows installer is the easiest way to use Baobab in a non-technical office.

## Download

Download the latest `Baobab-Setup-*.exe` from GitHub Releases:

```text
https://github.com/Gonqas/baobab/releases
```

## What the Installer Includes

- Electron desktop app.
- Local Node backend.
- Built admin panel.
- TV player files.
- ffmpeg for video optimization.

## Where Data Is Stored

The installed app stores runtime data in the current Windows user's application data folder. This keeps uploaded videos and the SQLite database outside the installation folder so updates do not wipe user content.

The app can open the media and backup folders from its tools panel.

## Daily Use

1. Open Baobab from the desktop or Start Menu.
2. Let the app start the local server.
3. Use the embedded admin panel to upload videos and manage playlists.
4. Copy the screen URL and open it on the TV.

## Updating

Install the newer version over the old one. User data should be preserved.

Before major updates, create a backup from the admin Diagnostics page or the desktop tools.

## Uninstalling

Use Windows "Add or remove programs".

The installer is configured not to delete user data automatically on uninstall. Remove app data manually only after making a backup.
