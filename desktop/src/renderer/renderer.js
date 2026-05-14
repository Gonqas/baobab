const api = window.baobabDesktop;

const state = {
  status: null,
  screens: [],
  logs: [],
  optimizing: false,
  optimizeLogs: [],
  optimizedFolder: '',
  currentAdminUrl: ''
};

const els = {
  serverPill: document.getElementById('serverPill'),
  serverText: document.getElementById('serverText'),
  serverStatusText: document.getElementById('serverStatusText'),
  ipSelect: document.getElementById('ipSelect'),
  openToolsBtn: document.getElementById('openToolsBtn'),
  closeToolsBtn: document.getElementById('closeToolsBtn'),
  toolsPanel: document.getElementById('toolsPanel'),
  drawerBackdrop: document.getElementById('drawerBackdrop'),
  openBrowserBtn: document.getElementById('openBrowserBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  helpBtn: document.getElementById('helpBtn'),
  screenList: document.getElementById('screenList'),
  startBtn: document.getElementById('startBtn'),
  restartBtn: document.getElementById('restartBtn'),
  stopBtn: document.getElementById('stopBtn'),
  offlineStartBtn: document.getElementById('offlineStartBtn'),
  retryBtn: document.getElementById('retryBtn'),
  backupBtn: document.getElementById('backupBtn'),
  optimizeVideosBtn: document.getElementById('optimizeVideosBtn'),
  backupFolderBtn: document.getElementById('backupFolderBtn'),
  mediaFolderBtn: document.getElementById('mediaFolderBtn'),
  diagnosticsBtn: document.getElementById('diagnosticsBtn'),
  diagnosticsRestartBtn: document.getElementById('diagnosticsRestartBtn'),
  diagnosticsDialog: document.getElementById('diagnosticsDialog'),
  closeDiagnosticsBtn: document.getElementById('closeDiagnosticsBtn'),
  optimizeDialog: document.getElementById('optimizeDialog'),
  closeOptimizeBtn: document.getElementById('closeOptimizeBtn'),
  optimizeStatusText: document.getElementById('optimizeStatusText'),
  optimizeProgressBox: document.getElementById('optimizeProgressBox'),
  openOptimizedFolderBtn: document.getElementById('openOptimizedFolderBtn'),
  copyOptimizeLogsBtn: document.getElementById('copyOptimizeLogsBtn'),
  diagnosticsStatusValue: document.getElementById('diagnosticsStatusValue'),
  copyLogsBtn: document.getElementById('copyLogsBtn'),
  logsBox: document.getElementById('logsBox'),
  portValue: document.getElementById('portValue'),
  adminUrlValue: document.getElementById('adminUrlValue'),
  adminView: document.getElementById('adminView'),
  offlineView: document.getElementById('offlineView'),
  settingsDialog: document.getElementById('settingsDialog'),
  helpDialog: document.getElementById('helpDialog'),
  closeHelpBtn: document.getElementById('closeHelpBtn'),
  settingsForm: document.getElementById('settingsForm'),
  configPort: document.getElementById('configPort'),
  configAdminUser: document.getElementById('configAdminUser'),
  configAdminPassword: document.getElementById('configAdminPassword'),
  configPublicBaseUrl: document.getElementById('configPublicBaseUrl'),
  configMediaDir: document.getElementById('configMediaDir'),
  configMaxUploadMb: document.getElementById('configMaxUploadMb')
};

api.onStatus((status) => {
  state.status = status;
  renderStatus();
});

api.onLog((line) => {
  state.logs.push(line);
  if (state.logs.length > 160) state.logs.shift();
  if (state.optimizing) {
    state.optimizeLogs.push(line);
    if (state.optimizeLogs.length > 220) state.optimizeLogs.shift();
    renderOptimizeProgress();
  }
  renderLogs();
});

boot();

async function boot() {
  bindEvents();
  await refreshAll();
  window.setInterval(refreshAll, 8000);
}

function bindEvents() {
  els.startBtn.addEventListener('click', startServer);
  els.offlineStartBtn.addEventListener('click', startServer);
  els.restartBtn.addEventListener('click', restartServer);
  els.stopBtn.addEventListener('click', stopServer);
  els.retryBtn.addEventListener('click', refreshAll);
  els.openToolsBtn.addEventListener('click', openTools);
  els.closeToolsBtn.addEventListener('click', closeTools);
  els.drawerBackdrop.addEventListener('click', closeTools);
  els.openBrowserBtn.addEventListener('click', () => {
    if (state.status) api.openExternal(state.status.publicAdminUrl || state.status.adminUrl);
  });
  els.settingsBtn.addEventListener('click', openSettings);
  els.helpBtn.addEventListener('click', () => els.helpDialog.showModal());
  els.closeHelpBtn.addEventListener('click', () => els.helpDialog.close());
  els.backupBtn.addEventListener('click', createBackup);
  els.optimizeVideosBtn.addEventListener('click', optimizeVideos);
  els.backupFolderBtn.addEventListener('click', () => api.openBackupFolder());
  els.mediaFolderBtn.addEventListener('click', () => api.openMediaFolder());
  els.diagnosticsBtn.addEventListener('click', () => els.diagnosticsDialog.showModal());
  els.closeDiagnosticsBtn.addEventListener('click', () => els.diagnosticsDialog.close());
  els.closeOptimizeBtn.addEventListener('click', () => els.optimizeDialog.close());
  els.openOptimizedFolderBtn.addEventListener('click', () => {
    if (state.optimizedFolder) api.openPath(state.optimizedFolder);
  });
  els.copyOptimizeLogsBtn.addEventListener('click', () => api.copyText(state.optimizeLogs.join('\n')));
  els.diagnosticsRestartBtn.addEventListener('click', restartServer);
  els.copyLogsBtn.addEventListener('click', () => api.copyText(state.logs.join('\n')));
  els.ipSelect.addEventListener('change', async () => {
    await api.setIp(els.ipSelect.value);
    await refreshAll();
  });
  els.settingsForm.addEventListener('submit', saveSettings);

  els.adminView.addEventListener('did-finish-load', () => {
    if (state.status?.server === 'active') els.offlineView.classList.add('is-hidden');
  });

  els.adminView.addEventListener('did-fail-load', () => {
    els.offlineView.classList.remove('is-hidden');
  });
}

async function refreshAll() {
  state.status = await api.getStatus();
  state.logs = state.status.logs || state.logs;
  renderStatus();
  await loadScreens();
}

async function loadScreens() {
  const result = await api.getScreens();
  state.screens = result.screens || [];
  renderScreens();
}

function renderStatus() {
  const status = state.status;
  if (!status) return;

  els.serverPill.classList.toggle('is-active', status.server === 'active');
  els.serverPill.classList.toggle('is-stopped', status.server !== 'active');
  els.serverText.textContent = status.server === 'active' ? 'Sistema activo' : status.serverText;
  els.serverStatusText.textContent = status.serverText;
  els.diagnosticsStatusValue.textContent = status.health && status.health.ok ? 'Servidor activo y respondiendo' : (status.health.error || 'Servidor detenido');
  els.portValue.textContent = String(status.port || 4000);
  els.adminUrlValue.textContent = status.publicAdminUrl || status.adminUrl || '-';

  renderIps(status);
  renderLogs();

  if (status.server === 'active') {
    els.offlineView.classList.add('is-hidden');
    const target = status.adminUrl || 'http://localhost:4000/admin';
    if (!state.currentAdminUrl || !state.currentAdminUrl.startsWith(target)) {
      setAdminUrl(target);
    }
  } else {
    els.offlineView.classList.remove('is-hidden');
  }
}

function setAdminUrl(target) {
  if (!target || state.currentAdminUrl === target) return;
  state.currentAdminUrl = target;
  if (typeof els.adminView.loadURL === 'function') {
    els.adminView.loadURL(target);
  } else {
    els.adminView.src = target;
  }
}

function openTools() {
  els.toolsPanel.classList.add('is-open');
  els.drawerBackdrop.classList.add('is-open');
}

function closeTools() {
  els.toolsPanel.classList.remove('is-open');
  els.drawerBackdrop.classList.remove('is-open');
}

function renderIps(status) {
  const current = status.ip;
  const existing = Array.from(els.ipSelect.options).map((option) => option.value).join('|');
  const next = (status.ips || []).map((ip) => ip.address).join('|');
  if (existing === next && els.ipSelect.value === current) return;

  els.ipSelect.innerHTML = '';
  const ips = status.ips && status.ips.length ? status.ips : [{ address: current, name: 'Local' }];
  ips.forEach((item) => {
    const option = document.createElement('option');
    option.value = item.address;
    option.textContent = `${item.address} (${item.name})`;
    els.ipSelect.appendChild(option);
  });
  els.ipSelect.value = current;
}

function renderScreens() {
  els.screenList.innerHTML = '';
  if (!state.screens.length) {
    const empty = document.createElement('p');
    empty.className = 'empty-state';
    empty.textContent = 'Todavia no hay pantallas. Crea la primera desde la zona central, en Pantallas.';
    els.screenList.appendChild(empty);
    return;
  }
  state.screens.forEach((screen) => {
    const card = document.createElement('article');
    card.className = 'screen-card';
    card.innerHTML = `
      <strong></strong>
      <code></code>
      <span class="screen-profile"></span>
      <div class="screen-actions">
        <button type="button" data-action="copy">Copiar URL</button>
        <button type="button" data-action="open" class="secondary">Probar</button>
      </div>
    `;
    card.querySelector('strong').textContent = screen.name || screen.key;
    card.querySelector('code').textContent = screen.url;
    card.querySelector('.screen-profile').textContent = screen.playerProfile?.label || screen.playbackProfile || 'TV profile';
    card.querySelector('[data-action="copy"]').addEventListener('click', () => api.copyText(screen.url));
    card.querySelector('[data-action="open"]').addEventListener('click', () => api.openExternal(screen.url));
    els.screenList.appendChild(card);
  });
}

function renderLogs() {
  els.logsBox.textContent = state.logs.slice(-80).join('\n');
  els.logsBox.scrollTop = els.logsBox.scrollHeight;
}

async function startServer() {
  setBusy('Encendiendo sistema...');
  const result = await api.startBackend();
  if (result && result.error) await showFriendlyError('No se pudo encender el sistema', result.error);
  await refreshAll();
}

async function restartServer() {
  setBusy('Reiniciando sistema...');
  const result = await api.restartBackend();
  if (result && result.error) await showFriendlyError('No se pudo reiniciar el sistema', result.error);
  await refreshAll();
}

async function stopServer() {
  setBusy('Apagando sistema...');
  await api.stopBackend();
  await refreshAll();
}

function setBusy(text) {
  els.serverText.textContent = text;
}

async function createBackup() {
  els.backupBtn.disabled = true;
  els.backupBtn.textContent = 'Guardando copia...';
  const result = await api.createBackup();
  els.backupBtn.disabled = false;
  els.backupBtn.textContent = 'Guardar copia';
  if (result.ok) {
    await api.showMessage({ type: 'info', title: 'Copia creada', message: 'La copia de seguridad se ha creado correctamente.' });
  } else {
    await showFriendlyError('No se pudo crear la copia', result.error || 'Revisa Diagnostico.');
  }
}

async function optimizeVideos() {
  els.optimizeVideosBtn.disabled = true;
  els.optimizeVideosBtn.textContent = 'Preparando...';
  state.optimizing = true;
  state.optimizeLogs = [];
  state.optimizedFolder = '';
  els.openOptimizedFolderBtn.disabled = true;
  els.optimizeStatusText.textContent = 'Elige la carpeta con los videos originales. La app creara copias preparadas para TV.';
  renderOptimizeProgress();
  els.optimizeDialog.showModal();

  const result = await api.optimizeVideos();

  state.optimizing = false;
  els.optimizeVideosBtn.disabled = false;
  els.optimizeVideosBtn.textContent = 'Preparar videos para TV';

  if (result.cancelled) {
    els.optimizeStatusText.textContent = 'Preparacion cancelada.';
    return;
  }

  if (result.ok) {
    state.optimizedFolder = result.outputPath || '';
    els.openOptimizedFolderBtn.disabled = !state.optimizedFolder;
    els.optimizeStatusText.textContent = 'Videos preparados. Sube al panel los archivos terminados en -tv.mp4.';
    await api.showMessage({
      type: 'info',
      title: 'Videos preparados para TV',
      message: `Se han creado copias optimizadas para TV. Ahora sube al panel los archivos terminados en -tv.mp4.\n\nCarpeta:\n${result.outputPath}`
    });
  } else {
    els.optimizeStatusText.textContent = 'No se pudieron optimizar los videos. Revisa el progreso o Diagnostico.';
    await showFriendlyError('No se pudieron optimizar los videos', result.error || 'Revisa Diagnostico.');
  }
}

function renderOptimizeProgress() {
  els.optimizeProgressBox.textContent = state.optimizeLogs.join('\n') || 'Esperando inicio...';
  els.optimizeProgressBox.scrollTop = els.optimizeProgressBox.scrollHeight;
}

async function openSettings() {
  const config = await api.getConfig();
  els.configPort.value = config.port || 4000;
  els.configAdminUser.value = config.adminUser || 'admin';
  els.configAdminPassword.value = config.adminPassword || '';
  els.configPublicBaseUrl.value = config.publicBaseUrl || '';
  els.configMediaDir.value = config.mediaDir || '';
  els.configMaxUploadMb.value = config.maxUploadMb || 500;
  els.settingsDialog.showModal();
}

async function saveSettings(event) {
  event.preventDefault();
  await api.saveConfig({
    port: els.configPort.value,
    adminUser: els.configAdminUser.value,
    adminPassword: els.configAdminPassword.value,
    publicBaseUrl: els.configPublicBaseUrl.value,
    mediaDir: els.configMediaDir.value,
    maxUploadMb: els.configMaxUploadMb.value
  });
  els.settingsDialog.close();
  await restartServer();
}

async function showFriendlyError(title, message) {
  await api.showMessage({
    type: 'error',
    title,
    message: message || 'Ha ocurrido un problema. Revisa Diagnostico o reinicia el servidor.'
  });
}
