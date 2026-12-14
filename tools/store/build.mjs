// Renders the Chrome Web Store images in store/ from the HTML templates in
// tools/store/templates. The real popup and settings page are embedded via
// iframes of harness copies that run on a fake chrome.* (stub.js).
//
//   node tools/store/build.mjs            render everything
//   node tools/store/build.mjs shot-1     render templates whose name contains "shot-1"
//   node tools/store/build.mjs xmas       the Christmas edition (store/xmas/)

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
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
//    Chrome is driven over the DevTools pipe so the viewport is exactly WxH:
//    with --screenshot the window's inner height is smaller than --window-size,
//    and filtered SVG layers below that line were left unpainted.
const filter = process.argv[2] || '';
const templates = readdirSync(join(here, 'templates'))
  .filter((f) => f.endsWith('.html') && f.includes(filter));

const chrome = spawn(CHROME, [
  '--headless=new',
  '--remote-debugging-pipe',
  '--hide-scrollbars',
  '--disable-gpu',
  '--force-device-scale-factor=1',
  '--allow-file-access-from-files',
  '--force-color-profile=srgb',
  'about:blank'
], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
const toChrome = chrome.stdio[3], fromChrome = chrome.stdio[4];
let seq = 0, buf = Buffer.alloc(0);
const pending = new Map(), events = [];
fromChrome.on('data', (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  let i;
  while ((i = buf.indexOf(0)) >= 0) {
    const msg = JSON.parse(buf.subarray(0, i).toString('utf8'));
    buf = buf.subarray(i + 1);
    const p = msg.id && pending.get(msg.id);
    if (p) { pending.delete(msg.id); msg.error ? p.reject(new Error(msg.error.message)) : p.resolve(msg.result); }
    else events.forEach((fn) => fn(msg));
  }
});
const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  toChrome.write(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }) + '\0');
});
const once = (method, sessionId) => new Promise((resolve) => {
  const fn = (m) => { if (m.method === method && m.sessionId === sessionId) { events.splice(events.indexOf(fn), 1); resolve(m.params); } };
  events.push(fn);
});

try {
  for (const file of templates) {
    const src = join(here, 'templates', file);
    const html = readFileSync(src, 'utf8');
    const [, w, h] = (html.match(/name="size" content="(\d+)x(\d+)"/) || []).map(Number);
    const out = html.match(/name="out" content="([^"]+)"/)?.[1];
    if (!w || !out) { console.warn(`skip ${file}: no size/out meta`); continue; }
    const target = join(outDir, out);
    mkdirSync(dirname(target), { recursive: true }); // out may name a subfolder, e.g. xmas/

    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: s } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: false }, s);
    await send('Page.enable', {}, s);
    const loaded = once('Page.loadEventFired', s);
    await send('Page.navigate', { url: pathToFileURL(src).href }, s);
    await loaded;
    // fonts, iframes (the popup / settings harness) and late layout
    await send('Runtime.evaluate', { expression: 'document.fonts.ready.then(() => new Promise((r) => setTimeout(r, 1500)))', awaitPromise: true }, s);
    const { data } = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: w, height: h, scale: 1 } }, s);
    writeFileSync(target, Buffer.from(data, 'base64'));
    await send('Target.closeTarget', { targetId });
    console.log(`${out}  ${w}x${h}`);
  }
} finally {
  chrome.kill();
}
