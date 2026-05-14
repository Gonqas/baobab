const fs = require('node:fs');
const path = require('node:path');

const desktopDir = path.resolve(__dirname, '..');
const projectRoot = path.resolve(desktopDir, '..');
const pkg = require(path.join(desktopDir, 'package.json'));
const source = path.join(desktopDir, 'release-windows', `Baobab-Setup-${pkg.version}.exe`);
const target = path.join(projectRoot, `Baobab-Setup-${pkg.version}.exe`);

if (!fs.existsSync(source)) {
  throw new Error(`No se encontro el instalador generado: ${source}`);
}

fs.copyFileSync(source, target);
console.log(`[Baobab] Installer ready: ${target}`);
