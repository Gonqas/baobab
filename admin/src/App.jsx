import React, { useEffect, useMemo, useState } from 'react';

function detectApiBaseUrl() {
  const configured = import.meta.env.VITE_API_BASE_URL;
  const origin = window.location.origin;
  const url = new URL(origin);

  if (url.port !== '5173' && window.location.pathname.startsWith('/admin')) {
    return origin.replace(/\/$/, '');
  }

  if (configured) {
    try {
      const configuredUrl = new URL(configured);
      const currentIsNetworkHost = !['localhost', '127.0.0.1', '::1'].includes(url.hostname);
      const configuredIsLocalhost = ['localhost', '127.0.0.1', '::1'].includes(configuredUrl.hostname);
      if (currentIsNetworkHost && configuredIsLocalhost) {
        return `${url.protocol}//${url.hostname}:4000`;
      }
    } catch (_error) {
      return configured.replace(/\/$/, '');
    }
    return configured.replace(/\/$/, '');
  }

  if (url.port === '5173') {
    url.port = '4000';
    return url.toString().replace(/\/$/, '');
  }
  return origin.replace(/\/$/, '');
}

const API_BASE = detectApiBaseUrl();

async function api(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      credentials: 'include',
      headers: options.body instanceof FormData ? undefined : { 'Content-Type': 'application/json' },
      ...options
    });
  } catch (_error) {
    throw new Error(`No se puede conectar con el servidor local. Comprueba que Baobab este abierto y que esta direccion responda: ${API_BASE}`);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'No se pudo completar la operacion.');
  return data;
}

const ADMIN_SECTIONS = new Set(['dashboard', 'videos', 'screens', 'playlists', 'preview', 'diagnostics']);

function initialSection() {
  const requested = new URLSearchParams(window.location.search).get('section');
  return ADMIN_SECTIONS.has(requested) ? requested : 'dashboard';
}

function formatSize(bytes) {
  if (!bytes) return '0 MB';
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function formatDuration(seconds) {
  if (!seconds) return 'Sin duracion';
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return `${minutes}:${String(rest).padStart(2, '0')}`;
}

function formatVideoSpecs(video) {
  const size = video.width && video.height ? `${video.width}x${video.height}` : 'Resolucion sin datos';
  const fps = video.fps ? `${Number(video.fps).toFixed(video.fps % 1 ? 1 : 0)} fps` : 'FPS sin datos';
  const codec = video.videoCodec ? String(video.videoCodec).toUpperCase() : 'Codec sin datos';
  const bitrate = video.bitrate ? `${Math.round(video.bitrate / 1000)} Mbps` : 'Bitrate sin datos';
  return `${codec} | ${size} | ${fps} | ${bitrate}`;
}

function formatRelative(seconds) {
  if (seconds === null || seconds === undefined) return 'Nunca';
  if (seconds < 60) return `hace ${seconds}s`;
  const minutes = Math.round(seconds / 60);
  return `hace ${minutes} min`;
}

async function copyText(text) {
  const value = String(text || '');
  if (!value) return false;

  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch (_error) {
    // En HTTP con IP local algunos navegadores bloquean Clipboard API.
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = value;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.left = '-9999px';
    textarea.style.top = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const copied = document.execCommand('copy');
    document.body.removeChild(textarea);
    return copied;
  } catch (_error) {
    return false;
  }
}

function reorderList(items, sourceId, targetId) {
  const sourceIndex = items.findIndex((item) => item.id === sourceId);
  const targetIndex = items.findIndex((item) => item.id === targetId);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return items;
  const next = [...items];
  const [moved] = next.splice(sourceIndex, 1);
  next.splice(targetIndex, 0, moved);
  return next;
}

async function readVideoMetadata(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.playsInline = true;

    function done(result) {
      URL.revokeObjectURL(url);
      resolve(result);
    }

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : null;
      const captureAt = duration && duration > 2 ? 1 : 0;
      video.currentTime = captureAt;
    };

    video.onseeked = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 640;
        canvas.height = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * canvas.width)) || 360;
        const context = canvas.getContext('2d');
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => {
          done({ duration: video.duration || null, thumbnailBlob: blob });
        }, 'image/jpeg', 0.82);
      } catch (_error) {
        done({ duration: video.duration || null, thumbnailBlob: null });
      }
    };

    video.onerror = () => done({ duration: null, thumbnailBlob: null });
    video.src = url;
  });
}

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/api/auth/me')
      .then((data) => setUser(data.user))
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="center-shell">Cargando Baobab...</div>;
  if (!user) return <Login onLogin={setUser} />;
  return <AdminShell user={user} onLogout={() => setUser(null)} error={error} setError={setError} />;
}

function Login({ onLogin }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await api('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password })
      });
      onLogin(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="login-page">
      <form className="login-box" onSubmit={submit}>
        <div className="brand-wordmark login-logo">Baobab</div>
        <p className="eyebrow">Carteleria digital libre</p>
        <h1>Panel TV</h1>
        <label>
          Usuario
          <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
        </label>
        <label>
          Contrasena
          <input value={password} onChange={(event) => setPassword(event.target.value)} type="password" autoComplete="current-password" />
        </label>
        {error && <p className="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Entrando...' : 'Entrar'}</button>
      </form>
    </main>
  );
}

function AdminShell({ user, onLogout, error, setError }) {
  const [section, setSectionState] = useState(initialSection);
  const [videos, setVideos] = useState([]);
  const [screens, setScreens] = useState([]);
  const [playlists, setPlaylists] = useState([]);
  const [playerStatus, setPlayerStatus] = useState([]);
  const [tvProfiles, setTvProfiles] = useState([]);
  const [selectedPlaylistId, setSelectedPlaylistId] = useState('');
  const [selectedPlaylist, setSelectedPlaylist] = useState(null);
  const [notice, setNotice] = useState('');

  async function loadData(playlistId = selectedPlaylistId) {
    setError('');
    const [videosData, screensData, playlistsData, statusData, profilesData] = await Promise.all([
      api('/api/videos'),
      api('/api/screens'),
      api('/api/playlists'),
      api('/api/player/status').catch(() => ({ screens: [] })),
      api('/api/player/profiles').catch(() => ({ profiles: [] }))
    ]);
    setVideos(videosData.videos);
    setScreens(screensData.screens);
    setPlaylists(playlistsData.playlists);
    setPlayerStatus(statusData.screens);
    setTvProfiles(profilesData.profiles);
    const idToLoad = playlistId || playlistsData.playlists[0]?.id || '';
    setSelectedPlaylistId(idToLoad);
    if (idToLoad) {
      const playlistData = await api(`/api/playlists/${idToLoad}`);
      setSelectedPlaylist(playlistData.playlist);
    } else {
      setSelectedPlaylist(null);
    }
  }

  useEffect(() => {
    loadData().catch((err) => setError(err.message));
  }, []);

  function setSection(nextSection) {
    setSectionState(nextSection);
    const nextUrl = new URL(window.location.href);
    nextUrl.searchParams.set('section', nextSection);
    window.history.replaceState({}, '', nextUrl);
  }

  async function logout() {
    await api('/api/auth/logout', { method: 'POST' }).catch(() => null);
    onLogout();
  }

  const stats = useMemo(() => ({
    videos: videos.length,
    screens: screens.length,
    playlists: playlists.length,
    assigned: screens.filter((screen) => screen.assignedPlaylistId).length,
    online: playerStatus.filter((screen) => screen.isOnline).length
  }), [videos, screens, playlists, playerStatus]);

  const context = {
    videos,
    screens,
    playlists,
    playerStatus,
    tvProfiles,
    selectedPlaylist,
    selectedPlaylistId,
    setSelectedPlaylistId,
    loadData,
    setError,
    setNotice
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div>
          <div className="brand-wordmark sidebar-logo">Baobab</div>
          <p className="muted">Digital signage</p>
        </div>
        <nav>
          {[
            ['dashboard', 'Dashboard'],
            ['videos', 'Videos'],
            ['screens', 'Pantallas'],
            ['playlists', 'Playlists'],
            ['preview', 'Vista previa'],
            ['diagnostics', 'Diagnostico']
          ].map(([id, label]) => (
            <button key={id} className={section === id ? 'active' : ''} onClick={() => setSection(id)}>{label}</button>
          ))}
        </nav>
        <button className="ghost" onClick={logout}>Salir</button>
      </aside>
      <main className="content">
        <header className="topbar">
          <div>
            <p className="eyebrow">Baobab digital signage</p>
            <h1>{titleFor(section)}</h1>
          </div>
          <p className="user-pill">{user.username}</p>
        </header>
        {error && <p className="alert">{error}</p>}
        {notice && <p className="notice">{notice}</p>}
        {section === 'dashboard' && <Dashboard stats={stats} screens={screens} playerStatus={playerStatus} />}
        {section === 'videos' && <Videos {...context} />}
        {section === 'screens' && <Screens {...context} />}
        {section === 'playlists' && <Playlists {...context} />}
        {section === 'preview' && <Preview screens={screens} />}
        {section === 'diagnostics' && <Diagnostics setError={setError} setNotice={setNotice} />}
      </main>
    </div>
  );
}

function titleFor(section) {
  return {
    dashboard: 'Dashboard',
    videos: 'Videos',
    screens: 'Pantallas',
    playlists: 'Playlists',
    preview: 'Vista previa',
    diagnostics: 'Diagnostico'
  }[section];
}

function Dashboard({ stats, screens, playerStatus }) {
  return (
    <>
      <section className="stats-grid">
        <Stat label="Videos subidos" value={stats.videos} />
        <Stat label="Pantallas" value={stats.screens} />
        <Stat label="Playlists" value={stats.playlists} />
        <Stat label="TVs conectadas" value={`${stats.online}/${stats.screens}`} />
      </section>
      <section className="panel daily-panel">
        <div>
          <h2>Uso diario en oficina</h2>
          <p className="helper-text">El flujo normal es: subir videos, anadirlos a una playlist y asignar esa playlist a cada pantalla.</p>
        </div>
        <div className="quick-steps">
          <article><strong>1. Videos</strong><span>Sube los MP4. El sistema intenta prepararlos para Smart TV.</span></article>
          <article><strong>2. Playlists</strong><span>Anade videos, ordenalos y deja activos solo los que quieras emitir.</span></article>
          <article><strong>3. Pantallas</strong><span>Asigna la playlist y copia la URL si hay que configurar la TV.</span></article>
        </div>
      </section>
      <section className="panel">
        <h2>Estado de pantallas</h2>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Estado</th><th>Nombre</th><th>Key</th><th>Playlist</th><th>Reproduciendo</th><th>URL</th></tr></thead>
            <tbody>
              {screens.map((screen) => {
                const status = playerStatus.find((item) => item.key === screen.key);
                return (
                  <tr key={screen.id}>
                    <td><StatusBadge status={status} /></td>
                    <td>{screen.name}</td>
                    <td><code>{screen.key}</code></td>
                    <td>{screen.playlistName || 'Sin asignar'}</td>
                    <td>{status?.currentTitle || 'Sin datos'}</td>
                    <td><code>{screen.playerUrl || `${API_BASE}/player/${screen.key}`}</code></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function Stat({ label, value }) {
  return <article className="stat"><span>{label}</span><strong>{value}</strong></article>;
}

function StatusBadge({ status }) {
  if (!status?.lastSeenAt) return <span className="status offline">Sin senal</span>;
  return <span className={status.isOnline ? 'status online' : 'status stale'}>{status.isOnline ? 'Online' : 'Sin senal'} | {formatRelative(status.secondsSinceSeen)}</span>;
}

function VideoTvBadge({ video }) {
  if (video.optimizationStatus === 'optimized') return <span className="status online">Optimizado TV</span>;
  if (video.tvReady) return <span className="status online">Listo TV</span>;
  if (video.compatibilityStatus === 'unsupported') return <span className="status error">No compatible</span>;
  if (video.optimizationStatus === 'needs_optimization') return <span className="status stale">Optimizar</span>;
  return <span className="status offline">Sin analizar</span>;
}

function formatCompatibilityIssues(video) {
  if (!video.compatibilityIssues?.length) return video.optimizationMessage || 'Sin avisos de compatibilidad.';
  return video.compatibilityIssues.map((issue) => issue.message || issue.code).join(' ');
}

function Videos({ videos, loadData, setError, setNotice }) {
  const [title, setTitle] = useState('');
  const [file, setFile] = useState(null);
  const [metadata, setMetadata] = useState(null);
  const [thumbPreviewUrl, setThumbPreviewUrl] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!metadata?.thumbnailBlob) {
      setThumbPreviewUrl('');
      return undefined;
    }
    const url = URL.createObjectURL(metadata.thumbnailBlob);
    setThumbPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [metadata?.thumbnailBlob]);

  async function chooseFile(event) {
    const selected = event.target.files?.[0] || null;
    setFile(selected);
    setMetadata(null);
    if (selected) {
      const nextMetadata = await readVideoMetadata(selected);
      setMetadata(nextMetadata);
      if (!title) setTitle(selected.name.replace(/\.[^.]+$/, ''));
    }
  }

  async function upload(event) {
    event.preventDefault();
    if (!file) return setError('Selecciona un video MP4 o WebM.');
    setBusy(true);
    setError('');
    const formData = new FormData();
    formData.append('title', title);
    formData.append('duration', metadata?.duration || '');
    formData.append('optimizeForTv', 'true');
    formData.append('video', file);
    if (metadata?.thumbnailBlob) formData.append('thumbnail', metadata.thumbnailBlob, 'thumbnail.jpg');
    try {
      await api('/api/videos/upload', { method: 'POST', body: formData });
      setTitle('');
      setFile(null);
      setMetadata(null);
      setThumbPreviewUrl('');
      event.target.reset();
      setNotice('Video subido y preparado para Smart TV.');
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(id) {
    if (!confirm('Eliminar este video tambien lo quitara de las playlists.')) return;
    try {
      await api(`/api/videos/${id}`, { method: 'DELETE' });
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  }

  async function optimize(id) {
    setBusy(true);
    setError('');
    try {
      await api(`/api/videos/${id}/optimize`, { method: 'POST' });
      setNotice('Video optimizado para TV.');
      await loadData();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section className="panel">
        <h2>Subir video</h2>
        <form className="form-grid upload-grid" onSubmit={upload}>
          <label>Titulo<input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Atico luminoso en venta" /></label>
          <label>Archivo MP4/WebM<input type="file" accept="video/mp4,video/webm" onChange={chooseFile} /></label>
          <div className="upload-preview">
            {thumbPreviewUrl ? <img src={thumbPreviewUrl} alt="" /> : <span>Miniatura automatica</span>}
            <small>{formatDuration(metadata?.duration)}</small>
          </div>
          <button className="primary" disabled={busy}>{busy ? 'Subiendo y preparando...' : 'Subir y preparar para TV'}</button>
        </form>
        <p className="helper-text">El panel convierte el video a MP4 H.264 1080p para que vaya mas fluido en Smart TVs.</p>
      </section>
      <section className="panel">
        <h2>Videos subidos</h2>
        <div className="table-wrap">
          <table>
            <thead><tr><th>Miniatura</th><th>Titulo</th><th>Estado TV</th><th>Detalles</th><th>Duracion</th><th>Tamano</th><th>URL</th><th>Acciones</th></tr></thead>
            <tbody>
              {videos.map((video) => (
                <tr key={video.id}>
                  <td>{video.thumbnailUrl ? <img className="thumb" src={video.thumbnailUrl} alt="" /> : <span className="thumb placeholder">Sin imagen</span>}</td>
                  <td>{video.title}</td>
                  <td><VideoTvBadge video={video} /></td>
                  <td><span className="spec-line">{formatVideoSpecs(video)}</span><small>{formatCompatibilityIssues(video)}</small></td>
                  <td>{formatDuration(video.duration)}</td>
                  <td>{formatSize(video.size)}</td>
                  <td><a href={video.url} target="_blank">Abrir</a></td>
                  <td className="actions-cell">
                    {!video.tvReady && <button disabled={busy} onClick={() => optimize(video.id)}>Optimizar para TV</button>}
                    <button className="danger" onClick={() => remove(video.id)}>Eliminar</button>
                  </td>
                </tr>
              ))}
              {!videos.length && <tr><td colSpan="8">Todavia no hay videos.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function Screens({ screens, playlists, playerStatus, tvProfiles, loadData, setError, setNotice }) {
  const [name, setName] = useState('');
  const [key, setKey] = useState('');
  const [assignedPlaylistId, setAssignedPlaylistId] = useState('');
  const [playbackProfile, setPlaybackProfile] = useState('samsung-tizen');
  const [objectFit, setObjectFit] = useState('cover');
  const [blobPlayback, setBlobPlayback] = useState('auto');

  async function create(event) {
    event.preventDefault();
    try {
      await api('/api/screens', {
        method: 'POST',
        body: JSON.stringify({ name, key, assignedPlaylistId: assignedPlaylistId || null, playbackProfile, objectFit, blobPlayback })
      });
      setName('');
      setKey('');
      setAssignedPlaylistId('');
      setPlaybackProfile('samsung-tizen');
      setObjectFit('cover');
      setBlobPlayback('auto');
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  }

  async function update(screen, changes) {
    try {
      await api(`/api/screens/${screen.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...screen, ...changes })
      });
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  }

  async function remove(screen) {
    if (!confirm(`Eliminar ${screen.name}?`)) return;
    try {
      await api(`/api/screens/${screen.id}`, { method: 'DELETE' });
      await loadData();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <>
      <section className="panel">
        <h2>Nueva pantalla</h2>
        <form className="form-grid screen-form" onSubmit={create}>
          <label>Nombre<input value={name} onChange={(event) => setName(event.target.value)} placeholder="Display Lobby" /></label>
          <label>Key<input value={key} onChange={(event) => setKey(event.target.value)} placeholder="display-lobby" /></label>
          <label>Playlist
            <select value={assignedPlaylistId} onChange={(event) => setAssignedPlaylistId(event.target.value)}>
              <option value="">Sin asignar</option>
              {playlists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}
            </select>
          </label>
          <label>Perfil TV
            <select value={playbackProfile} onChange={(event) => setPlaybackProfile(event.target.value)}>
              {!tvProfiles.length && <option value="samsung-tizen">Samsung Tizen / MagicInfo / URL Launcher</option>}
              {tvProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
            </select>
          </label>
          <label>Ajuste de video
            <select value={objectFit} onChange={(event) => setObjectFit(event.target.value)}>
              <option value="cover">Cover: llenar pantalla</option>
              <option value="contain">Contain: no recortar</option>
            </select>
          </label>
          <label>Modo blob
            <select value={blobPlayback} onChange={(event) => setBlobPlayback(event.target.value)}>
              <option value="auto">Segun perfil</option>
              <option value="disabled">Desactivado</option>
              <option value="enabled">Activado solo si hace falta</option>
            </select>
          </label>
          <button className="primary">Crear pantalla</button>
        </form>
        <p className="helper-text">El modo blob puede ayudar en algunas Samsung antiguas, pero consume mucha memoria con videos grandes. Para empezar, usa streaming directo.</p>
      </section>
      <section className="panel">
        <h2>Pantallas</h2>
        <div className="screen-list">
          {screens.map((screen) => {
            const status = playerStatus.find((item) => item.key === screen.key);
            return (
              <article className="screen-row" key={screen.id}>
                <div>
                  <strong>{screen.name}</strong>
                  <code>{screen.key}</code>
                <span>{screen.playlistName || 'Sin playlist asignada'}</span>
                <small>{screen.playerProfile?.label || screen.playbackProfile} | {screen.objectFit} | blob {screen.blobPlayback}</small>
                <StatusBadge status={status} />
              </div>
              <select value={screen.assignedPlaylistId || ''} onChange={(event) => update(screen, { assignedPlaylistId: event.target.value || null })}>
                  <option value="">Sin asignar</option>
                  {playlists.map((playlist) => <option key={playlist.id} value={playlist.id}>{playlist.name}</option>)}
              </select>
              <select value={screen.playbackProfile || 'samsung-tizen'} onChange={(event) => update(screen, { playbackProfile: event.target.value })}>
                {!tvProfiles.length && <option value="samsung-tizen">Samsung Tizen / MagicInfo / URL Launcher</option>}
                {tvProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.label}</option>)}
              </select>
              <select value={screen.blobPlayback || 'auto'} onChange={(event) => update(screen, { blobPlayback: event.target.value })}>
                <option value="auto">Blob: perfil</option>
                <option value="disabled">Blob: no</option>
                <option value="enabled">Blob: si</option>
              </select>
                <button onClick={async () => {
                  const url = screen.playerUrl || `${API_BASE}/player/${screen.key}`;
                  const copied = await copyText(url);
                  setNotice(copied ? 'URL de reproduccion copiada.' : `No se pudo copiar automaticamente. URL: ${url}`);
                }}>Copiar URL</button>
                <button className="danger" onClick={() => remove(screen)}>Eliminar</button>
              </article>
            );
          })}
        </div>
      </section>
    </>
  );
}

function Playlists({ videos, playlists, selectedPlaylist, selectedPlaylistId, setSelectedPlaylistId, loadData, setError }) {
  const [newName, setNewName] = useState('');
  const [description, setDescription] = useState('');
  const [videoId, setVideoId] = useState('');
  const [draggedItemId, setDraggedItemId] = useState('');

  const totalDuration = selectedPlaylist?.items
    ?.filter((item) => item.enabled)
    .reduce((sum, item) => sum + (item.video.duration || 0), 0) || 0;

  async function create(event) {
    event.preventDefault();
    try {
      const data = await api('/api/playlists', {
        method: 'POST',
        body: JSON.stringify({ name: newName, description, isActive: true })
      });
      setNewName('');
      setDescription('');
      await loadData(data.playlist.id);
    } catch (err) {
      setError(err.message);
    }
  }

  async function select(id) {
    setSelectedPlaylistId(id);
    await loadData(id).catch((err) => setError(err.message));
  }

  async function updateMeta(changes) {
    try {
      await api(`/api/playlists/${selectedPlaylist.id}`, {
        method: 'PUT',
        body: JSON.stringify({ ...selectedPlaylist, ...changes })
      });
      await loadData(selectedPlaylist.id);
    } catch (err) {
      setError(err.message);
    }
  }

  async function addVideo(event) {
    event.preventDefault();
    if (!videoId) return setError('Selecciona un video para anadirlo.');
    try {
      await api(`/api/playlists/${selectedPlaylist.id}/items`, {
        method: 'POST',
        body: JSON.stringify({ videoId })
      });
      setVideoId('');
      await loadData(selectedPlaylist.id);
    } catch (err) {
      setError(err.message);
    }
  }

  async function saveItems(items) {
    await api(`/api/playlists/${selectedPlaylist.id}/items/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ items: items.map((item, index) => ({ id: item.id, sortOrder: index + 1, enabled: item.enabled })) })
    });
    await loadData(selectedPlaylist.id);
  }

  async function move(index, direction) {
    const next = [...selectedPlaylist.items];
    const target = index + direction;
    if (target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    await saveItems(next);
  }

  async function dropOn(targetId) {
    if (!draggedItemId) return;
    const next = reorderList(selectedPlaylist.items, draggedItemId, targetId);
    setDraggedItemId('');
    await saveItems(next);
  }

  async function toggle(item) {
    await saveItems(selectedPlaylist.items.map((candidate) => (
      candidate.id === item.id ? { ...candidate, enabled: !candidate.enabled } : candidate
    )));
  }

  async function removeItem(item) {
    await api(`/api/playlists/${selectedPlaylist.id}/items/${item.id}`, { method: 'DELETE' });
    await loadData(selectedPlaylist.id);
  }

  async function removePlaylist() {
    if (!selectedPlaylist || !confirm(`Eliminar playlist ${selectedPlaylist.name}?`)) return;
    await api(`/api/playlists/${selectedPlaylist.id}`, { method: 'DELETE' });
    await loadData('');
  }

  return (
    <>
      <section className="panel">
        <h2>Nueva playlist</h2>
        <form className="form-grid" onSubmit={create}>
          <label>Nombre<input value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="Playlist principal" /></label>
          <label>Descripcion<input value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Contenido destacado de la semana" /></label>
          <button className="primary">Crear playlist</button>
        </form>
      </section>
      <section className="two-column">
        <div className="panel">
          <h2>Playlists</h2>
          <div className="playlist-list">
            {playlists.map((playlist) => (
              <button key={playlist.id} className={playlist.id === selectedPlaylistId ? 'selected' : ''} onClick={() => select(playlist.id)}>
                <strong>{playlist.name}</strong>
                <span>{playlist.enabledItemCount || 0}/{playlist.itemCount || 0} videos activos</span>
              </button>
            ))}
          </div>
        </div>
        <div className="panel">
          {!selectedPlaylist ? <p>Selecciona o crea una playlist.</p> : (
            <>
              <div className="panel-heading">
                <div>
                  <h2>{selectedPlaylist.name}</h2>
                  <p className="muted">{selectedPlaylist.description || 'Sin descripcion'}</p>
                  <p className="playlist-total">Duracion activa aproximada: {formatDuration(totalDuration)}</p>
                </div>
                <label className="switch-line">
                  <input type="checkbox" checked={selectedPlaylist.isActive} onChange={(event) => updateMeta({ isActive: event.target.checked })} />
                  Activa
                </label>
              </div>
              <form className="inline-form" onSubmit={addVideo}>
                <select value={videoId} onChange={(event) => setVideoId(event.target.value)}>
                  <option value="">Seleccionar video</option>
                  {videos.map((video) => (
                    <option key={video.id} value={video.id} disabled={!video.tvReady}>
                      {video.title}{video.tvReady ? '' : ' - necesita optimizar'}
                    </option>
                  ))}
                </select>
                <button className="primary">Anadir</button>
              </form>
              <div className="playlist-items">
                {selectedPlaylist.items.map((item, index) => (
                  <article
                    className={item.enabled ? 'playlist-item' : 'playlist-item disabled'}
                    key={item.id}
                    draggable
                    onDragStart={() => setDraggedItemId(item.id)}
                    onDragOver={(event) => event.preventDefault()}
                    onDrop={() => dropOn(item.id)}
                  >
                    <span className="order">{index + 1}</span>
                    {item.video.thumbnailUrl ? <img className="thumb" src={item.video.thumbnailUrl} alt="" /> : <span className="thumb placeholder">Sin imagen</span>}
                    <div>
                      <strong>{item.video.title}</strong>
                      <span>{item.video.originalName} | {formatDuration(item.video.duration)}</span>
                      <VideoTvBadge video={item.video} />
                    </div>
                    <button onClick={() => move(index, -1)}>Subir</button>
                    <button onClick={() => move(index, 1)}>Bajar</button>
                    <button onClick={() => toggle(item)}>{item.enabled ? 'Desactivar' : 'Activar'}</button>
                    <button className="danger" onClick={() => removeItem(item)}>Quitar</button>
                  </article>
                ))}
                {!selectedPlaylist.items.length && <p className="empty">Anade videos para empezar a reproducir esta playlist.</p>}
              </div>
              <button className="danger subtle" onClick={removePlaylist}>Eliminar playlist</button>
            </>
          )}
        </div>
      </section>
    </>
  );
}

function Preview({ screens }) {
  const [screenKey, setScreenKey] = useState(screens[0]?.key || '');
  const selectedScreen = screens.find((screen) => screen.key === screenKey);
  const url = selectedScreen?.playerUrl || (screenKey ? `${API_BASE}/player/${screenKey}` : '');

  return (
    <section className="panel">
      <h2>Vista previa del reproductor</h2>
      <div className="inline-form">
        <select value={screenKey} onChange={(event) => setScreenKey(event.target.value)}>
          <option value="">Selecciona pantalla</option>
          {screens.map((screen) => <option key={screen.id} value={screen.key}>{screen.name}</option>)}
        </select>
        {url && <button onClick={() => window.open(url, '_blank')}>Abrir en pestana</button>}
      </div>
      {url ? <iframe className="preview-frame" src={url} title="Vista previa TV" /> : <p>Selecciona una pantalla para ver su URL de reproduccion.</p>}
    </section>
  );
}

function Diagnostics({ setError, setNotice }) {
  const [status, setStatus] = useState([]);
  const [events, setEvents] = useState([]);
  const [backups, setBackups] = useState([]);
  const [busy, setBusy] = useState(false);
  const problemVideos = useMemo(() => {
    const relevantTypes = new Set(['video_stalled', 'video_no_progress', 'video_start_timeout', 'video_error', 'video_error_watchdog', 'video_resume_failed']);
    const grouped = new Map();
    events.filter((event) => relevantTypes.has(event.type)).forEach((event) => {
      const item = event.details?.item || {};
      const title = item.title || event.details?.currentTitle || event.details?.itemId || 'Video sin identificar';
      const key = item.id || title;
      const current = grouped.get(key) || { title, count: 0, lastType: event.type, lastSeen: event.createdAt, screenKey: event.screenKey };
      current.count += 1;
      current.lastType = event.type;
      current.lastSeen = event.createdAt;
      current.screenKey = event.screenKey;
      grouped.set(key, current);
    });
    return Array.from(grouped.values()).sort((a, b) => b.count - a.count).slice(0, 6);
  }, [events]);

  async function load() {
    const [statusData, eventsData, backupsData] = await Promise.all([
      api('/api/player/status'),
      api('/api/player/events?limit=80'),
      api('/api/maintenance/backups')
    ]);
    setStatus(statusData.screens);
    setEvents(eventsData.events);
    setBackups(backupsData.backups);
  }

  useEffect(() => {
    load().catch((err) => setError(err.message));
    const timer = window.setInterval(() => load().catch(() => null), 30000);
    return () => window.clearInterval(timer);
  }, []);

  async function createBackupNow() {
    setBusy(true);
    try {
      await api('/api/maintenance/backup', { method: 'POST' });
      setNotice('Backup creado correctamente.');
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function clearEvents() {
    if (!confirm('Vaciar el historial de eventos del reproductor?')) return;
    await api('/api/player/events', { method: 'DELETE' });
    await load();
  }

  return (
    <>
      <section className="panel">
        <div className="panel-heading">
          <div>
            <h2>Estado de reproductores</h2>
            <p className="muted">Cada TV envia una senal periodica mientras el player esta abierto.</p>
          </div>
          <button onClick={load}>Actualizar</button>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>TV conecta</th>
                <th>Playlist</th>
                <th>Video pedido</th>
                <th>206 bytes</th>
                <th>Codec</th>
                <th>IP TV</th>
                <th>Ultimo error</th>
              </tr>
            </thead>
            <tbody>
              {status.map((screen) => {
                const screenEvents = events.filter((event) => event.screenKey === screen.key);
                const playlistEvent = screenEvents.find((event) => event.type === 'playlist_loaded');
                const mediaEvent = screenEvents.find((event) => event.type === 'media_request');
                const partialEvent = screenEvents.find((event) => event.type === 'media_request' && event.details?.statusCode === 206);
                return (
                  <tr key={screen.key}>
                    <td><StatusBadge status={screen} /><small>{screen.name}</small></td>
                    <td>{playlistEvent ? 'Descargada' : (screen.playlistName || 'Sin datos')}<small>{screen.playlistName || 'Sin asignar'}</small></td>
                    <td>{mediaEvent ? 'Si' : 'Sin datos'}<small>{screen.currentVideoUrl || screen.currentTitle || 'Sin URL todavia'}</small></td>
                    <td>{partialEvent ? 'Correcto' : 'Sin confirmar'}<small>{partialEvent?.details?.contentRange || 'Esperando peticion Range'}</small></td>
                    <td>{screen.currentVideo ? formatVideoSpecs(screen.currentVideo) : 'Sin datos'}<small>{screen.currentVideo?.optimizationMessage || screen.currentVideo?.compatibilityStatus || ''}</small></td>
                    <td>{screen.ipAddress || 'Sin datos'}<small>{screen.userAgent || ''}</small></td>
                    <td>{screen.latestProblem?.message || 'Sin errores recientes'}<small>{screen.latestProblem ? `${screen.latestProblem.type} | ${new Date(screen.latestProblem.createdAt).toLocaleString()}` : ''}</small></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="helper-text">Para una TV sana deberias ver: conecta, playlist descargada, peticion de video y respuesta 206 Partial Content.</p>
      </section>
      {problemVideos.length > 0 && (
        <section className="panel">
          <div className="panel-heading">
            <div>
              <h2>Videos a revisar</h2>
              <p className="muted">Si un video aparece varias veces aqui, conviene optimizarlo o reemplazarlo.</p>
            </div>
          </div>
          <div className="event-list">
            {problemVideos.map((video) => (
              <article key={`${video.screenKey}-${video.title}`} className="event warning">
                <strong>{video.title}</strong>
                <span>{video.count} avisos recientes | {video.lastType} | {video.screenKey}</span>
                <small>{new Date(video.lastSeen).toLocaleString()}</small>
              </article>
            ))}
          </div>
        </section>
      )}
      <section className="two-column">
        <div className="panel">
          <div className="panel-heading">
            <h2>Backups</h2>
            <button className="primary" disabled={busy} onClick={createBackupNow}>{busy ? 'Creando...' : 'Crear backup'}</button>
          </div>
          <div className="backup-list">
            {backups.map((backup) => (
              <article key={backup.name}>
                <strong>{backup.name}</strong>
                <span>{formatSize(backup.size)} | {new Date(backup.createdAt).toLocaleString()}</span>
              </article>
            ))}
            {!backups.length && <p className="empty">Todavia no hay backups.</p>}
          </div>
        </div>
        <div className="panel">
          <div className="panel-heading">
            <h2>Eventos del player</h2>
            <button className="danger" onClick={clearEvents}>Vaciar</button>
          </div>
          <div className="event-list">
            {events.map((event) => (
              <article key={event.id} className={`event ${event.level}`}>
                <strong>{event.screenKey} | {event.type}</strong>
                <span>{event.message}</span>
                <small>{new Date(event.createdAt).toLocaleString()}</small>
              </article>
            ))}
            {!events.length && <p className="empty">Sin eventos registrados.</p>}
          </div>
        </div>
      </section>
    </>
  );
}

