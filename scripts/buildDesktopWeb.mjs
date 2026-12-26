import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { buildOfflineHtml } from './buildOfflineHtml.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

function run() {
  console.log('[desktop-web] Building Vite production bundle with relative ./ paths for Electron...');
  execSync('npx vite build', {
    cwd: rootDir,
    stdio: 'inherit',
    env: {
      ...process.env,
      ELECTRON_BUILD: 'true',
    },
  });
}

async function main() {
  run();
  await buildOfflineHtml();

  const srcDist = path.join(rootDir, 'dist');
  const targetDist = path.join(rootDir, 'electron', 'app-dist');

  fs.rmSync(targetDist, { recursive: true, force: true });
  fs.cpSync(srcDist, targetDist, { recursive: true, force: true });

  const offlineHtmlSrc = path.join(rootDir, 'public', 'ghalebsaz-offline.html');
  const offlineHtmlDst = path.join(targetDist, 'ghalebsaz-offline.html');
  if (fs.existsSync(offlineHtmlSrc) && !fs.existsSync(offlineHtmlDst)) {
    fs.copyFileSync(offlineHtmlSrc, offlineHtmlDst);
  }

  const indexHtml = fs.readFileSync(path.join(targetDist, 'index.html'), 'utf8');
  if (!indexHtml.includes('./assets/')) {
    throw new Error('Expected relative ./assets/ paths in electron/app-dist/index.html');
  }

  console.log('[desktop-web] Staged Electron desktop bundle -> electron/app-dist');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
