import { BoxParams, ClusterSize, GroupImpositionMode, SheetMargins } from './types';

export interface OfflineCadState {
  activeTab: 'sheet' | 'cluster' | 'dieline';
  params: BoxParams;
  selectedSheetId: string;
  margins: SheetMargins;
  groupMode: GroupImpositionMode;
  selectedClusterSize: ClusterSize;
}

declare global {
  interface Window {
    __INITIAL_CAD_STATE__?: Partial<OfflineCadState> | null;
  }
}

const STATE_SCRIPT_REGEX =
  /<script id="offline-initial-state">[\s\S]*?<\/script>/i;

/**
 * Safely encodes JSON for embedding inside an HTML <script> element.
 */
export function serializeStateForScript(state: OfflineCadState): string {
  return JSON.stringify(state)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Injects the user's current CAD design state into the standalone offline HTML template.
 */
export function injectInitialStateIntoOfflineHtml(
  htmlTemplate: string,
  state: OfflineCadState
): string {
  const replacement = `<script id="offline-initial-state">window.__INITIAL_CAD_STATE__ = ${serializeStateForScript(
    state
  )};</script>`;

  if (STATE_SCRIPT_REGEX.test(htmlTemplate)) {
    return htmlTemplate.replace(STATE_SCRIPT_REGEX, () => replacement);
  }
  return htmlTemplate.replace(
    /<div id="root"><\/div>/i,
    `<div id="root"></div>\n    ${replacement}`
  );
}

/**
 * Reads any pre-seeded CAD state embedded inside a downloaded offline HTML file.
 */
export function readInitialOfflineState(): Partial<OfflineCadState> | null {
  if (typeof window === 'undefined') return null;
  const raw = window.__INITIAL_CAD_STATE__;
  if (!raw || typeof raw !== 'object') return null;
  return raw;
}

/**
 * Reconstructs a clean standalone offline HTML document from the currently open
 * offline HTML document (used when running directly from file:// with no server).
 */
export function buildSelfOfflineHtmlFromDocument(
  state: OfflineCadState
): string | null {
  if (typeof document === 'undefined') return null;
  const bundleEl = document.getElementById('offline-app-bundle');
  if (!bundleEl || !bundleEl.textContent) return null;

  const styles = Array.from(document.querySelectorAll('head style'))
    .map((el) => el.textContent ?? '')
    .join('\n');

  const safeStyle = styles.replace(/<\/style/gi, '<\\/style');
  const safeBundle = bundleEl.textContent.replace(/<\/script/gi, '<\\/script');

  return `<!doctype html>
<html lang="fa" dir="rtl">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>قالب‌ساز هوشمند (نسخه آفلاین) | طراحی قالب جعبه و چیدمان بهینه مقوا</title>
    <style>
${safeStyle}
    </style>
  </head>
  <body class="bg-slate-50 text-slate-900 antialiased selection:bg-blue-100 selection:text-blue-900">
    <div id="root"></div>
    <script id="offline-initial-state">window.__INITIAL_CAD_STATE__ = ${serializeStateForScript(
      state
    )};</script>
    <script id="offline-app-bundle">
${safeBundle}
    </script>
  </body>
</html>
`;
}

/**
 * Fetches (or self-reconstructs when already offline) the standalone single-file
 * offline HTML app with the user's current design state embedded.
 */
export async function generateOfflineAppHtml(
  state: OfflineCadState
): Promise<string> {
  const selfHtml = buildSelfOfflineHtmlFromDocument(state);
  if (selfHtml) {
    return selfHtml;
  }

  const bundleUrl =
    typeof window !== 'undefined' && window.location.protocol === 'file:'
      ? './ghalebsaz-offline.html'
      : '/ghalebsaz-offline.html';

  const res = await fetch(bundleUrl, { cache: 'no-store' });
  if (!res.ok) {
    throw new Error(`Offline bundle HTTP ${res.status}`);
  }
  const template = await res.text();
  if (!template.includes('offline-app-bundle')) {
    throw new Error('Invalid offline HTML bundle');
  }
  return injectInitialStateIntoOfflineHtml(template, state);
}
