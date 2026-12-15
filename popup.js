/* ============================================================================
 * Screenick popup
 * ----------------------------------------------------------------------------
 * Renders the featured effect and the tiles from effects.js, owns the duration setting, and
 * injects content.js into the active tab on click.
 * ========================================================================== */

/* global SFX_EFFECTS, SFX_RANDOM, SFX_DURATIONS, SFX_KEYS, sfxIcon, sfxLabel, sfxPlayInTab */

const DEFAULT_MS = 6000;

const grid = document.getElementById('grid');
const seg = document.getElementById('dur');
const thumb = seg.querySelector('.seg-thumb');
const hint = document.getElementById('hint');
const live = document.getElementById('live');
const nextRun = document.getElementById('nextRun');
const heroSub = document.getElementById('heroSub');
const sub = document.getElementById('sub');
const soundBtn = document.getElementById('sound');

let duration = DEFAULT_MS;
let pool = null;          // null = every effect
let busy = false;

/* ---------- render (synchronous, before any storage await) ---------------- *
 * The popup is rebuilt every time it opens, so first paint must not wait on
 * anything. Draw with the defaults, correct once storage answers.            */

// The first effect is featured on its own card; the rest form the list.
const [featured, ...rest] = SFX_EFFECTS;
const feature = document.getElementById('feature');
feature.dataset.fx = featured.id;
feature.setAttribute('aria-keyshortcuts', SFX_KEYS[0]);
document.getElementById('featureTitle').textContent = featured.label;
document.getElementById('featureSub').textContent = featured.blurb;
document.getElementById('featureArt').src = sfxIcon(featured.id);
feature.style.setProperty('--tint', featured.tint);

const list = document.getElementById('list');
rest.forEach((fx, n) => {
  const key = SFX_KEYS[n + 1];
  const tile = document.createElement('button');
  tile.type = 'button';
  tile.className = 'tile pick';
  tile.dataset.fx = fx.id;
  tile.title = fx.blurb;
  tile.style.setProperty('--i', n);
  tile.style.setProperty('--tint', fx.tint);
  if (key) tile.setAttribute('aria-keyshortcuts', key);

  const img = document.createElement('img');
  img.className = 'fx-img tile-art';
  img.src = sfxIcon(fx.id);
  img.alt = '';
  img.width = img.height = 48;

  const label = document.createElement('span');
  label.className = 'tile-label';
  label.textContent = fx.label;
  tile.append(img, label);

  if (fx.isNew) {
    const badge = document.createElement('span');
    badge.className = 'badge';
    badge.textContent = 'New';
    badge.setAttribute('aria-hidden', 'true');
    tile.appendChild(badge);
  }
  list.appendChild(tile);
});

const tiles = [...grid.querySelectorAll('.pick')];

SFX_DURATIONS.forEach((d) => {
  const opt = document.createElement('button');
  opt.type = 'button';
  opt.className = 'seg-opt';
  opt.dataset.ms = d.ms;
  opt.setAttribute('role', 'radio');
  opt.setAttribute('aria-checked', String(d.ms === duration));
  opt.textContent = d.label;
  seg.appendChild(opt);
});

const opts = [...seg.querySelectorAll('.seg-opt')];

/* ---------- duration ------------------------------------------------------ */

/** Move the thumb under the active option. `animate = false` suspends the
 *  transition and forces a reflow first, so it snaps into place on first paint
 *  instead of springing in from zero width. */
function moveThumb(animate = true) {
  const active = opts.find((o) => o.getAttribute('aria-checked') === 'true') || opts[0];
  if (!animate) {
    thumb.style.transition = 'none';
    void thumb.offsetWidth;
  }
  thumb.style.width = active.offsetWidth + 'px';
  thumb.style.height = active.offsetHeight + 'px';
  thumb.style.transform = `translateX(${active.offsetLeft}px)`;
  if (!animate) requestAnimationFrame(() => { thumb.style.transition = ''; });
}

function setDuration(ms, { persist = true, animate = true } = {}) {
  duration = ms;
  opts.forEach((o) => {
    const on = Number(o.dataset.ms) === ms;
    o.setAttribute('aria-checked', String(on));
    o.tabIndex = on ? 0 : -1;
  });
  moveThumb(animate);
  updateSub();
  if (persist) save({ duration: ms });
}

function updateSub() {
  sub.textContent = `${SFX_EFFECTS.length} pranks for this tab`;
}

seg.addEventListener('click', (e) => {
  const opt = e.target.closest('.seg-opt');
  if (!opt) return;
  setDuration(Number(opt.dataset.ms));
  live.textContent = `Effects now last ${opt.textContent}`;
});

seg.addEventListener('keydown', (e) => {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  if (!step) return;
  e.preventDefault();
  e.stopPropagation();
  const from = opts.findIndex((o) => o.getAttribute('aria-checked') === 'true');
  const next = opts[(from + step + opts.length) % opts.length];
  setDuration(Number(next.dataset.ms));
  next.focus();
});

/* ---------- sound --------------------------------------------------------- */

/** Effects play sound unless this is off (settings.sound; missing = on). */
function setSound(on, { persist = true, announce = false } = {}) {
  soundBtn.setAttribute('aria-checked', String(on));
  soundBtn.title = on ? 'Sound on (M)' : 'Sound off (M)';
  if (announce) live.textContent = on ? 'Sound on' : 'Sound off';
  if (persist) save({ sound: on });
}

const toggleSound = () =>
  setSound(soundBtn.getAttribute('aria-checked') !== 'true', { announce: true });

soundBtn.addEventListener('click', toggleSound);

/* ---------- storage ------------------------------------------------------- */

async function save(patch) {
  try {
    const { settings } = await chrome.storage.sync.get('settings');
    await chrome.storage.sync.set({ settings: { ...(settings || {}), ...patch } });
  } catch (err) {
    // Not worth interrupting for — the setting just will not stick.
    console.warn('[Screenick] could not save settings:', err);
  }
}

async function restore() {
  let settings = {};
  try {
    ({ settings = {} } = await chrome.storage.sync.get('settings'));
  } catch (err) {
    console.warn('[Screenick] could not read settings:', err);
  }

  if (settings.theme && settings.theme !== 'auto') {
    document.documentElement.dataset.theme = settings.theme;
  }
  setSound(settings.sound !== false, { persist: false });

  const known = SFX_DURATIONS.some((d) => d.ms === settings.duration);
  setDuration(known ? settings.duration : DEFAULT_MS, { persist: false, animate: false });

  if (Array.isArray(settings.randomPool)) {
    pool = settings.randomPool.filter((id) => SFX_EFFECTS.some((e) => e.id === id));
    if (!pool.length || pool.length === SFX_EFFECTS.length) pool = null;
  }
  heroSub.textContent = pool
    ? `From your ${pool.length} favourites`
    : `Any of the ${SFX_EFFECTS.length} pranks`;
  if (settings.lastEffect && settings.lastEffect !== 'random' && !pool) {
    heroSub.textContent = `Last time: ${sfxLabel(settings.lastEffect)}`;
  }
}

async function showNextRun() {
  try {
    const when = await chrome.runtime.sendMessage({ type: 'NEXT_RUN' });
    nextRun.textContent = when
      ? new Date(when).toLocaleString([], {
          weekday: 'short', hour: 'numeric', minute: '2-digit'
        })
      : 'Set a time';
  } catch {
    nextRun.textContent = 'Set a time';
  }
}

/* ---------- play ---------------------------------------------------------- */

function fail(title, sub) {
  document.getElementById('hintTitle').textContent = title;
  document.getElementById('hintSub').textContent = sub;
  live.textContent = `${title}. ${sub}`;
  hint.hidden = false;
  // The notice sits at the top; a click from further down must still see it.
  window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  tiles.forEach((t) => t.classList.remove('is-playing'));
  busy = false;
}

async function play(id) {
  if (busy) return;
  busy = true;
  const tile = tiles.find((t) => t.dataset.fx === id);
  if (tile) tile.classList.add('is-playing');
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) return fail('No tab to play on', 'Open a website, then try again.');

    // activeTab covers this: the grant was made when the toolbar icon was
    // clicked to open this popup, and it covers exactly this tab.
    // play() reports whether it actually started. Without checking it, a tab
    // still holding an older build just does nothing when asked for an effect
    // that build has never heard of, and the popup closes as if it worked.
    const ok = await sfxPlayInTab(tab, id, duration, pool);
    if (!ok) {
      fail('That effect didn’t start', 'Reload the page and try again.');
      return;
    }

    save({ lastEffect: id });
    // Let the press state finish reading before the popup disappears.
    setTimeout(() => window.close(), 120);
  } catch (err) {
    console.warn('[Screenick]', err);
    blocked();
  }
}

function blocked() {
  fail('Can’t play on this page', 'Browser pages and the Web Store are off-limits. Open any website to play.');
  // Step the effects back and take them out of the tab order: none can work here.
  document.body.classList.add('is-blocked');
  for (const el of [grid, seg.closest('.dur'), document.getElementById('surprise')]) el.inert = true;
}

/** Say so up front when the active tab can't be scripted (chrome:// pages, the
 *  Web Store, the new tab page...), instead of waiting for a click to fail. */
async function checkTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) return;
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => true });
  } catch {
    if (!busy) blocked();
  }
}

grid.addEventListener('click', (e) => {
  const tile = e.target.closest('.pick');
  if (tile) play(tile.dataset.fx);
});

document.getElementById('surprise').addEventListener('click', () => play(SFX_RANDOM.id));
document.getElementById('openOptions').addEventListener('click', openSettings);
document.getElementById('schedulesRow').addEventListener('click', async () => {
  // straight to the schedule composer, not the top of settings
  await chrome.tabs.create({ url: chrome.runtime.getURL('options.html#schedules') });
  window.close();
});

async function openSettings() {
  // openOptionsPage resolves once the tab is actually opening. Closing the
  // popup first tears down this context mid-call and the tab never appears.
  try {
    await chrome.runtime.openOptionsPage();
  } catch (err) {
    console.warn('[Screenick] could not open settings:', err);
    await chrome.tabs.create({ url: chrome.runtime.getURL('options.html') });
  }
  window.close();
}

/* ---------- keyboard ------------------------------------------------------ */

document.addEventListener('keydown', (e) => {
  if (e.altKey || e.ctrlKey || e.metaKey) return;

  if (e.key === 'm' || e.key === 'M') {
    e.preventDefault();
    toggleSound();
    return;
  }

  if (e.key === 'r' || e.key === 'R') {
    e.preventDefault();
    play(SFX_RANDOM.id);
    return;
  }

  const n = SFX_KEYS.indexOf(e.key);
  if (n >= 0 && n < tiles.length) {
    e.preventDefault();
    tiles[n].focus();
    play(tiles[n].dataset.fx);
    return;
  }

  // Arrow keys walk the effects, but only when focus is in them — the
  // duration radiogroup handles its own arrows. tiles[0] is the featured
  // card spanning the width; the tiles below it are four columns.
  const from = tiles.indexOf(document.activeElement);
  if (from < 0) return;
  let to;
  if (e.key === 'ArrowRight') to = from + 1;
  else if (e.key === 'ArrowLeft') to = from - 1;
  else if (e.key === 'ArrowDown') to = from === 0 ? 1 : from + 4;
  else if (e.key === 'ArrowUp') to = from <= 4 ? 0 : from - 4;
  else return;
  e.preventDefault();
  if (to >= 0 && to < tiles.length) tiles[to].focus();
});

/* ---------- boot ---------------------------------------------------------- */

updateSub();
restore();
showNextRun();
checkTab();
// Two frames: one for layout, one for font metrics to settle, so the thumb
// measures its option at its final width.
requestAnimationFrame(() => requestAnimationFrame(() => moveThumb(false)));
