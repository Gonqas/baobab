import { db, createId, nowIso } from './db.js';
import { DEFAULT_TV_PROFILE } from './tvProfiles.js';

export function seedInitialData() {
  const timestamp = nowIso();

  let demoPlaylist = db.prepare('SELECT * FROM playlists WHERE name = ?').get('Demo playlist');
  if (!demoPlaylist) {
    const id = createId('pl');
    db.prepare(`
      INSERT INTO playlists (id, name, description, isActive, createdAt, updatedAt)
      VALUES (?, ?, ?, 1, ?, ?)
    `).run(id, 'Demo playlist', 'Initial playlist for local testing.', timestamp, timestamp);
    demoPlaylist = db.prepare('SELECT * FROM playlists WHERE id = ?').get(id);
  }

  const screens = [
    { name: 'Display 1', key: 'display-1' },
    { name: 'Display 2', key: 'display-2' }
  ];

  for (const screen of screens) {
    const existing = db.prepare('SELECT id FROM screens WHERE key = ?').get(screen.key);
    if (!existing) {
      db.prepare(`
        INSERT INTO screens (id, name, key, assignedPlaylistId, createdAt, updatedAt)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(createId('scr'), screen.name, screen.key, demoPlaylist.id, timestamp, timestamp);
    } else {
      db.prepare(`
        UPDATE screens
        SET playbackProfile = COALESCE(playbackProfile, ?),
            objectFit = COALESCE(objectFit, 'cover'),
            blobPlayback = COALESCE(blobPlayback, 'auto')
        WHERE key = ?
      `).run(DEFAULT_TV_PROFILE, screen.key);
    }
  }
}
