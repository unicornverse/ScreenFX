/* ============================================================================
 * Screenick — effect catalogue
 * ----------------------------------------------------------------------------
 * The one list of effects the UI knows about. Loaded by popup.html and
 * options.html before their own scripts; content.js owns the implementations
 * and must register a function under every id here.
 *
 * Order is the list order, and the list order is the keyboard order: the
 * twelve keys along the number row, 1 through =. The first effect is the
 * featured one at the top of the popup.
 *
 * Icons are clay stickers at icons/fx/<id>.png (192px, transparent), plus
 * random, schedule and settings for the UI around them. `tint` is the pastel
 * the effect's card wears everywhere it appears; text on it is always ink.
 * ========================================================================== */

/* exported SFX_EFFECTS, SFX_RANDOM, SFX_DURATIONS, SFX_KEYS, SFX_FILES, sfxIcon, sfxLabel, sfxCapture, sfxPlayInTab, sfxNextRun */

const SFX_EFFECTS = [
  { id: 'christmas', tint: '#FFB8B8', label: 'Christmas', blurb: 'Snow, twinkling lights and gifts to pop open. Santa may fly by.', isNew: true },
  { id: 'blackhole', tint: '#C2B3FF', label: 'Black hole', blurb: 'Bends the page around it, then swallows it whole.' },
  { id: 'snap', tint: '#FFD866', label: 'Snap', blurb: 'One snap, and the page crumbles to dust and blows away.' },
  { id: 'prisonBars', tint: '#D3D9E2', label: 'Prison bars', blurb: 'Rusted steel slams down and casts shadows on the page.' },
  { id: 'crack', tint: '#B4D3FF', label: 'Screen crack', blurb: 'The glass shatters and bends the page through every crack.' },
  { id: 'glitch', tint: '#F8BDEB', label: 'Glitch', blurb: 'The page itself corrupts: datamosh, tearing, lost blocks.' },
  { id: 'confetti', tint: '#FFCDA8', label: 'Confetti', blurb: 'Paper flutters down and piles up on the page’s own edges.' },
  { id: 'fireworks', tint: '#FFADA8', label: 'Fireworks', blurb: 'Night falls and every burst lights up the page.' },
  { id: 'bugs', tint: '#C3EBAE', label: 'Bug invasion', blurb: 'Insects explore the page’s layout. Click one to squash it.' },
  { id: 'spiderman', tint: '#FBC8D9', label: 'Web slinger', blurb: 'A masked hero swings across the page and never stops.' },
  { id: 'webShooter', tint: '#E4DFFA', label: 'Web shooter', blurb: 'Click anything on the page to web it.' },
  { id: 'underwater', tint: '#A9DEF4', label: 'Underwater', blurb: 'Water rises and the page wobbles under caustics and fish.' },
  { id: 'snowstorm', tint: '#D3EDFF', label: 'Deep freeze', blurb: 'Frost grows over the glass and blurs the page behind it.' },
  { id: 'thunderstorm', tint: '#D8D2EC', label: 'Thunderstorm', blurb: 'Rain runs down the glass and lightning lights the page.' },
  { id: 'hair', tint: '#F1E3D3', label: 'Stray hair', blurb: 'A hair lands on the screen. Good luck brushing it off.', isNew: true },
  { id: 'ghost', tint: '#CFE3DE', label: 'Ghost', blurb: 'Something is watching. Then it isn’t.', isNew: true }
];

const SFX_RANDOM = {
  id: 'random', tint: '#FFC1DF', label: 'Surprise me', blurb: 'A random effect from your mix.'
};

/** How long an effect stays on screen. */
const SFX_DURATIONS = [
  { ms: 3000,  label: '3s' },
  { ms: 6000,  label: '6s' },
  { ms: 12000, label: '12s' },
  { ms: 30000, label: '30s' }
];

/** Number-row keys, in list order. Effects past the twelfth have no key. */
const SFX_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];

/** What gets injected into a tab, in order: the runtime first, then every
 *  effect module (each registers itself with the runtime). */
const SFX_FILES = [
  'content.js',
  'fx/blackhole.js', 'fx/snap.js', 'fx/prisonBars.js', 'fx/crack.js', 'fx/glitch.js',
  'fx/confetti.js', 'fx/fireworks.js', 'fx/bugs.js', 'fx/webs.js', 'fx/underwater.js',
  'fx/snowstorm.js', 'fx/thunderstorm.js', 'fx/christmas.js', 'fx/hair.js', 'fx/ghost.js'
];

/** An effect's clay icon (icons/fx/<id>.png). Unknown ids get the dice;
 *  'schedule' and 'settings' are icons for the UI around the effects. */
function sfxIcon(id) {
  const known = SFX_EFFECTS.some((e) => e.id === id) || ['random', 'schedule', 'settings'].includes(id);
  return `icons/fx/${known ? id : 'random'}.png`;
}

/**
 * Screenshot the visible tab so effects can act on the real page. Needs the
 * activeTab grant (toolbar click, keyboard shortcut) or the optional
 * <all_urls> grant (schedules). Returns a JPEG data URL, or null — every
 * effect has a fallback, so a failed capture never blocks playback.
 */
async function sfxCapture(windowId) {
  try {
    return await chrome.tabs.captureVisibleTab(windowId, { format: 'jpeg', quality: 92 });
  } catch (err) {
    console.warn('[Screenick] capture skipped:', err && err.message);
    return null;
  }
}

/**
 * Inject the runtime into a tab and play. If an effect is already up it is
 * stopped first and the capture waits a frame, so the screenshot shows the
 * page and not the previous overlay.
 */
async function sfxPlayInTab(tab, effect, duration, pool) {
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: SFX_FILES });
  const [prev] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      const s = window.__screenick;
      const was = !!(s && s.isPlaying && s.isPlaying());
      if (s) s.stop();
      return was;
    }
  });
  if (prev && prev.result) await new Promise((r) => setTimeout(r, 90));
  const snapshot = await sfxCapture(tab.windowId);
  const [res] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: async (name, ms, p, snap) =>
      !!(window.__screenick && await window.__screenick.play(name, { duration: ms, pool: p, snapshot: snap })),
    args: [effect, duration, pool || null, snapshot]
  });
  return !!(res && res.result === true);
}

/**
 * Next wall-clock time a schedule fires, or null if it never will.
 * A one-off schedule carries its absolute time in `at`. A repeating one walks
 * forward day by day, so DST shifts and "later today vs tomorrow" fall out of
 * the same loop rather than needing special cases.
 */
function sfxNextRun(schedule, from = Date.now()) {
  if (schedule.at) return schedule.at > from ? schedule.at : null;

  const [hh, mm] = String(schedule.time || '').split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;

  const days = Array.isArray(schedule.days) && schedule.days.length
    ? schedule.days
    : [0, 1, 2, 3, 4, 5, 6];

  for (let add = 0; add <= 7; add++) {
    const d = new Date(from);
    d.setDate(d.getDate() + add);
    d.setHours(hh, mm, 0, 0);
    if (d.getTime() <= from) continue;
    if (days.includes(d.getDay())) return d.getTime();
  }
  return null;
}

/** Label for any id, including ones from older versions that no longer exist. */
function sfxLabel(id) {
  if (id === SFX_RANDOM.id) return SFX_RANDOM.label;
  const fx = SFX_EFFECTS.find((e) => e.id === id);
  return fx ? fx.label : 'Retired effect';
}
