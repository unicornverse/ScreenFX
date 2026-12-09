/* ============================================================================
 * Screenick settings
 * ----------------------------------------------------------------------------
 * Owns the defaults (duration, appearance) and the schedule list. The service
 * worker owns the alarms — this page only writes chrome.storage.sync, and
 * background.js rebuilds every alarm when it sees the change. One source of
 * truth, and a schedule synced from another device schedules itself.
 *
 * Tab access (the optional <all_urls> grant schedules need) is asked for at
 * the moment it is needed: on the click that books a schedule. There is no
 * separate switch to discover first.
 * ========================================================================== */

/* global SFX_EFFECTS, SFX_RANDOM, SFX_DURATIONS, SFX_FILES, sfxIcon, sfxLabel, sfxCapture, sfxNextRun */

const DURATIONS = SFX_DURATIONS;
const ALL_URLS = { origins: ['<all_urls>'] };

const THEMES = [
  { id: 'auto',  label: 'Auto' },
  { id: 'light', label: 'Light' },
  { id: 'dark',  label: 'Dark' }
];

const DAYS = [
  { n: 1, short: 'Mon' }, { n: 2, short: 'Tue' }, { n: 3, short: 'Wed' },
  { n: 4, short: 'Thu' }, { n: 5, short: 'Fri' }, { n: 6, short: 'Sat' },
  { n: 0, short: 'Sun' }
];
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const WEEKDAYS = [1, 2, 3, 4, 5];
const WEEKENDS = [0, 6];

const REPEATS = [
  { value: 'once',     label: 'Once' },
  { value: 'daily',    label: 'Every day' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'weekends', label: 'Weekends' },
  { value: 'custom',   label: 'Custom' }
];

const DEFAULTS = { duration: 6000, theme: 'auto', lastEffect: null, randomPool: null };

const $ = (id) => document.getElementById(id);
const listGroup = $('listGroup');
const listFoot = $('listFoot');
const toastEl = $('toast');

let settings = { ...DEFAULTS };
let schedules = [];
let granted = false;
let toastTimer = null;

// the composer's state
let pickEffect = SFX_EFFECTS[0].id;
let repeat = 'once';
let customDays = [...WEEKDAYS];
let quickAt = null;            // exact time from an "In N min" button

/* ---------- storage ------------------------------------------------------- */

async function load() {
  try {
    const data = await chrome.storage.sync.get(['settings', 'schedules']);
    settings = { ...DEFAULTS, ...(data.settings || {}) };
    schedules = Array.isArray(data.schedules) ? data.schedules : [];
  } catch (err) {
    console.warn('[Screenick] could not read storage:', err);
    toast('Unable to read your settings. Changes may not be saved.', 'error');
  }
}

async function saveSettings(patch) {
  settings = { ...settings, ...patch };
  try {
    await chrome.storage.sync.set({ settings });
  } catch (err) {
    console.warn('[Screenick] could not save settings:', err);
    toast('Unable to save that setting. Try again.', 'error');
  }
}

async function saveSchedules() {
  try {
    await chrome.storage.sync.set({ schedules });
  } catch (err) {
    console.warn('[Screenick] could not save schedules:', err);
    toast('Unable to save the schedule. Try again.', 'error');
  }
}

/* ---------- segmented controls -------------------------------------------- */

/** Build a radiogroup plus its sliding thumb. */
function buildSegment(root, items, initial, onPick) {
  const thumb = root.querySelector('.seg-thumb');

  items.forEach((it) => {
    const opt = document.createElement('button');
    opt.type = 'button';
    opt.className = 'seg-opt';
    opt.dataset.value = it.value;
    opt.setAttribute('role', 'radio');
    opt.setAttribute('aria-checked', String(it.value === String(initial)));
    opt.textContent = it.label;
    root.appendChild(opt);
  });

  const opts = [...root.querySelectorAll('.seg-opt')];

  // animate=false suspends the transition and forces a reflow first, so the
  // thumb snaps into place on first paint instead of springing in from zero
  function move(animate = true) {
    const active = opts.find((o) => o.getAttribute('aria-checked') === 'true') || opts[0];
    if (!animate) { thumb.style.transition = 'none'; void thumb.offsetWidth; }
    thumb.style.width = active.offsetWidth + 'px';
    thumb.style.height = active.offsetHeight + 'px';
    thumb.style.transform = `translateX(${active.offsetLeft}px)`;
    if (!animate) requestAnimationFrame(() => { thumb.style.transition = ''; });
  }

  function set(value, { notify = true } = {}) {
    opts.forEach((o) => {
      const on = o.dataset.value === String(value);
      o.setAttribute('aria-checked', String(on));
      o.tabIndex = on ? 0 : -1;
    });
    move();
    if (notify) onPick(value);
  }

  root.addEventListener('click', (e) => {
    const opt = e.target.closest('.seg-opt');
    if (opt) set(opt.dataset.value);
  });

  root.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const from = opts.findIndex((o) => o.getAttribute('aria-checked') === 'true');
    const next = opts[(from + step + opts.length) % opts.length];
    set(next.dataset.value);
    next.focus();
  });

  opts.forEach((o) => { o.tabIndex = o.getAttribute('aria-checked') === 'true' ? 0 : -1; });
  window.addEventListener('resize', () => move(false));
  return { move, set };
}

/* ---------- labels ---------------------------------------------------------- */

/** The pastel an effect wears (Surprise me has its own). */
function tintOf(id) {
  return (SFX_EFFECTS.find((e) => e.id === id) || SFX_RANDOM).tint;
}

function timeLabel(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

function dayLabel(days) {
  if (!days || days.length === 7) return 'Every day';
  if (days.length === 5 && WEEKDAYS.every((d) => days.includes(d))) return 'Weekdays';
  if (days.length === 2 && WEEKENDS.every((d) => days.includes(d))) return 'Weekends';
  return DAYS.filter((d) => days.includes(d.n)).map((d) => d.short).join(', ');
}

/** "today", "tomorrow" or a weekday, for a timestamp within the next week. */
function whenLabel(ts) {
  const d = new Date(ts);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((new Date(d).setHours(0, 0, 0, 0) - today) / 86400000);
  if (diff === 0) return 'today';
  if (diff === 1) return 'tomorrow';
  return d.toLocaleDateString([], { weekday: 'long' });
}

/** What the list says under each schedule. */
function scheduleNote(s) {
  const next = sfxNextRun(s);
  if (s.at) return next ? `Once, ${whenLabel(next)}` : 'Missed, Chrome was closed';
  if (!s.enabled || !next) return dayLabel(s.days);
  return `${dayLabel(s.days)}, next ${whenLabel(next)}`;
}

/* ---------- schedule list -------------------------------------------------- */

/** The footnote under the list: when the next effect actually fires. */
function showNextRun() {
  const next = schedules
    .filter((s) => s.enabled)
    .map((s) => sfxNextRun(s))
    .filter(Boolean)
    .sort((a, b) => a - b)[0];
  listFoot.textContent = next
    ? `Next one goes off ${whenLabel(next)} at ${new Date(next).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`
    : 'Every schedule is turned off.';
}

function sortSchedules() {
  const key = (s) => sfxNextRun(s) || Infinity;
  schedules.sort((a, b) => key(a) - key(b) || a.time.localeCompare(b.time));
}

function render({ newId } = {}) {
  listGroup.textContent = '';
  $('booked').hidden = schedules.length === 0;
  showAccess();
  if (!schedules.length) return;
  showNextRun();

  schedules.forEach((s) => {
    const row = document.createElement('div');
    const missed = s.at && !sfxNextRun(s);
    row.className = 'row sched' + (s.id === newId ? ' is-new' : '');
    row.style.setProperty('--tint', tintOf(s.effect));
    row.dataset.id = s.id;
    row.dataset.enabled = String(!!s.enabled && !missed);

    row.innerHTML = `
      <img class="fx-img item-art" src="${sfxIcon(s.effect)}" width="56" height="56" alt="">
      <span class="item-time">${timeLabel(s.time)}</span>
      <span class="item-main">
        <span class="item-effect"></span>
        <span class="item-days"></span>
      </span>
      <span class="item-actions">
        <button class="icon-btn" type="button" data-act="preview">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor"
               stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M5.2 3.6 12.2 8l-7 4.4z"/>
          </svg>
        </button>
        <button class="icon-btn is-danger" type="button" data-act="delete">
          <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor"
               stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 4.6h10M6.4 4.6V3.2h3.2v1.4M4.7 4.6l.6 7.6h5.4l.6-7.6"/>
          </svg>
        </button>
        ${missed ? '' : `<button class="switch" type="button" role="switch" aria-checked="${!!s.enabled}"><span class="switch-thumb"></span></button>`}
      </span>`;

    const name = sfxLabel(s.effect);
    const at = timeLabel(s.time);
    row.querySelector('.item-effect').textContent = name;
    row.querySelector('.item-days').textContent = scheduleNote(s);
    row.querySelector('[data-act="preview"]').setAttribute('aria-label', `Preview ${name}`);
    row.querySelector('[data-act="delete"]').setAttribute('aria-label', `Delete the ${at} schedule`);
    const sw = row.querySelector('.switch');
    if (sw) sw.setAttribute('aria-label', `Turn on the ${at} schedule`);

    listGroup.appendChild(row);
  });
}

listGroup.addEventListener('click', async (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  const schedule = schedules.find((s) => s.id === row.dataset.id);
  if (!schedule) return;

  const sw = e.target.closest('.switch');
  if (sw) {
    schedule.enabled = !schedule.enabled;
    sw.setAttribute('aria-checked', String(schedule.enabled));
    row.dataset.enabled = String(schedule.enabled);
    row.querySelector('.item-days').textContent = scheduleNote(schedule);
    await saveSchedules();
    showNextRun();
    showAccess();
    toast(schedule.enabled ? 'Schedule turned on.' : 'Schedule turned off.');
    return;
  }

  const act = e.target.closest('[data-act]');
  if (!act) return;

  if (act.dataset.act === 'preview') {
    preview(schedule.effect, schedule.duration);
    return;
  }

  if (act.dataset.act === 'delete') {
    row.classList.add('is-leaving');
    schedules = schedules.filter((s) => s.id !== schedule.id);
    await saveSchedules();
    setTimeout(render, 220);
    toast('Schedule deleted.');
  }
});

/* ---------- composer ------------------------------------------------------- */

const pad = (n) => String(n).padStart(2, '0');

function composerDays() {
  return { daily: ALL_DAYS, weekdays: WEEKDAYS, weekends: WEEKENDS, custom: customDays }[repeat] || [];
}

/** The line beside the button says what will happen when it is clicked. */
function showAddNote() {
  const time = $('addTime').value;
  let when = '';
  if (time) {
    if (repeat === 'once') {
      const at = quickAt || sfxNextRun({ time, days: ALL_DAYS });
      when = `${sfxLabel(pickEffect)} plays ${whenLabel(at)} at ${timeLabel(time)}.`;
    } else {
      const days = composerDays();
      when = days.length
        ? `${sfxLabel(pickEffect)} plays at ${timeLabel(time)}, ${repeat === 'custom' ? 'on ' + dayLabel(days) : dayLabel(days).toLowerCase()}.`
        : 'Pick at least one day.';
    }
  }
  $('addNote').textContent = granted || !when
    ? when
    : `${when} Chrome will ask to let Screenick play on your tabs.`;
}

function buildComposer() {
  // effect chips: a radiogroup, so arrows move and Tab skips past it
  const chips = $('addEffect');
  [...SFX_EFFECTS, SFX_RANDOM].forEach((fx) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.dataset.id = fx.id;
    b.setAttribute('role', 'radio');
    b.innerHTML = `<img class="fx-img" src="${sfxIcon(fx.id)}" width="24" height="24" alt=""><span></span>`;
    b.querySelector('span').textContent = fx.label;
    chips.appendChild(b);
  });
  const chipEls = [...chips.querySelectorAll('.chip')];
  const pick = (id) => {
    pickEffect = id;
    chipEls.forEach((c) => {
      const on = c.dataset.id === id;
      c.setAttribute('aria-checked', String(on));
      c.tabIndex = on ? 0 : -1;
    });
    showAddNote();
  };
  pick(pickEffect);
  chips.addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (c) pick(c.dataset.id);
  });
  chips.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const from = chipEls.findIndex((c) => c.dataset.id === pickEffect);
    const next = chipEls[(from + step + chipEls.length) % chipEls.length];
    pick(next.dataset.id);
    next.focus();
  });

  // time: the next round quarter hour, so the default is always in the future
  const soon = new Date(Date.now() + 15 * 60000);
  soon.setMinutes(Math.ceil(soon.getMinutes() / 15) * 15, 0, 0);
  $('addTime').value = `${pad(soon.getHours())}:${pad(soon.getMinutes())}`;
  $('addTime').addEventListener('input', () => { quickAt = null; showAddNote(); });

  $('quick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-in]');
    if (!b) return;
    quickAt = Date.now() + Number(b.dataset.in) * 60000;
    const d = new Date(quickAt);
    $('addTime').value = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    repeatSeg.set('once');
  });

  // repeat
  const repeatSeg = buildSegment($('repeat'), REPEATS, repeat, (value) => {
    repeat = value;
    if (value !== 'once') quickAt = null;
    $('addDays').hidden = value !== 'custom';
    showAddNote();
  });

  const dayWrap = $('addDays');
  DAYS.forEach((d) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'day';
    b.dataset.day = d.n;
    b.textContent = d.short;
    b.setAttribute('aria-pressed', String(customDays.includes(d.n)));
    dayWrap.appendChild(b);
  });
  dayWrap.addEventListener('click', (e) => {
    const b = e.target.closest('.day');
    if (!b) return;
    const n = Number(b.dataset.day);
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    customDays = on ? [...customDays, n] : customDays.filter((d) => d !== n);
    showAddNote();
  });

  return repeatSeg;
}

$('addSubmit').addEventListener('click', async () => {
  const time = $('addTime').value;
  const days = composerDays();
  if (!time) return toast('Choose a time for the schedule.', 'error');
  if (repeat !== 'once' && !days.length) return toast('Choose at least one day to repeat on.', 'error');

  // Ask for tab access on this click: permissions.request() needs the user
  // gesture, so nothing may be awaited before it. Already granted resolves
  // at once without a prompt.
  const access = chrome.permissions.request(ALL_URLS).catch(() => false);

  const schedule = {
    id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())).slice(0, 12),
    effect: pickEffect,
    time,
    days: repeat === 'once' ? [] : [...days].sort(),
    duration: null,          // null = follow Time on screen
    enabled: true
  };
  if (repeat === 'once') schedule.at = quickAt || sfxNextRun({ time, days: ALL_DAYS });

  granted = await access;
  schedules = [...schedules, schedule];
  sortSchedules();
  await saveSchedules();
  quickAt = null;
  render({ newId: schedule.id });
  showAddNote();

  toast(granted
    ? `Scheduled ${sfxLabel(schedule.effect)} for ${timeLabel(time)}.`
    : 'Saved, but it can’t play until you allow tab access.', granted ? undefined : 'error');
});

/* ---------- tab access ----------------------------------------------------- */

async function hasPermission() {
  try {
    return await chrome.permissions.contains(ALL_URLS);
  } catch {
    return false;
  }
}

/** Ask only when it matters: a banner while something booked can't play,
 *  and a quiet way to take access back once it is on. */
function showAccess() {
  const live = schedules.some((s) => s.enabled && sfxNextRun(s));
  $('accessNotice').hidden = granted || !live;
  $('accessFoot').hidden = !granted;
}

$('allowAccess').addEventListener('click', async () => {
  granted = await chrome.permissions.request(ALL_URLS).catch(() => false);
  showAccess();
  showAddNote();
  if (granted) toast('Schedules can play now.');
});

$('revokeAccess').addEventListener('click', async () => {
  const removed = await chrome.permissions.remove(ALL_URLS).catch(() => false);
  if (removed) {
    granted = false;
    showAccess();
    showAddNote();
    toast('Tab access turned off. Schedules won’t play.');
  }
});

// Granted or revoked from chrome://extensions too.
chrome.permissions.onAdded.addListener(async () => { granted = await hasPermission(); showAccess(); showAddNote(); });
chrome.permissions.onRemoved.addListener(async () => { granted = await hasPermission(); showAccess(); showAddNote(); });

/* ---------- effect gallery ------------------------------------------------- *
 * One pastel card per effect: Preview plays it on this tab, and the switch
 * keeps it out of Surprise me and random schedules. The pool is
 * stored as an explicit list, or null for "everything" — so an effect added
 * in a later version joins the mix instead of silently being left out.     */

const PLAY_GLYPH = `<svg viewBox="0 0 16 16" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M5 3.4v9.2a.6.6 0 0 0 .9.5l7.3-4.6a.6.6 0 0 0 0-1L5.9 2.9a.6.6 0 0 0-.9.5Z"/></svg>`;

function poolSet() {
  const all = SFX_EFFECTS.map((e) => e.id);
  if (!Array.isArray(settings.randomPool)) return new Set(all);
  return new Set(settings.randomPool.filter((id) => all.includes(id)));
}

function showPoolCount() {
  const n = poolSet().size;
  $('poolCount').textContent = n === SFX_EFFECTS.length
    ? `All ${n} in Surprise me`
    : `${n} of ${SFX_EFFECTS.length} in Surprise me`;
  $('poolAll').hidden = n === SFX_EFFECTS.length;
}

function buildGallery() {
  const grid = $('fxGrid');
  const on = poolSet();
  grid.textContent = '';
  SFX_EFFECTS.forEach((fx) => {
    const card = document.createElement('article');
    card.className = 'fx-card';
    card.dataset.id = fx.id;
    card.dataset.on = String(on.has(fx.id));
    card.style.setProperty('--tint', fx.tint);
    card.innerHTML = `
      <button class="fx-icon-btn" type="button" data-act="preview" tabindex="-1" aria-hidden="true">
        <img class="fx-img fx-art" src="${sfxIcon(fx.id)}" width="84" height="84" alt="">
      </button>
      <h3 class="fx-name"></h3>
      <p class="fx-blurb"></p>
      <div class="fx-foot">
        <button class="switch" type="button" role="switch" aria-checked="${on.has(fx.id)}"><span class="switch-thumb"></span></button>
        <button class="fx-preview" type="button" data-act="preview">${PLAY_GLYPH}Preview</button>
      </div>`;
    card.querySelector('.fx-name').textContent = fx.label;
    card.querySelector('.fx-blurb').textContent = fx.blurb;
    card.querySelector('.fx-preview').setAttribute('aria-label', `Preview ${fx.label}`);
    card.querySelector('.switch').setAttribute('aria-label', `Include ${fx.label} in Surprise me`);
    grid.appendChild(card);
  });
  showPoolCount();
}

$('fxGrid').addEventListener('click', async (e) => {
  const card = e.target.closest('.fx-card');
  if (!card) return;
  const id = card.dataset.id;

  if (e.target.closest('[data-act="preview"]')) return preview(id);

  const sw = e.target.closest('.switch');
  if (!sw) return;
  const set = poolSet();
  if (set.has(id)) {
    if (set.size === 1) return toast('Keep at least one effect in the mix.', 'error');
    set.delete(id);
  } else set.add(id);
  sw.setAttribute('aria-checked', String(set.has(id)));
  card.dataset.on = String(set.has(id));
  await saveSettings({ randomPool: set.size === SFX_EFFECTS.length ? null : [...set] });
  showPoolCount();
});

$('poolAll').addEventListener('click', async () => {
  await saveSettings({ randomPool: null });
  buildGallery();
  toast('Every effect is back in the mix.');
});

/* Preview plays on this page. Chrome will not inject into extension pages,
   so instead of asking the service worker to, load the runtime here as an
   ordinary script — it is the same file the popup injects into a website. */
let runtimeReady = null;
function loadRuntime() {
  if (window.__screenick) return Promise.resolve();
  if (!runtimeReady) {
    runtimeReady = new Promise((resolve, reject) => {
      // in order: the runtime, then each effect module registering into it
      SFX_FILES.reduce((p, src) => p.then(() => new Promise((res, rej) => {
        const tag = document.createElement('script');
        tag.src = src;
        tag.onload = res;
        tag.onerror = rej;
        document.head.appendChild(tag);
      })), Promise.resolve()).then(resolve, reject);
    });
  }
  return runtimeReady;
}

let snapshotSeen = false;
async function preview(effect, duration) {
  let ok = false;
  try {
    await loadRuntime();
    // Preview on this very page, so effects that act on the real page have
    // something real to act on.
    window.__screenick.stop();
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 40)));
    const snapshot = await sfxCapture(chrome.windows ? chrome.windows.WINDOW_ID_CURRENT : undefined);
    if (snapshot) snapshotSeen = true;
    ok = await window.__screenick.play(effect, {
      duration: duration || settings.duration,
      pool: settings.randomPool,
      snapshot
    });
  } catch (err) {
    console.warn('[Screenick] preview failed:', err);
  }
  if (!ok) toast('Unable to play that preview.', 'error');
  else if (!snapshotSeen) {
    // Chrome only lets an extension screenshot a tab after a toolbar click
    // (or with tab access), so a preview here can't act on a real page. Say
    // so once rather than let it look like the whole effect.
    snapshotSeen = true;
    toast('Simplified preview. Play it from the toolbar on any website to see it act on the page.');
  }
}

/* ---------- section nav ----------------------------------------------------- */

function watchSections() {
  const links = [...document.querySelectorAll('.tab')];
  const mark = (id) => links.forEach((a) => a.setAttribute('aria-current', String(a.hash === '#' + id)));
  mark(location.hash.slice(1) || 'schedules');
  if (!('IntersectionObserver' in window)) return;
  const io = new IntersectionObserver((entries) => {
    const vis = entries.filter((en) => en.isIntersecting)
      .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
    if (vis) mark(vis.target.id);
  }, { rootMargin: '-80px 0px -55% 0px' });
  document.querySelectorAll('.section').forEach((sec) => io.observe(sec));
}

/* ---------- misc ----------------------------------------------------------- */

$('shortcut').addEventListener('click', () => {
  chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
});

function toast(text, tone) {
  clearTimeout(toastTimer);
  toastEl.textContent = text;
  toastEl.dataset.tone = tone || 'info';
  toastEl.classList.add('is-open');
  toastTimer = setTimeout(() => toastEl.classList.remove('is-open'), 3400);
}

/* ---------- boot ----------------------------------------------------------- */

(async function init() {
  await load();
  granted = await hasPermission();

  if (settings.theme && settings.theme !== 'auto') {
    document.documentElement.dataset.theme = settings.theme;
  }

  const durSeg = buildSegment(
    $('dur'),
    DURATIONS.map((d) => ({ value: String(d.ms), label: d.label })),
    settings.duration,
    (value) => {
      saveSettings({ duration: Number(value) });
      toast(`Effects now last ${DURATIONS.find((d) => String(d.ms) === value).label}.`);
    }
  );

  const themeSeg = buildSegment(
    $('theme'),
    THEMES.map((t) => ({ value: t.id, label: t.label })),
    settings.theme,
    (value) => {
      if (value === 'auto') delete document.documentElement.dataset.theme;
      else document.documentElement.dataset.theme = value;
      saveSettings({ theme: value });
    }
  );

  const repeatSeg = buildComposer();
  buildGallery();
  watchSections();
  sortSchedules();
  render();
  showAddNote();

  const v = chrome.runtime.getManifest().version;
  $('version').textContent = 'v' + v;
  $('colophon').textContent = `Screenick ${v}. ${SFX_EFFECTS.length} effects. Nothing leaves your browser.`;

  // Two frames: one for layout, one for font metrics to settle, so each thumb
  // measures its option at its final width.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    durSeg.move(false);
    themeSeg.move(false);
    repeatSeg.move(false);
  }));
})();
