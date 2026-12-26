import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { build } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

/**
 * Escapes closing script/style tags so inline bundles can never terminate their
 * enclosing HTML element prematurely.
 */
function escapeInlineScript(js) {
  return js.replace(/<\/script/gi, '<\\/script');
}

function escapeInlineStyle(css) {
  return css.replace(/<\/style/gi, '<\\/style');
}

export async function buildOfflineHtml() {
  const result = await build({
    root: rootDir,
    configFile: false,
    logLevel: 'warn',
    plugins: [react(), tailwindcss()],
    define: {
      'process.env.NODE_ENV': JSON.stringify('production'),
      __IS_OFFLINE_HTML__: 'true',
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': rootDir,
      },
    },
    build: {
      write: false,
      sourcemap: false,
      minify: 'esbuild',
      cssCodeSplit: false,
      assetsInlineLimit: 100_000_000,
      rollupOptions: {
        input: path.resolve(rootDir, 'src/main.tsx'),
        output: {
          format: 'iife',
          name: 'GhalebsazOfflineApp',
          inlineDynamicImports: true,
          entryFileNames: 'bundle.js',
          assetFileNames: 'bundle.[ext]',
        },
      },
    },
  });

  const outputs = Array.isArray(result) ? result : [result];
  let jsCode = '';
  let cssCode = '';

  for (const out of outputs) {
    if (!out || !('output' in out)) continue;
    for (const chunk of out.output) {
      if (chunk.type === 'chunk' && chunk.isEntry) {
        jsCode += chunk.code;
      } else if (chunk.type === 'asset' && String(chunk.fileName).endsWith('.css')) {
        cssCode +=
          typeof chunk.source === 'string'
            ? chunk.source
            : Buffer.from(chunk.source).toString('utf8');
      }
    }
  }

  if (!jsCode) {
    throw new Error('Offline HTML build failed: no entry JS bundle emitted.');
  }

  const offlineHtml = `<!doctype html>
<html lang="fa" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>قالب‌ساز هوشمند (نسخه آفلاین) | طراحی قالب جعبه و چیدمان بهینه مقوا</title>
    <style>
      :root {
        --font-sans: "Vazirmatn", "Segoe UI", Tahoma, "IRANSans", system-ui, -apple-system, sans-serif;
        --font-mono: "JetBrains Mono", Consolas, ui-monospace, SFMono-Regular, monospace;
      }
${escapeInlineStyle(cssCode)}
    </style>
  </head>
  <body class="bg-slate-50 text-slate-900 antialiased selection:bg-blue-100 selection:text-blue-900">
    <div id="root"></div>
    <script id="offline-initial-state">window.__INITIAL_CAD_STATE__ = null;</script>
    <script id="offline-app-bundle">
${escapeInlineScript(jsCode)}
    </script>
  </body>
</html>
`;

  const publicDir = path.resolve(rootDir, 'public');
  const distDir = path.resolve(rootDir, 'dist');
  fs.mkdirSync(publicDir, { recursive: true });
  const publicOut = path.join(publicDir, 'ghalebsaz-offline.html');
  fs.writeFileSync(publicOut, offlineHtml, 'utf8');

  if (fs.existsSync(distDir)) {
    const distOut = path.join(distDir, 'ghalebsaz-offline.html');
    fs.writeFileSync(distOut, offlineHtml, 'utf8');
  }

  const kb = (Buffer.byteLength(offlineHtml, 'utf8') / 1024).toFixed(1);
  console.log(`[offline-html] Built standalone offline HTML (${kb} KB) -> public/ghalebsaz-offline.html`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  buildOfflineHtml().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
