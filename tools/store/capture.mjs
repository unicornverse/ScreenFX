// Captures real frames of each effect running on tools/store/demo/index.html,
// for the store screenshots. Drives headless Chrome over the DevTools
// protocol: screenshot the page (what captureVisibleTab would hand the
// effect), inject the runtime + effect modules, play, wait, screenshot again.
//
//   node tools/store/capture.mjs                 every effect
//   node tools/store/capture.mjs blackhole snap  just these

import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');
const outDir = join(here, 'art', 'fx');
mkdirSync(outDir, { recursive: true });

const CHROME = [process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome'].find((p) => p && existsSync(p));

// When to grab the frame (ms after play) and any extra page action.
const SHOTS = {
  blackhole:    { at: 5200 },
  snap:         { at: 4200 },
  prisonBars:   { at: 2200 },
  crack:        { at: 3000, seed: 8 },
  glitch:       { at: 700 },
  confetti:     { at: 9000 },
  fireworks:    { at: 5000 },
  bugs:         { at: 4200 },
  spiderman:    { at: 2400 },
  webShooter:   { at: 3200, clicks: [[330, 240], [900, 200], [1000, 520], [560, 560]] },
  underwater:   { at: 4200 },
  snowstorm:    { at: 5200 },
  thunderstorm: { at: 3000 },
  christmas:    { at: 5000, seed: 7 },
  // same pass later on: presents piled in the corners, two of them popped open
  christmasPop: { fx: 'christmas', at: 9600, seed: 7, clickAt: 7900, clicks: [[45, 738], [1170, 738], [237, 748]] },
  hair:         { at: 3000, dpr: 2, seed: 3 } // 2560x1600, so a close-up of the hair stays sharp
};
// "id" or "id@ms" (override the grab time; saves as id@ms.png for comparing)
const want = process.argv.slice(2);
const jobs = (want.length ? want : Object.keys(SHOTS)).map((arg) => {
  const [id, at] = arg.split('@');
  return { id, at: at ? Number(at) : null, name: at ? `${id}@${at}` : id };
});

const FILES = ['content.js', 'fx/blackhole.js', 'fx/snap.js', 'fx/prisonBars.js', 'fx/crack.js',
  'fx/glitch.js', 'fx/confetti.js', 'fx/fireworks.js', 'fx/bugs.js', 'fx/webs.js',
  'fx/underwater.js', 'fx/snowstorm.js', 'fx/thunderstorm.js', 'fx/christmas.js', 'fx/hair.js'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const PORT = 9337;
const profile = join(tmpdir(), 'screenick-capture-profile');
rmSync(profile, { recursive: true, force: true });

const chrome = spawn(CHROME, [
  '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  '--window-size=1280,800', '--hide-scrollbars', '--force-device-scale-factor=1',
  '--allow-file-access-from-files', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
  '--force-color-profile=srgb', 'about:blank'
], { stdio: 'ignore' });

let target;
for (let i = 0; i < 50 && !target; i++) {
  await sleep(200);
  try {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    target = list.find((t) => t.type === 'page');
  } catch { /* not up yet */ }
}
if (!target) { chrome.kill(); throw new Error('Chrome did not start'); }

const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let seq = 0;
const pending = new Map();
ws.addEventListener('message', (e) => {
  const msg = JSON.parse(e.data);
  if (msg.id && pending.has(msg.id)) {
    const { ok, fail } = pending.get(msg.id);
    pending.delete(msg.id);
    msg.error ? fail(new Error(msg.error.message)) : ok(msg.result);
  }
});
const send = (method, params = {}) => new Promise((ok, fail) => {
  const id = ++seq;
  pending.set(id, { ok, fail });
  ws.send(JSON.stringify({ id, method, params }));
});
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || 'eval failed');
  return r.result.value;
};
const shot = async (format = 'png') =>
  (await send('Page.captureScreenshot', { format, quality: format === 'jpeg' ? 92 : undefined })).data;

await send('Page.enable');
await send('Runtime.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: 1, mobile: false });

const demo = pathToFileURL(join(here, 'demo', 'index.html')).href;
const base = pathToFileURL(root).href + '/';

for (const { id, at, name } of jobs) {
  const spec = SHOTS[id] && { ...SHOTS[id], ...(at ? { at } : {}) };
  if (!spec) { console.warn(`unknown effect ${id}`); continue; }
  await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 800, deviceScaleFactor: spec.dpr || 1, mobile: false });
  await send('Page.navigate', { url: demo });
  await sleep(900);
  await evaluate('document.fonts.ready.then(() => true)');
  const snapshot = 'data:image/jpeg;base64,' + await shot('jpeg');

  // fake chrome.runtime.getURL for snap.js; hide the dismiss button for a clean frame
  // optional fixed seed so effects with random choices (Santa's direction) repeat
  if (spec.seed != null) {
    await evaluate(`(() => { let a = ${spec.seed} >>> 0; Math.random = () => { a = (a + 0x6D2B79F5) >>> 0;
      let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; return true; })()`);
  }
  await evaluate(`window.chrome = { runtime: { getURL: (p) => ${JSON.stringify(base)} + p } }; true`);
  for (const f of FILES) {
    await evaluate(`new Promise((ok, no) => { const s = document.createElement('script');
      s.src = ${JSON.stringify(base + f)}; s.onload = ok; s.onerror = () => no(new Error('load ${f}'));
      document.head.appendChild(s); }).then(() => true)`);
  }
  const started = await evaluate(`window.__screenick.play(${JSON.stringify(spec.fx || id)}, { duration: 30000, snapshot: ${JSON.stringify(snapshot)} })`);
  if (!started) { console.warn(`${id}: did not start`); continue; }
  await evaluate(`(() => { const s = document.createElement('style');
    s.textContent = '#__screenick_root button { display: none !important; }';
    document.head.appendChild(s); return true; })()`);

  let waited = 0;
  if (spec.clickAt) { await sleep(spec.clickAt); waited += spec.clickAt; }
  for (const [x, y] of spec.clicks || []) {
    await sleep(500); waited += 500;
    for (const type of ['mousePressed', 'mouseReleased']) {
      await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
  }
  await sleep(Math.max(0, spec.at - waited));
  writeFileSync(join(outDir, `${name}.png`), Buffer.from(await shot('png'), 'base64'));
  console.log(`${name}.png`);
  await evaluate('window.__screenick.stop(), true');
}

ws.close();
chrome.kill();
