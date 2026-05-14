const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const desktopDir = path.resolve(__dirname, '..');
const projectRoot = path.resolve(desktopDir, '..');
const runtimeDir = path.join(desktopDir, 'build', 'runtime');
const backendDir = path.join(projectRoot, 'backend');

fs.mkdirSync(runtimeDir, { recursive: true });

const nodeTarget = path.join(runtimeDir, 'node.exe');
fs.copyFileSync(process.execPath, nodeTarget);
console.log(`[Baobab] Node runtime included: ${nodeTarget}`);

console.log('[Baobab] Preparing backend runtime dependencies...');
execSync(`npm install --omit=dev --install-strategy=nested --prefix "${backendDir}"`, {
  cwd: projectRoot,
  stdio: 'inherit'
});
