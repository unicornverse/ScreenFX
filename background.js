/* ============================================================================
 * Screenick — service worker
 * ----------------------------------------------------------------------------
 * Owns four things the popup cannot:
 *   1. scheduled effects (chrome.alarms)
 *   2. the keyboard shortcut (a real user gesture, so activeTab applies)
 *   3. telling the popup when the next scheduled effect fires
 *   4. effect sound, played in an offscreen document it creates on demand
 *
 * Service workers are ephemeral — they are torn down after ~30s idle. So:
 *   - every listener is registered synchronously at the top level, or Chrome
 *     will not know to wake us for that event
 *   - nothing lives in a module-scope variable between events; state is read
 *     from chrome.storage on every handler run
 *   - timers are chrome.alarms, never setTimeout — a setTimeout dies with the
 *     worker and the schedule would silently never fire
 * ========================================================================== */

/* global sfxPlayInTab, sfxNextRun */
importScripts('effects.js');   // SFX_FILES, sfxCapture, sfxPlayInTab, sfxNextRun

const ALARM_PREFIX = 'sfx:';
const ALL_URLS = { origins: ['<all_urls>'] };

const DEFAULT_SETTINGS = {
  duration: 6000,     // ms an effect stays on screen
  theme: 'auto',      // auto | dark | light
  lastEffect: null,
  randomPool: null,   // ids Surprise me may pick; null = all
  sound: true         // effects play sound (content.js reads this; missing = on)
};

/* Effects that have been retired, and what a schedule pointing at one plays
   instead. Flood was removed in 2.0. */
const RETIRED = { waterfall: 'underwater', copycats: 'spiderman' };

/* ---------- listeners: all registered synchronously, top level ----------- */

chrome.runtime.onInstalled.addListener(handleInstalled);
chrome.runtime.onStartup.addListener(syncAlarms);   // alarms do not survive a browser restart
chrome.alarms.onAlarm.addListener(handleAlarm);
chrome.storage.onChanged.addListener(handleStorageChanged);
chrome.commands.onCommand.addListener(handleCommand);
chrome.runtime.onMessage.addListener(handleMessage);

/* ---------- holiday icon ------------------------------------------------- */

/* From 1 December to 6 January the toolbar icon wears a Santa hat
   (icons/holiday/, built by `npm run icons:holiday`). setIcon does not survive
   a browser restart, so this runs every time the worker starts: top-level
   code runs on every wake, which also flips the icon back after the season. */
const ICON_SIZES = [16, 32, 48, 128];

function isHolidaySeason(d = new Date()) {
  const m = d.getMonth(), day = d.getDate();
  return m === 11 || (m === 0 && day <= 6);
}

function applySeasonalIcon() {
  const dir = isHolidaySeason() ? 'icons/holiday' : 'icons';
  const path = Object.fromEntries(ICON_SIZES.map((s) => [s, `${dir}/icon${s}.png`]));
  chrome.action.setIcon({ path }).catch((err) =>
    console.warn('[Screenick] icon update failed:', err && err.message));
}

applySeasonalIcon();

/* ---------- storage ------------------------------------------------------ */

async function getSettings() {
  try {
    const { settings } = await chrome.storage.sync.get('settings');
    return { ...DEFAULT_SETTINGS, ...(settings || {}) };
  } catch (err) {
    // sync storage can be unavailable (profile without sign-in, quota, policy)
    console.warn('[Screenick] settings read failed:', err);
    return { ...DEFAULT_SETTINGS };
  }
}

async function getSchedules() {
  try {
    const { schedules } = await chrome.storage.sync.get('schedules');
    return Array.isArray(schedules) ? schedules : [];
  } catch (err) {
    console.warn('[Screenick] schedules read failed:', err);
    return [];
  }
}

/* ---------- scheduling --------------------------------------------------- */

/* Next firing time: sfxNextRun() in effects.js, shared with the settings page. */

/** Rebuild every alarm from storage. Cheap, and the only way to stay correct
 *  after an edit, a delete, a browser restart, or a sync from another device. */
async function syncAlarms() {
  const schedules = await getSchedules();
  await chrome.alarms.clearAll();

  for (const s of schedules) {
    if (!s.enabled) continue;
    const when = sfxNextRun(s);
    if (when) chrome.alarms.create(ALARM_PREFIX + s.id, { when });
  }
}

async function handleInstalled(details) {
  if (details.reason === 'install') {
    await chrome.storage.sync.set({ settings: DEFAULT_SETTINGS, schedules: [] });
  } else if (details.reason === 'update') {
    await migrateRetired();
  }
  await syncAlarms();
}

/** Point schedules (and the random pool) at effects that still exist. */
async function migrateRetired() {
  try {
    const schedules = await getSchedules();
    let changed = false;
    for (const s of schedules) {
      if (RETIRED[s.effect]) { s.effect = RETIRED[s.effect]; changed = true; }
    }
    if (changed) await chrome.storage.sync.set({ schedules });

    const settings = await getSettings();
    if (Array.isArray(settings.randomPool) && settings.randomPool.some((id) => RETIRED[id])) {
      settings.randomPool = settings.randomPool.filter((id) => !RETIRED[id]);
      await chrome.storage.sync.set({ settings });
    }
  } catch (err) {
    console.warn('[Screenick] migration skipped:', err);
  }
}

async function handleStorageChanged(changes, area) {
  if (area === 'sync' && changes.schedules) await syncAlarms();
}

async function handleAlarm(alarm) {
  if (!alarm.name.startsWith(ALARM_PREFIX)) return;

  const id = alarm.name.slice(ALARM_PREFIX.length);
  const schedules = await getSchedules();
  const schedule = schedules.find((s) => s.id === id);
  if (!schedule || !schedule.enabled) return;

  const settings = await getSettings();
  await fireOnActiveTab(RETIRED[schedule.effect] || schedule.effect,
    schedule.duration || settings.duration, true, settings.randomPool);

  // A one-off schedule is done once it has played: drop it (the storage
  // change rebuilds the alarms).
  if (schedule.at) {
    await chrome.storage.sync.set({ schedules: schedules.filter((s) => s.id !== id) });
    return;
  }

  // Re-arm immediately. A repeating alarm cannot express "09:00 on Mon/Wed",
  // so each firing schedules its own successor.
  const when = sfxNextRun(schedule);
  if (when) chrome.alarms.create(alarm.name, { when });
}

/* ---------- injection ---------------------------------------------------- */

/**
 * Play an effect on whatever tab the user is looking at.
 * @param {string} effect  effect id, or 'random'
 * @param {number} duration ms
 * @param {boolean} scheduled true when there was no user gesture, so the call
 *        depends on the optional host grant rather than activeTab
 * @param {string[]|null} pool ids 'random' may pick from
 */
async function fireOnActiveTab(effect, duration, scheduled, pool = null) {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || !tab.id) return false;

  try {
    await sfxPlayInTab(tab, effect, duration, pool);
    await flashBadge('', '');
    return true;
  } catch (err) {
    // Expected on chrome://, the Web Store, other extensions and the PDF
    // viewer — and on every page if the schedule grant was revoked.
    console.warn('[Screenick] injection skipped:', err && err.message);
    if (scheduled) {
      const granted = await chrome.permissions.contains(ALL_URLS).catch(() => false);
      await flashBadge(granted ? '·' : '!', granted ? '#8B8470' : '#FF6A46');
    }
    return false;
  }
}

async function flashBadge(text, color) {
  try {
    if (color) await chrome.action.setBadgeBackgroundColor({ color });
    await chrome.action.setBadgeText({ text });
    if (text) setTimeout(() => chrome.action.setBadgeText({ text: '' }), 4000);
  } catch { /* action API unavailable — not worth failing the effect over */ }
}

/* ---------- keyboard shortcut ------------------------------------------- *
 * A commands shortcut IS a direct user gesture, so activeTab covers it and no
 * host permission is involved. This is the one way to fire an effect without
 * opening the popup.                                                        */

async function handleCommand(command) {
  if (command !== 'surprise-me') return;
  const settings = await getSettings();
  await fireOnActiveTab('random', settings.duration, false, settings.randomPool);
}

/* ---------- messages ----------------------------------------------------- */

function handleMessage(message, sender, sendResponse) {
  // Tab access for schedules is requested and dropped by the settings page
  // itself, on the click (chrome.permissions is available there).
  // Effect sound, from the runtime in a tab. Fire and forget: the reply
  // channel closes at once and the effect never waits on audio.
  if (message && message.type === 'SFX_SOUND') {
    if (sender.tab && sender.tab.id != null) routeSound({ ...message, tab: sender.tab.id });
    return false;
  }

  if (message && message.type === 'NEXT_RUN') {
    (async () => {
      const schedules = await getSchedules();
      const next = schedules
        .filter((s) => s.enabled)
        .map((s) => sfxNextRun(s))
        .filter(Boolean)
        .sort((a, b) => a - b)[0];
      sendResponse(next || null);
    })();
    return true;
  }

  return false;   // nothing async pending, let the channel close
}

/* ---------- sound ------------------------------------------------------- *
 * Effects run in the page, and a page may not start audio until someone has
 * clicked it, which an effect fired from the popup or a schedule never gets.
 * So sound plays in an offscreen document (offscreen.html) that this worker
 * creates on demand. The runtime sends SFX_SOUND; we make sure the document
 * exists and pass the message on, tagged with the tab it came from.
 *
 * Requests go through one queue, so a stopAll sent before an effect's first
 * sound is handled before it, and two sounds arriving together cannot both
 * try to create the document. Chrome closes an AUDIO_PLAYBACK document after
 * ~30 s of silence; the next sound simply makes a new one.                 */

const OFFSCREEN_URL = 'offscreen.html';
let soundQueue = Promise.resolve();
let creatingOffscreen = null;

function routeSound(msg) {
  soundQueue = soundQueue
    .then(() => forwardSound(msg))
    .catch((err) => console.warn('[Screenick] sound skipped:', err && err.message));
}

async function hasOffscreen() {
  const url = chrome.runtime.getURL(OFFSCREEN_URL);
  if (chrome.runtime.getContexts) {
    const found = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] });
    return found.length > 0;
  }
  const all = await self.clients.matchAll();           // before Chrome 116
  return all.some((c) => c.url === url);
}

async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  if (!creatingOffscreen) {
    creatingOffscreen = chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['AUDIO_PLAYBACK'],
      justification: 'Plays the sound effects that go with Screenick’s visual effects.'
    }).catch((err) => {
      // lost a race with another creator: the document exists, which is the goal
      if (!/single offscreen|already/i.test(String(err && err.message))) throw err;
    }).finally(() => { creatingOffscreen = null; });
  }
  await creatingOffscreen;
}

async function forwardSound(msg) {
  const { type, ...rest } = msg;   // eslint-disable-line no-unused-vars
  const stopping = rest.op === 'stop' || rest.op === 'stopAll';
  if (stopping) {
    if (!(await hasOffscreen())) return;                  // nothing playing, nothing to stop
  } else {
    if (!chrome.offscreen) return;                        // browser without the API: silent
    await ensureOffscreen();
  }
  // The document can exist a moment before its script has registered the
  // listener; retry briefly instead of dropping the first sound.
  for (let tries = 0; ; tries++) {
    try {
      await chrome.runtime.sendMessage({ ...rest, target: 'sfx-offscreen' });
      return;
    } catch (err) {
      if (tries >= 4 || !/Receiving end|establish connection/i.test(String(err && err.message))) throw err;
      await new Promise((r) => setTimeout(r, 30 + tries * 30));
    }
  }
}
