/* Fake chrome.* for rendering the popup and settings page outside the
 * extension, so store screenshots show the real UI. Dev tooling only. */
(() => {
  const q = new URLSearchParams(location.search);
  const data = {
    settings: {
      duration: 12000,
      theme: q.get('theme') || 'light',
      lastEffect: 'snap',
      randomPool: null
    },
    schedules: [
      { id: 'a', effect: 'confetti', time: '09:30', days: [1, 2, 3, 4, 5], enabled: true },
      { id: 'b', effect: 'thunderstorm', time: '15:00', days: [3], enabled: true },
      { id: 'c', effect: 'random', time: '16:00', days: [5], enabled: true }
    ]
  };
  const nextFri = () => {
    const d = new Date();
    d.setDate(d.getDate() + ((5 - d.getDay() + 7) % 7 || 7));
    d.setHours(16, 0, 0, 0);
    return d.getTime();
  };
  // A fixed "now" (a Thursday afternoon) so times in the UI read naturally.
  const NOW = new Date(2026, 11, 10, 15, 42).getTime();
  const RealDate = Date;
  window.Date = class extends RealDate {
    constructor(...a) { super(...(a.length ? a : [NOW])); }
    static now() { return NOW; }
  };

  // Freeze entry animations at their end state for the screenshot.
  const still = document.createElement('style');
  still.textContent = '*,*::before,*::after{animation:none!important;transition:none!important}';
  document.documentElement.appendChild(still);

  const noop = () => {};
  const get = async (keys) => {
    if (!keys) return { ...data };
    const out = {};
    [].concat(keys).forEach((k) => { if (k in data) out[k] = data[k]; });
    return out;
  };
  window.chrome = {
    storage: { sync: { get, set: async () => {} }, onChanged: { addListener: noop } },
    runtime: {
      sendMessage: async () => nextFri(),
      getURL: (p) => p,
      getManifest: () => ({ version: '2.0.2' }),
      openOptionsPage: noop,
      onMessage: { addListener: noop }
    },
    permissions: {
      contains: async () => true,
      request: async () => true,
      remove: async () => true,
      onAdded: { addListener: noop },
      onRemoved: { addListener: noop }
    },
    tabs: { query: async () => [], create: noop },
    windows: { WINDOW_ID_CURRENT: -2 },
    scripting: { executeScript: async () => [] }
  };
})();
