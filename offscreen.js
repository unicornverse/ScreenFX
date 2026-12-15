/* ============================================================================
 * Screenick — offscreen sound player
 * ----------------------------------------------------------------------------
 * The one place Screenick makes sound. The service worker creates this
 * document on demand (chrome.offscreen, reason AUDIO_PLAYBACK) and forwards
 * the effect runtime's requests to it. An AudioContext in the page itself
 * would stay suspended until someone clicks the page, and an effect started
 * from the popup or a schedule never gets that click; this document is not
 * bound by the page's autoplay policy.
 *
 * Messages (from background.js, target 'sfx-offscreen'):
 *   play    { tab, page, id, name, opts, sentAt }   start a sound
 *   stop    { tab, page, id, fade? }                 stop one
 *   stopAll { tab, page, upTo?, fade? }              stop a tab's sounds: every
 *           sound from other page loads in that tab, and this page's sounds
 *           with id <= upTo (so a stop never catches a sound sent after it)
 *   warm    {}                                       build the audio graph early
 *   status  {}                                       for tests
 * Every message gets a synchronous { ok } reply so the worker knows this
 * document is listening.
 * ========================================================================== */

/* global SfxSynth */

let ac = null;
let eng = null;
const live = new Map();          // "tab|page|id" -> { v, tab, page, id }

function engine() {
  if (!eng) {
    ac = new AudioContext({ latencyHint: 'interactive' });
    eng = SfxSynth.create(ac, { timer: (fn, ms) => setTimeout(fn, ms) });
  }
  if (ac.state === 'suspended') ac.resume().catch(() => { /* retried on the next play */ });
  return eng;
}

const fadeOf = (m) => Math.min(2, Math.max(0.005, Number(m.fade) || 0.08));
const keyOf = (tab, page, id) => `${tab}|${page}|${id}`;

function prune() {
  for (const [k, r] of live) if (r.v.done) live.delete(k);
}

function handle(m) {
  switch (m.op) {
    case 'warm':
      engine();
      return { ok: true, state: ac.state };

    case 'play': {
      const e = engine();
      const late = Math.max(0, Date.now() - (Number(m.sentAt) || Date.now()));
      const v = e.play(String(m.name), { ...(m.opts || {}), late });
      if (!v) return { ok: false, error: 'unknown sound: ' + m.name };
      const k = keyOf(m.tab, m.page, m.id);
      const prev = live.get(k);
      if (prev) prev.v.stop(0.03);
      live.set(k, { v, tab: m.tab, page: m.page, id: m.id });
      prune();
      return { ok: true, state: ac.state };
    }

    case 'stop': {
      const k = keyOf(m.tab, m.page, m.id);
      const r = live.get(k);
      if (r) { r.v.stop(fadeOf(m)); live.delete(k); }
      return { ok: true };
    }

    case 'stopAll': {
      if (!eng) return { ok: true };
      const doomed = new Set();
      for (const [k, r] of live) {
        if (r.tab !== m.tab) continue;
        if (r.page === m.page && m.upTo != null && r.id > m.upTo) continue;
        doomed.add(r.v);
        live.delete(k);
      }
      if (doomed.size) eng.stopAll(fadeOf(m), (v) => doomed.has(v));
      return { ok: true };
    }

    case 'status':
      prune();
      return { ok: true, state: ac ? ac.state : 'none', active: eng ? eng.active : 0, live: live.size };

    default:
      return { ok: false, error: 'unknown op: ' + m.op };
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'sfx-offscreen') return false;
  let res;
  try {
    res = handle(msg);
  } catch (err) {
    console.warn('[Screenick] sound failed:', err);
    res = { ok: false, error: String((err && err.message) || err) };
  }
  sendResponse(res);
  return false;
});
