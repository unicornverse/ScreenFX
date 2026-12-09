// Renders the Chrome Web Store images in store/ from the HTML templates in
// tools/store/templates. The real popup and settings page are embedded via
// iframes of harness copies that run on a fake chrome.* (stub.js).
//
//   node tools/store/build.mjs            render everything
//   node tools/store/build.mjs shot-1     render templates whose name contains "shot-1"

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const outDir = join(root, 'store');

const CHROME = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome'
].find((p) => p && existsSync(p));
if (!CHROME) throw new Error('Chrome not found; set CHROME=/path/to/chrome');

// 1. Harness copies of the extension pages.
for (const page of ['popup', 'options']) {
  let html = readFileSync(join(root, `${page}.html`), 'utf8');
  html = html.replace('<head>', '<head>\n  <base href="../../">');
  html = html.replace('<script', '<script src="tools/store/stub.js"></script>\n  <script');
  writeFileSync(join(here, `_${page}.html`), html);
}

// 2. Render each template. The size comes from <meta name="size" content="WxH">.
const filter = process.argv[2] || '';
const templates = readdirSync(join(here, 'templates'))
  .filter((f) => f.endsWith('.html') && f.includes(filter));

for (const file of templates) {
  const src = join(here, 'templates', file);
  const html = readFileSync(src, 'utf8');
  const [, w, h] = html.match(/name="size" content="(\d+)x(\d+)"/) || [];
  const out = html.match(/name="out" content="([^"]+)"/)?.[1];
  if (!w || !out) { console.warn(`skip ${file}: no size/out meta`); continue; }
  const target = join(outDir, out);
  execFileSync(CHROME, [
    '--headless=new',
    '--hide-scrollbars',
    '--disable-gpu',
    '--force-device-scale-factor=1',
    '--allow-file-access-from-files',
    '--force-color-profile=srgb',
    '--virtual-time-budget=4000',
    `--window-size=${w},${h}`,
    `--screenshot=${target}`,
    pathToFileURL(src).href
  ], { stdio: 'ignore' });
  console.log(`${out}  ${w}x${h}`);
}
