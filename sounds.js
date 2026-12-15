/* ============================================================================
 * Screenick — sound synthesis
 * ----------------------------------------------------------------------------
 * Every sound the effects make, synthesised with Web Audio. There are no audio
 * files: each sound is built from filtered noise, oscillators, envelopes and
 * generated reverb, with fresh random variation on every play.
 *
 * Loaded by offscreen.html (live playback, owned by the service worker) and
 * by any page that wants to render a sound offline (OfflineAudioContext).
 * Nothing here touches chrome.* APIs.
 *
 *   const eng = SfxSynth.create(audioContext, { timer: setTimeout });
 *   const voice = eng.play('firework-boom', { pan: -0.3, volume: 0.8 });
 *   voice.stop(0.1);                          // fade out over 100 ms
 *
 * Options every sound accepts (times in ms, like the rest of Screenick):
 *   volume    0..2, multiplies the sound's own level (default 1)
 *   delay     ms from now before it starts (default 0)
 *   duration  ms, for sounds that have a length (beds, loops, swells)
 *   pan       -1 (left) .. 1 (right)
 *   late      ms the request spent in transit; taken off the delay so a
 *             sound scheduled ahead still lands on its beat
 * Some sounds read extra options; see the catalogue at the bottom.
 *
 * Signal flow
 *   voice -> panner -> gate ----------------------------> master
 *   voice -> send gate -> shared convolver (room|hall|sky) -> master
 *   master = glue compressor -> brick-wall limiter -> soft clipper -> out
 *   The clipper's curve tops out at 0.93, so nothing can reach full scale.
 * ========================================================================== */

/* exported SfxSynth */
const SfxSynth = (() => {
  'use strict';

  const rand = (a, b) => a + Math.random() * (b - a);
  const rint = (a, b) => Math.floor(rand(a, b + 1));
  const pick = (a) => a[(Math.random() * a.length) | 0];
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  const TAU = Math.PI * 2;
  const EPS = 0.0001;                       // exponential ramps cannot reach 0

  /* ---------- buffers ------------------------------------------------------ */

  /** An AudioBuffer filled by fill(channelData, channelIndex, sampleRate). */
  function buffer(ac, seconds, channels, fill) {
    const len = Math.max(1, Math.round(seconds * ac.sampleRate));
    const b = ac.createBuffer(channels, len, ac.sampleRate);
    for (let c = 0; c < channels; c++) fill(b.getChannelData(c), c, ac.sampleRate);
    return b;
  }

  const NOISE = {
    white(d) { for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; },
    // Paul Kellet's pink filter: -3 dB/octave, the colour of most natural noise
    pink(d) {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520; b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.0168980;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
    },
    // leaky-integrated white: -6 dB/octave, rumble and surf
    brown(d) {
      let last = 0;
      for (let i = 0; i < d.length; i++) {
        last = (last + 0.02 * (Math.random() * 2 - 1)) / 1.02;
        d[i] = last * 3.5;
      }
    }
  };

  /** Stereo reverb impulse: early reflections, then a decaying noise tail
   *  that darkens as it goes (air and walls soak up the highs first). */
  function impulse(ac, { len, rt60, pre = 0.01, bright = 0.6, dark = 0.08, er = [], echoes = [] }) {
    return buffer(ac, len + pre, 2, (d, c, sr) => {
      const off = Math.round(pre * sr);
      const n = d.length - off;
      let lp = 0;
      const k = 6.907755 / rt60;           // ln(1000): -60 dB at rt60
      for (let i = 0; i < n; i++) {
        const t = i / sr;
        const coef = bright + (dark - bright) * Math.min(1, t / (rt60 * 0.8));
        lp += ((Math.random() * 2 - 1) - lp) * coef;
        const fadeIn = Math.min(1, t / 0.004);
        const fadeOut = Math.min(1, (n - i) / (0.05 * sr));
        d[off + i] = lp * Math.exp(-k * t) * fadeIn * fadeOut;
      }
      // early reflections: a few discrete taps, different per ear
      for (const [et, eg] of er) {
        const j = Math.round((et + (c ? rand(0.0005, 0.002) : 0)) * sr);
        for (let q = 0; q < 24 && j + q < d.length; q++) d[j + q] += eg * (Math.random() * 2 - 1) * Math.exp(-q / 6) * 3;
      }
      // late, distinct echoes (buildings across a valley): smeared bursts
      for (const [et, eg, smear] of echoes) {
        const j0 = Math.round((et + (c ? rand(-0.01, 0.01) : 0)) * sr);
        const w = Math.round(smear * sr);
        let e = 0;
        for (let q = 0; q < w * 4 && j0 + q < d.length; q++) {
          e += ((Math.random() * 2 - 1) - e) * 0.12;
          d[j0 + q] += eg * e * Math.exp(-q / w) * 2.2;
        }
      }
    });
  }

  /** Soft clipper curve: linear to 0.7, then a tanh shoulder that never
   *  passes 0.93. WaveShaper clamps its input to [-1, 1], so neither can the
   *  output. */
  function softClipCurve() {
    const n = 4096, c = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
      c[i] = Math.sign(x) * (a <= 0.7 ? a : 0.7 + 0.3 * Math.tanh((a - 0.7) / 0.3));
    }
    return c;
  }

  /** Drive curve for saturating a single sound (tape-ish warmth). */
  function driveCurve(k) {
    const n = 2048, c = new Float32Array(n), norm = Math.tanh(k);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(k * x) / norm; }
    return c;
  }

  /** Smooth random curve, n points in roughly [0, 1]: a few slow sines plus
   *  smoothed noise. Used for gusts, swells and wandering filters. */
  function wander(n, speed = 1) {
    const out = new Float32Array(n);
    const waves = [0, 1, 2].map(() => ({ f: rand(0.6, 2.2) * speed, p: rand(0, TAU), a: rand(0.5, 1) }));
    let s = Math.random(), target = Math.random();
    const sum = waves.reduce((q, w) => q + w.a, 0) + 1;
    for (let i = 0; i < n; i++) {
      if (Math.random() < 0.03 * speed) target = Math.random();
      s += (target - s) * 0.05 * speed;
      let v = s;
      for (const w of waves) v += w.a * (0.5 + 0.5 * Math.sin(w.p + (i / n) * TAU * w.f));
      out[i] = v / sum;
    }
    return out;
  }

  /* ========================================================================
   * Voice: one playing sound and every node it made, so it can be faded and
   * torn down as a unit.
   * ====================================================================== */
  class Voice {
    constructor(eng, name, o) {
      const ac = eng.ac;
      this.eng = eng; this.ac = ac; this.name = name;
      this.nodes = []; this.srcs = []; this.gates = []; this.wets = {};
      this.level = clamp(o.volume == null ? 1 : +o.volume || 0, 0, 2) * eng.levelOf(name);
      this.done = false;
      this.panner = ac.createStereoPanner();
      this.panner.pan.value = clamp(+o.pan || 0, -1, 1);
      this.gate = ac.createGain();
      this.gate.gain.value = this.level;
      this.dry = ac.createGain();
      this.dry.connect(this.panner); this.panner.connect(this.gate); this.gate.connect(eng.input);
      this.nodes.push(this.panner, this.gate, this.dry);
      this.gates.push(this.gate);
    }
    /** Track a node for teardown. */
    keep(n) { this.nodes.push(n); return n; }
    gain(v = 1) { const g = this.ac.createGain(); g.gain.value = v; return this.keep(g); }
    filter(type, freq, Q = 0.707, gainDb = 0) {
      const f = this.ac.createBiquadFilter();
      f.type = type; f.frequency.value = freq; f.Q.value = Q; f.gain.value = gainDb;
      return this.keep(f);
    }
    shaper(curve) { const s = this.ac.createWaveShaper(); s.curve = curve; s.oversample = '2x'; return this.keep(s); }
    pan(v) { const p = this.ac.createStereoPanner(); p.pan.value = clamp(v, -1, 1); return this.keep(p); }
    /** Connect a -> b -> c ..., returning the last. */
    chain(...ns) { for (let i = 0; i < ns.length - 1; i++) ns[i].connect(ns[i + 1]); return ns[ns.length - 1]; }
    /** The send into a shared reverb, gated with the voice. */
    wet(bus, amount = 1) {
      if (!this.wets[bus]) {
        const g = this.ac.createGain();
        g.gain.value = this.level;
        g.connect(this.eng.reverb(bus));
        this.nodes.push(g); this.gates.push(g);
        this.wets[bus] = g;
      }
      const s = this.gain(amount);
      s.connect(this.wets[bus]);
      return s;
    }
    /** Send node n to the dry path and to reverbs: out(n, {hall: .3}). */
    out(n, sends, dry = 1) {
      if (dry === 1) n.connect(this.dry);
      else if (dry > 0) n.connect(this.gain(dry)).connect(this.dry);
      if (sends) for (const k in sends) n.connect(this.wet(k, sends[k]));
      return n;
    }
    src(node, t0, t1, offset) {
      this.keep(node); this.srcs.push(node);
      if (offset != null) node.start(t0, offset); else node.start(t0);
      if (t1 != null) node.stop(Math.max(t0 + 0.001, t1));
      return node;
    }
    osc(type, freq, t0, t1) {
      const o = this.ac.createOscillator();
      o.type = type; o.frequency.value = freq;
      return this.src(o, t0, t1);
    }
    /** Looping noise from a random point in the shared buffer. */
    noise(kind, t0, t1, rate = 1) {
      const s = this.ac.createBufferSource();
      const b = this.eng.noise(kind);
      s.buffer = b; s.loop = true; s.playbackRate.value = rate;
      return this.src(s, t0, t1, rand(0, b.duration - 0.05));
    }
    play(buf, t0, { loop = false, t1 = null, rate = 1 } = {}) {
      const s = this.ac.createBufferSource();
      s.buffer = buf; s.loop = loop; s.playbackRate.value = rate;
      return this.src(s, t0, t1 != null ? t1 : (loop ? null : t0 + buf.duration / rate + 0.01), loop ? rand(0, buf.duration * 0.9) : null);
    }
    /** Piecewise envelope on a param: [[t, v, 'lin'|'exp'|'set'], ...]. */
    env(param, t0, pts) {
      param.setValueAtTime(pts[0][1], t0 + pts[0][0]);
      for (let i = 1; i < pts.length; i++) {
        const [dt, v, mode] = pts[i];
        const at = t0 + dt;
        if (mode === 'set') param.setValueAtTime(v, at);
        else if (mode === 'lin') param.linearRampToValueAtTime(v, at);
        else param.exponentialRampToValueAtTime(Math.max(EPS, v), at);
      }
      return param;
    }
    curve(param, t0, dur, values, scale = 1, offset = 0) {
      const c = new Float32Array(values.length);
      for (let i = 0; i < c.length; i++) c[i] = values[i] * scale + offset;
      param.setValueAtTime(c[0], t0);
      param.setValueCurveAtTime(c, t0 + 0.001, Math.max(0.01, dur - 0.002));
      return param;
    }
    /** Fade out and release. fade in seconds. */
    stop(fade = 0.08) {
      if (this.done) return;
      const now = this.ac.currentTime, f = Math.max(0.005, fade);
      for (const g of this.gates) {
        const p = g.gain;
        if (p.cancelAndHoldAtTime) p.cancelAndHoldAtTime(now);
        else { p.cancelScheduledValues(now); p.setValueAtTime(p.value, now); }
        p.linearRampToValueAtTime(0, now + f);
      }
      for (const s of this.srcs) { try { s.stop(now + f + 0.02); } catch (err) { /* already stopped */ } }
      this.finish(now + f + 0.05);
    }
    /** Tear the graph down once nothing more can sound. */
    finish(at) {
      if (this.done) return;
      this.done = true;
      this.eng.release(this, at);
    }
  }

  /* ========================================================================
   * The sounds. Each is (voice, startTime, opts) -> end time (s). opts.dur is
   * the requested duration in seconds, when one was given.
   * ====================================================================== */

  /* ---- fireworks -------------------------------------------------------- */

  /** A mortar thump at the rack, then the shell's hiss as it climbs (and on
   *  some shells a whistle). opts.duration = the climb, so it ends at the
   *  break. */
  function fireworkLaunch(v, t, o) {
    const T = clamp(o.dur || rand(1, 1.6), 0.3, 4);
    // mortar: a short low thud and a puff of noise
    const th = v.osc('sine', rand(95, 125), t, t + 0.35);
    th.frequency.exponentialRampToValueAtTime(rand(38, 48), t + 0.12);
    const thg = v.gain(0);
    v.env(thg.gain, t, [[0, 0], [0.004, 0.55, 'lin'], [0.25, EPS]]);
    v.out(v.chain(th, thg), { sky: 0.5 });
    const pf = v.noise('pink', t, t + 0.25);
    const pg = v.gain(0);
    v.env(pg.gain, t, [[0, 0], [0.003, 0.5, 'lin'], [0.16, EPS]]);
    v.out(v.chain(pf, v.filter('lowpass', 900, 0.8), pg), { sky: 0.6 });
    // the climb: a hiss that rises and thins as the shell slows
    const hs = v.noise('white', t + 0.02, t + T + 0.15);
    const bp = v.filter('bandpass', 700, 0.9);
    v.env(bp.frequency, t, [[0, rand(600, 800)], [T * 0.55, rand(2200, 3000)], [T, rand(1400, 1800)]]);
    const am = v.gain(0.75);
    const lfo = v.osc('sine', rand(16, 28), t, t + T + 0.15);
    v.chain(lfo, v.gain(0.25)).connect(am.gain);
    const hg = v.gain(0);
    v.env(hg.gain, t, [[0, 0], [0.06, 0.13, 'lin'], [T * 0.5, 0.08], [T + 0.05, EPS]]);
    v.out(v.chain(hs, bp, am, hg), { sky: 0.25 });
    // the whistle: a narrow band of noise sweeping up, wobbling
    if (o.whistle != null ? o.whistle : Math.random() < 0.3) {
      const wn = v.noise('white', t + 0.05, t + T + 0.1);
      const f0 = rand(1100, 1500), f1 = rand(2800, 3600);
      const wb = v.filter('bandpass', f0, 38);
      const ws = v.osc('sine', f0, t + 0.05, t + T + 0.1);
      for (const p of [wb.frequency, ws.frequency]) {
        p.setValueAtTime(f0, t + 0.05);
        p.exponentialRampToValueAtTime(f1, t + T * 0.95);
      }
      const vib = v.osc('sine', rand(7, 11), t, t + T + 0.1);
      const vg = v.chain(vib, v.gain(rand(20, 40)));
      vg.connect(wb.frequency); vg.connect(ws.frequency);
      const wg = v.gain(0);
      v.env(wg.gain, t, [[0, 0], [0.15, 0.5, 'lin'], [T * 0.85, 0.45, 'lin'], [T + 0.05, EPS]]);
      const sg = v.gain(0.025);
      wb.connect(wg); v.chain(ws, sg, wg);
      wn.connect(wb);
      v.out(wg, { sky: 0.4 }, 0.9);
    }
    return t + T + 0.3;
  }

  /** Crackle: hundreds of tiny dry pops, the "dragon eggs" of a crackling
   *  shell. Rendered sample by sample, panned wide. */
  function crackleBuffer(ac, dur, density) {
    const sr = ac.sampleRate, n = Math.round(dur * sr);
    const L = new Float32Array(n), Rr = new Float32Array(n);
    const count = Math.round(density * dur);
    for (let k = 0; k < count; k++) {
      // most pops early, thinning out: a burst of crackle that dies away
      const u = Math.pow(Math.random(), 1.6);
      const at = Math.round(u * (n - 400));
      const len = rint(30, 160);
      const a = Math.pow(Math.random(), 2.2) * (1 - u * 0.6);
      const p = Math.random();
      const gl = Math.cos(p * Math.PI / 2), gr = Math.sin(p * Math.PI / 2);
      for (let q = 0; q < len; q++) {
        const s = (Math.random() * 2 - 1) * a * Math.exp(-q / (len / 5));
        L[at + q] += s * gl; Rr[at + q] += s * gr;
      }
    }
    const b = ac.createBuffer(2, n, sr);
    // pre-emphasis: crackle is all top end
    for (const [c, src] of [[0, L], [1, Rr]]) {
      const d = b.getChannelData(c);
      let prev = 0;
      for (let i = 0; i < n; i++) { d[i] = (src[i] - 0.9 * prev) * 0.9; prev = src[i]; }
    }
    return b;
  }

  /** The break: a sharp crack, a deep chest boom, the boom coming back off
   *  buildings, and on crackling shells a shower of pops. */
  function fireworkBoom(v, t, o) {
    const size = clamp(o.size || rand(0.8, 1.1), 0.4, 1.5);
    const dist = clamp(o.distance != null ? o.distance : rand(0.15, 0.6), 0, 1);
    const near = 1 - dist * 0.55;
    // the crack of the bursting charge
    const cr = v.noise('white', t, t + 0.06);
    const cg = v.gain(0);
    v.env(cg.gain, t, [[0, 0], [0.0015, 0.8 * near, 'lin'], [0.045, EPS]]);
    v.out(v.chain(cr, v.filter('highpass', rand(500, 900)), v.filter('lowpass', 9000 - dist * 5000), cg), { sky: 0.7 });
    // the body: low noise through a closing lowpass, driven a little
    const bn = v.noise('brown', t, t + 2.2);
    const lp = v.filter('lowpass', 1600, 0.9);
    v.env(lp.frequency, t, [[0, rand(1400, 2000) * near], [0.08, 600], [0.6, 140], [1.6, 80]]);
    const bg = v.gain(0);
    const decay = 0.7 + 0.5 * size;
    v.env(bg.gain, t, [[0, 0], [0.004, 1.6 * size, 'lin'], [0.12, 0.7 * size], [decay + 0.6, EPS]]);
    const body = v.chain(bn, lp, v.shaper(driveCurve(1.8)), bg);
    v.out(body, { sky: 0.9 });
    // sub thump you feel more than hear
    const sub = v.osc('sine', rand(58, 70), t, t + 1.2);
    sub.frequency.exponentialRampToValueAtTime(rand(30, 36), t + 0.4);
    const sg = v.gain(0);
    v.env(sg.gain, t, [[0, 0], [0.006, 0.75 * size * near, 'lin'], [0.9, EPS]]);
    v.out(v.chain(sub, sg), { sky: 0.3 });
    // a mid thud so it reads on laptop speakers too
    const md = v.noise('pink', t, t + 0.5);
    const mg = v.gain(0);
    v.env(mg.gain, t, [[0, 0], [0.003, 0.55 * size * near, 'lin'], [0.32, EPS]]);
    v.out(v.chain(md, v.filter('bandpass', rand(160, 240), 1.1), mg), { sky: 0.5 });
    // slap-back off the buildings: a darker copy, a beat later
    const dl = v.keep(v.ac.createDelay(1.5));
    dl.delayTime.value = rand(0.28, 0.6);
    const fb = v.gain(rand(0.18, 0.3));
    const eg = v.gain(rand(0.22, 0.32));
    v.chain(body, v.filter('lowpass', 700), dl, eg);
    v.chain(dl, v.filter('lowpass', 500), fb, dl);
    v.chain(eg, v.pan(rand(-0.6, 0.6))).connect(v.dry);
    eg.connect(v.wet('sky', 0.5));
    // crackle
    if (o.crackle) {
      const cb = crackleBuffer(v.ac, rand(1.4, 2.2), rand(140, 260) * (o.crackle === true ? 1 : +o.crackle));
      const cs = v.play(cb, t + rand(0.25, 0.5));
      const cgg = v.gain(0.55 * near);
      v.out(v.chain(cs, v.filter('highpass', 1800), cgg), { sky: 0.35 });
    }
    return t + 3.2;
  }

  /* ---- storm ------------------------------------------------------------- */

  /** Thunder. Near strikes tear first (a ripping crack), then roll; far ones
   *  only roll, darker and slower. opts.distance 0 (overhead) .. 1 (far). */
  function thunder(v, t, o) {
    const d = clamp(o.distance != null ? o.distance : rand(0, 1), 0, 1);
    const I = clamp(o.intensity != null ? o.intensity : 1, 0.2, 1.3);
    const dur = rand(4.5, 6.5) + d * 1.5;
    // the roll: lumps of energy arriving from different parts of the channel
    const N = 400, roll = new Float32Array(N);
    const lumps = rint(5, 9);
    let c = d < 0.35 ? rand(0.01, 0.04) : rand(0.05, 0.12);
    for (let k = 0; k < lumps; k++) {
      const a = (k === 0 ? 1 : rand(0.35, 0.95)) * Math.pow(1 - c, 0.8);
      const w = rand(0.025, 0.08) * (1 + c);
      for (let i = 0; i < N; i++) {
        const x = i / N;
        if (x < c) roll[i] += a * Math.exp(-Math.pow((x - c) / (w * 0.35), 2));
        else roll[i] += a * Math.exp(-(x - c) / (w * 2.2));
      }
      c += rand(0.04, 0.16);
    }
    let mx = 0;
    for (let i = 0; i < N; i++) {
      const x = i / N;
      roll[i] *= Math.pow(1 - x, 1.3) * (0.85 + 0.15 * Math.random());
      mx = Math.max(mx, roll[i]);
    }
    for (let i = 0; i < N; i++) roll[i] /= mx || 1;
    roll[N - 1] = 0;

    const rn = v.noise('brown', t, t + dur + 0.1);
    const lp = v.filter('lowpass', 300, 0.6);
    v.curve(lp.frequency, t, dur, roll, 120 + 520 * (1 - d), 70 + 80 * (1 - d));
    const lp2 = v.filter('lowpass', 900 - 500 * d, 0.5);
    const rg = v.gain(0);
    v.curve(rg.gain, t, dur, roll, 2.6 * I * (1 - 0.35 * d));
    v.out(v.chain(rn, lp, lp2, v.shaper(driveCurve(1.4)), rg), { sky: 0.6 });
    // second, decorrelated layer for width
    const rn2 = v.noise('brown', t, t + dur + 0.1);
    const rg2 = v.gain(0);
    v.curve(rg2.gain, t, dur, roll, 1.6 * I * (1 - 0.35 * d));
    v.chain(rn2, v.filter('lowpass', 220 + 300 * (1 - d), 0.6), rg2, v.pan(rand(-0.7, 0.7))).connect(v.dry);
    rg2.connect(v.wet('sky', 0.5));
    // sub-bass weight on the first lump
    const sub = v.osc('sine', rand(32, 40), t, t + 2.4);
    const sbg = v.gain(0);
    v.env(sbg.gain, t, [[0, 0], [0.05 + d * 0.3, 0.5 * I * (1 - 0.5 * d), 'lin'], [2.2, EPS]]);
    v.out(v.chain(sub, sbg));
    // close strikes: the channel rips, a fast crackling tear
    if (d < 0.55) {
      const TN = 160, tear = new Float32Array(TN);
      for (let i = 0; i < TN; i++) {
        const x = i / TN;
        tear[i] = Math.pow(Math.random(), 2.5) * Math.exp(-x * 4) * Math.min(1, x * 40);
      }
      tear[TN - 1] = 0;
      const td = rand(0.35, 0.6);
      const tn = v.noise('white', t, t + td + 0.05);
      const tg = v.gain(0);
      v.curve(tg.gain, t, td, tear, 1.5 * I * (1 - d / 0.55));
      v.out(v.chain(tn, v.filter('highpass', 350), v.filter('lowpass', 6000), tg), { sky: 0.8 });
      // the crack's low body
      const cb = v.noise('pink', t, t + 0.8);
      const cg = v.gain(0);
      v.env(cg.gain, t, [[0, 0], [0.006, 1.3 * I * (1 - d), 'lin'], [0.7, EPS]]);
      v.out(v.chain(cb, v.filter('lowpass', 1200), cg), { sky: 0.7 });
    }
    return t + dur + 0.2;
  }

  /** Rain against the window: a broad hiss, heavier low wash, and individual
   *  drops ticking on the glass. Fades over opts.fadeIn / fadeOut (ms). */
  function rain(v, t, o) {
    const dur = clamp(o.dur || 10, 1, 180);
    const fi = clamp((o.fadeIn || 1200) / 1000, 0.05, dur / 2);
    const fo = clamp((o.fadeOut || 1500) / 1000, 0.05, dur / 2);
    const env = v.gain(0);
    v.env(env.gain, t, [[0, 0], [fi, 1, 'lin'], [dur - fo, 1, 'lin'], [dur, 0, 'lin']]);
    env.connect(v.dry);
    env.connect(v.wet('room', 0.15));
    const hiss = v.noise('pink', t, t + dur);
    v.chain(hiss, v.filter('highpass', 450), v.filter('lowpass', 7000), v.gain(0.22), env);
    const hiss2 = v.noise('white', t, t + dur);
    v.chain(hiss2, v.filter('bandpass', rand(2500, 3500), 0.5), v.gain(0.05), v.pan(rand(-0.4, 0.4)), env);
    const wash = v.noise('brown', t, t + dur);
    v.chain(wash, v.filter('lowpass', 380), v.gain(0.28), env);
    // drops: a few seconds of individual drops, looped
    const sr = v.ac.sampleRate;
    const drops = buffer(v.ac, 5, 2, (dd, ch) => {
      const n = dd.length, rate = 260;
      for (let k = 0; k < rate * 5; k++) {
        const at = rint(0, n - 600);
        const f = rand(1800, 7500), tau = rand(0.0008, 0.004) * sr;
        const a = Math.pow(Math.random(), 3.2) * 0.9;
        const w = TAU * f / sr, ph = rand(0, TAU);
        const len = Math.min(500, Math.round(tau * 6));
        for (let q = 0; q < len; q++) dd[at + q] += a * Math.sin(ph + w * q) * Math.exp(-q / tau);
        if (ch && Math.random() < 0.5) k++;          // decorrelate the ears
      }
    });
    const ds = v.play(drops, t, { loop: true, t1: t + dur });
    v.chain(ds, v.filter('highpass', 1200), v.gain(0.45), env);
    return t + dur;
  }

  /* ---- glass -------------------------------------------------------------- */

  /** A hard knock on glass, the crack racing out (a fast, dense run of
   *  fracture ticks), then tiny shards ringing. opts.spread = the crack
   *  front's time in ms; opts.size 0.4..1.2. */
  function glassCrack(v, t, o) {
    const size = clamp(o.size || 1, 0.3, 1.3);
    const spread = clamp((o.spread || rand(160, 280)) / 1000, 0.08, 0.5);
    // the knock
    const kn = v.osc('sine', rand(150, 190), t, t + 0.2);
    kn.frequency.exponentialRampToValueAtTime(rand(80, 100), t + 0.08);
    const kg = v.gain(0);
    v.env(kg.gain, t, [[0, 0], [0.002, 0.6 * size, 'lin'], [0.12, EPS]]);
    v.out(v.chain(kn, kg), { room: 0.3 });
    const kz = v.noise('white', t, t + 0.08);
    const kzg = v.gain(0);
    v.env(kzg.gain, t, [[0, 0], [0.0008, 0.9 * size, 'lin'], [0.035, EPS]]);
    v.out(v.chain(kz, v.filter('bandpass', rand(1000, 1600), 1.2), kzg), { room: 0.4 });
    // fracture + shards, rendered at the sample level
    const sr = v.ac.sampleRate, len = 1.3;
    const fr = buffer(v.ac, len, 2, (d, ch) => {
      const n = d.length;
      // fracture ticks: densest just after impact, racing out over `spread`
      const ticks = rint(90, 160);
      for (let k = 0; k < ticks; k++) {
        const u = Math.pow(Math.random(), 1.8);
        const at = Math.round((0.002 + u * spread) * sr) + (ch ? rint(0, 30) : 0);
        const l = rint(8, 70), a = Math.pow(Math.random(), 1.4) * (1 - u * 0.7);
        for (let q = 0; q < l && at + q < n; q++) d[at + q] += (Math.random() * 2 - 1) * a * Math.exp(-q / (l / 4));
      }
      // a grinding tear under the ticks
      const tl = Math.round(spread * sr);
      let e = 0;
      for (let i = 0; i < tl; i++) {
        if (Math.random() < 0.02) e = Math.random();
        e *= 0.995;
        d[Math.round(0.003 * sr) + i] += (Math.random() * 2 - 1) * e * 0.35 * (1 - i / tl);
      }
      // shards: inharmonic plate modes, short and bright
      const pings = rint(6, 11);
      for (let k = 0; k < pings; k++) {
        const at = Math.round((0.03 + Math.pow(Math.random(), 1.5) * 0.75) * sr);
        const f0 = rand(2400, 6800), a = rand(0.06, 0.22) * (ch === (k & 1) ? 1 : 0.45);
        const modes = [[1, 1, rand(0.08, 0.3)], [rand(2.25, 2.4), 0.5, rand(0.04, 0.15)], [rand(4.1, 4.4), 0.3, rand(0.02, 0.08)]];
        for (const [ratio, g, tau] of modes) {
          const w = TAU * f0 * ratio / sr;
          if (f0 * ratio > sr * 0.45) continue;
          const l = Math.min(n - at, Math.round(tau * 6 * sr));
          const ph = rand(0, TAU);
          for (let q = 0; q < l; q++) d[at + q] += a * g * Math.sin(ph + w * q) * Math.exp(-q / (tau * sr)) * Math.min(1, q / 12);
        }
      }
      // pre-emphasis keeps it glassy rather than papery
      let prev = 0;
      for (let i = 0; i < n; i++) { const x = d[i]; d[i] = x - 0.6 * prev; prev = x; }
    });
    const fs = v.play(fr, t + 0.001);
    const fg = v.gain(0.75 * size);
    v.out(v.chain(fs, v.filter('highpass', 700), v.filter('peaking', 3800, 1, 4), fg), { room: 0.35, hall: 0.1 });
    return t + len + 0.1;
  }

  /* ---- glitch -------------------------------------------------------------- */

  /** One burst of broken signal: hard-switched segments of sample-and-hold
   *  static, mains buzz, modem-like screech and dropouts. opts.duration,
   *  opts.amp 0..1. */
  function glitchBurst(v, t, o) {
    const dur = clamp(o.dur || rand(0.08, 0.3), 0.02, 3);
    const amp = clamp(o.amp != null ? +o.amp : 1, 0.1, 1);
    const sr = v.ac.sampleRate;
    const mono = new Float32Array(Math.round(dur * sr));
    let i = 0;
    while (i < mono.length) {
      const segLen = Math.min(mono.length - i, Math.round(rand(0.006, 0.06) * sr));
      const kind = Math.random();
      const a = rand(0.35, 1);
      if (kind < 0.3) {                                     // S&H static, few bits
        const hold = rint(2, 14), bits = rint(2, 5), q = Math.pow(2, bits);
        let s = 0;
        for (let k = 0; k < segLen; k++) { if (k % hold === 0) s = Math.round((Math.random() * 2 - 1) * q) / q; mono[i + k] = s * a; }
      } else if (kind < 0.55) {                             // mains buzz, clipped harmonics
        const f = pick([50, 60, 100, 120, 180, 240]) * rand(0.98, 1.02);
        for (let k = 0; k < segLen; k++) {
          const ph = ((i + k) * f / sr) % 1;
          mono[i + k] = a * (Math.max(-0.6, Math.min(0.6, Math.sin(ph * TAU) * 3)) + (Math.random() - 0.5) * 0.15);
        }
      } else if (kind < 0.75) {                             // data screech, stepping pitch
        let f = rand(600, 3500), ph = 0, next = 0;
        for (let k = 0; k < segLen; k++) {
          if (k >= next) { f = rand(600, 3500); next = k + Math.round(sr * rand(0.004, 0.012)); }
          ph += f / sr;
          mono[i + k] = a * 0.5 * ((ph % 1) < 0.5 ? 1 : -1);
        }
      } else if (kind < 0.88) {                             // crushed white noise
        for (let k = 0; k < segLen; k++) mono[i + k] = a * Math.round((Math.random() * 2 - 1) * 3) / 3;
      }                                                     // else: dropout, silence
      // 0.5 ms edges: abrupt, but no DC thump
      const edge = Math.min(24, segLen >> 1);
      for (let k = 0; k < edge; k++) { mono[i + k] *= k / edge; mono[i + segLen - 1 - k] *= k / edge; }
      i += segLen;
    }
    const b = v.ac.createBuffer(2, mono.length, sr);
    b.getChannelData(0).set(mono);
    const r = b.getChannelData(1);
    const lag = rint(0, 40);
    for (let k = 0; k < mono.length; k++) r[k] = mono[Math.max(0, k - lag)] * rand(0.85, 1);
    const s = v.play(b, t);
    const g = v.gain(0.32 * amp);
    v.out(v.chain(s, v.filter('highpass', 70), v.filter('lowpass', 9000), g), { room: 0.08 });
    return t + dur + 0.02;
  }

  /** The bed under the bursts: a mains hum and faint static that cuts dead
   *  at the end, like the display losing power. */
  function glitchHum(v, t, o) {
    const dur = clamp(o.dur || 6, 0.2, 180);
    const env = v.gain(0);
    // fade in briefly, hard cut at the end (2 ms, just enough to not click)
    v.env(env.gain, t, [[0, 0], [0.04, 1, 'lin'], [dur - 0.002, 1, 'set'], [dur, 0, 'lin']]);
    env.connect(v.dry);
    const f = pick([50, 60]);
    const h1 = v.osc('sawtooth', f, t, t + dur + 0.01);
    v.chain(h1, v.filter('lowpass', 420, 0.9), v.gain(0.09), env);
    const h2 = v.osc('square', f * 2, t, t + dur + 0.01);
    v.chain(h2, v.filter('bandpass', 1100, 3), v.gain(0.018), env);
    const st = v.noise('white', t, t + dur + 0.01);
    const flick = v.gain(0.5);
    const lfo = v.osc('square', rand(5, 9), t, t + dur + 0.01);
    v.chain(lfo, v.gain(0.4)).connect(flick.gain);
    v.chain(st, v.filter('highpass', 4500), flick, v.gain(0.018), env);
    return t + dur + 0.02;
  }

  /* ---- snap ---------------------------------------------------------------- */

  /** A finger snap: a crisp transient with a resonant body, and a large
   *  reverb behind it so it carries like it means something. */
  function fingerSnap(v, t, o) {
    const sr = v.ac.sampleRate;
    const f1 = rand(1700, 2500), f2 = rand(600, 850);
    const b = buffer(v.ac, 0.09, 2, (d, ch) => {
      const n = d.length;
      for (let i = 0; i < n; i++) {
        const x = i / sr;
        const atk = Math.min(1, i / (0.0004 * sr));
        const noise = (Math.random() * 2 - 1) * Math.exp(-x / 0.0055);
        const body = Math.sin(TAU * f1 * x) * Math.exp(-x / 0.009) * 0.7;
        const pop = Math.sin(TAU * f2 * x) * Math.exp(-x / 0.004) * 0.5;
        d[i] = atk * (noise * 0.9 + body + pop) * (ch ? 0.95 : 1);
      }
    });
    const s = v.play(b, t);
    const g = v.gain(0.85);
    v.out(v.chain(s, v.filter('highpass', 300), g), { room: 0.25, hall: 0.4 });
    // the palm thump under it
    const th = v.osc('sine', rand(260, 320), t, t + 0.06);
    th.frequency.exponentialRampToValueAtTime(150, t + 0.03);
    const tg = v.gain(0);
    v.env(tg.gain, t, [[0, 0], [0.001, 0.25, 'lin'], [0.04, EPS]]);
    v.out(v.chain(th, tg), { room: 0.2 });
    return t + 0.15;
  }

  /** Dust: a dry, sandy hiss as the page crumbles, sweeping from one side
   *  to the other. opts.panFrom / panTo. */
  function dust(v, t, o) {
    const dur = clamp(o.dur || 3, 0.4, 30);
    const p0 = clamp(o.panFrom != null ? +o.panFrom : -0.6, -1, 1), p1 = clamp(o.panTo != null ? +o.panTo : 0.6, -1, 1);
    v.panner.pan.setValueAtTime(p0, t);
    v.panner.pan.linearRampToValueAtTime(p1, t + dur);
    const env = v.gain(0);
    v.env(env.gain, t, [[0, 0], [dur * 0.25, 1, 'lin'], [dur * 0.6, 0.7, 'lin'], [dur, 0, 'lin']]);
    v.out(env, { hall: 0.25 });
    const grains = buffer(v.ac, 3, 2, (d) => {
      for (let k = 0; k < 2600 * 3; k++) {
        const at = rint(0, d.length - 60), l = rint(6, 40), a = Math.pow(Math.random(), 2.5) * 0.6;
        for (let q = 0; q < l; q++) d[at + q] += (Math.random() * 2 - 1) * a * (1 - q / l);
      }
    });
    v.chain(v.play(grains, t, { loop: true, t1: t + dur }), v.filter('highpass', 2500), v.gain(0.35), env);
    const hs = v.noise('pink', t, t + dur);
    const bp = v.filter('bandpass', 3000, 0.7);
    v.env(bp.frequency, t, [[0, 1800], [dur * 0.4, 4200], [dur, 2400]]);
    v.chain(hs, bp, v.gain(0.16), env);
    const wd = v.noise('brown', t, t + dur);
    v.chain(wd, v.filter('lowpass', 500), v.gain(0.12), env);
    return t + dur + 0.05;
  }

  /* ---- party popper -------------------------------------------------------- */

  /** A party popper: the cap's N-wave bang with the cardboard tube ringing,
   *  then the paper hissing out of it. */
  function popper(v, t, o) {
    const sr = v.ac.sampleRate;
    const f = rand(420, 680);
    const b = buffer(v.ac, 0.12, 2, (d, ch) => {
      for (let i = 0; i < d.length; i++) {
        const x = i / sr;
        // N-wave: a positive spike then a longer negative lobe
        const nw = x < 0.0004 ? x / 0.0004 : x < 0.0016 ? 1 - 2 * (x - 0.0004) / 0.0012 : -Math.exp(-(x - 0.0016) / 0.0012);
        const noise = (Math.random() * 2 - 1) * Math.exp(-x / 0.006) * 0.6;
        const tube = Math.sin(TAU * f * x) * Math.exp(-x / 0.02) * 0.35;
        d[i] = (nw * 0.9 + noise + tube) * (ch ? 0.97 : 1);
      }
    });
    v.out(v.chain(v.play(b, t), v.filter('highpass', 120), v.gain(0.9)), { room: 0.3 });
    // paper spraying out: fluttery, fading
    const pn = v.noise('pink', t + 0.005, t + 1);
    const am = v.gain(0.7);
    v.chain(v.osc('sine', rand(28, 45), t, t + 1), v.gain(0.3)).connect(am.gain);
    const pg = v.gain(0);
    v.env(pg.gain, t, [[0, 0], [0.02, 0.22, 'lin'], [0.15, 0.1], [0.9, EPS]]);
    v.out(v.chain(pn, v.filter('bandpass', rand(2000, 3200), 0.8), am, pg), { room: 0.25 });
    return t + 1.05;
  }

  /* ---- black hole -------------------------------------------------------- */

  /** A low rumble that grows with the hole, a swirling roar around it, and
   *  at opts.collapse (ms from start) an implosion and a deep boom. */
  function blackhole(v, t, o) {
    const dur = clamp(o.dur || 6, 1, 120);
    const col = o.collapse != null ? clamp(o.collapse / 1000, 0.3, dur) : null;
    const rise = clamp((o.rise || 1700) / 1000, 0.1, col != null ? Math.max(0.1, col - 0.1) : dur);
    const env = v.gain(0);
    const endFade = Math.min(1.2, dur * 0.2);
    const preCol = col != null ? col : dur - endFade;
    v.env(env.gain, t, [[0, 0], [rise, 1, 'lin'], [Math.max(rise + 0.01, preCol), 1, 'lin'],
      ...(col != null ? [[col + 0.05, 0.25, 'lin']] : []), [dur, 0, 'lin']]);
    v.out(env, { hall: 0.35 });
    // sub: two sines beating, sliding down as the hole grows
    for (const det of [0, rand(1.5, 3)]) {
      const s = v.osc('sine', 48 + det, t, t + dur + 0.05);
      s.frequency.setValueAtTime(50 + det, t);
      s.frequency.exponentialRampToValueAtTime(30 + det, t + rise * 1.5);
      v.chain(s, v.gain(0.34), env);
    }
    // rumble
    const rb = v.noise('brown', t, t + dur + 0.05);
    v.chain(rb, v.filter('lowpass', 110, 0.8), v.filter('lowpass', 160), v.gain(1.1), env);
    // the roar of matter spiralling in: a bandpass swept round and round
    const sw = v.noise('pink', t, t + dur + 0.05);
    const bp = v.filter('bandpass', 400, 3.5);
    const lfo = v.osc('sine', 0.25, t, t + dur + 0.05);
    lfo.frequency.linearRampToValueAtTime(1.1, t + Math.max(rise, preCol));
    v.chain(lfo, v.gain(260)).connect(bp.frequency);
    const swp = v.pan(0);
    v.chain(lfo, v.gain(0.7)).connect(swp.pan);
    v.chain(sw, bp, v.gain(0.13), swp, env);
    // a dark tonal groan
    const gr = v.osc('sawtooth', rand(54, 58), t, t + dur + 0.05);
    const gr2 = v.osc('sawtooth', rand(54, 58) * 1.012, t, t + dur + 0.05);
    const glp = v.filter('lowpass', 150, 2);
    gr.connect(glp); gr2.connect(glp);
    v.chain(glp, v.gain(0.06), env);
    if (col != null) {
      // implosion: everything sucked up into a high whoosh, then the boom
      const im = v.noise('white', t + col - 0.7, t + col + 0.02);
      const ilp = v.filter('bandpass', 200, 1.2);
      v.env(ilp.frequency, t + col - 0.7, [[0, 150], [0.7, 4500]]);
      const ig = v.gain(0);
      v.env(ig.gain, t + col - 0.7, [[0, 0], [0.68, 0.35, 'exp'], [0.7, 0, 'lin']]);
      v.out(v.chain(im, ilp, ig), { hall: 0.5 });
      const bm = v.osc('sine', 60, t + col, t + col + 2);
      bm.frequency.exponentialRampToValueAtTime(24, t + col + 1.2);
      const bg = v.gain(0);
      v.env(bg.gain, t + col, [[0, 0], [0.008, 0.95, 'lin'], [1.6, EPS]]);
      v.out(v.chain(bm, bg), { hall: 0.3 });
      const bn = v.noise('brown', t + col, t + col + 2);
      const bng = v.gain(0);
      v.env(bng.gain, t + col, [[0, 0], [0.005, 1.4, 'lin'], [1.4, EPS]]);
      v.out(v.chain(bn, v.filter('lowpass', 300), bng), { hall: 0.6 });
    }
    return t + dur + 0.1;
  }

  /* ---- underwater ------------------------------------------------------- */

  /** Under the surface: the muffling rush as the water closes over, a low
   *  pressure rumble, and bubbles (Minnaert resonances that rise in pitch
   *  as they rise) dulled by the water. */
  function underwater(v, t, o) {
    const dur = clamp(o.dur || 8, 1, 180);
    const fi = clamp((o.fadeIn || 1500) / 1000, 0.1, dur / 2);
    const fo = clamp((o.fadeOut || 1300) / 1000, 0.1, dur / 2);
    const env = v.gain(0);
    v.env(env.gain, t, [[0, 0], [fi, 1, 'lin'], [dur - fo, 1, 'lin'], [dur, 0, 'lin']]);
    v.out(env, { hall: 0.12 });
    // submerge: a rush that closes down as the water covers the glass
    const sb = v.noise('pink', t, t + fi + 0.6);
    const slp = v.filter('lowpass', 6000, 0.7);
    v.env(slp.frequency, t, [[0, 6500], [fi, 320], [fi + 0.6, 250]]);
    const sg = v.gain(0);
    v.env(sg.gain, t, [[0, 0], [fi * 0.5, 0.3, 'lin'], [fi + 0.6, EPS]]);
    v.out(v.chain(sb, slp, sg));
    // the bed
    const bed = v.noise('brown', t, t + dur);
    const blp = v.filter('lowpass', 320, 0.9);
    const sway = v.osc('sine', rand(0.08, 0.14), t, t + dur);
    v.chain(sway, v.gain(110)).connect(blp.frequency);
    v.chain(bed, blp, v.gain(0.9), env);
    const pr = v.osc('sine', rand(62, 72), t, t + dur);
    v.chain(pr, v.gain(0.05), env);
    // bubbles
    const sr = v.ac.sampleRate;
    const bub = buffer(v.ac, 7, 2, (d, ch) => {
      const n = d.length;
      let at = 0;
      while (at < n - sr * 0.2) {
        // clusters: a stream of small ones, now and then a big gloop
        const cluster = Math.random() < 0.35 ? rint(3, 9) : 1;
        let ct = at;
        for (let c = 0; c < cluster; c++) {
          const big = Math.random() < 0.15;
          const f0 = big ? rand(180, 380) : rand(380, 1300);
          const tau = (big ? rand(0.03, 0.06) : rand(0.008, 0.03)) * sr;
          const a = (big ? rand(0.5, 0.9) : rand(0.15, 0.55)) * (ch ? rand(0.6, 1) : rand(0.6, 1));
          const len = Math.min(n - ct, Math.round(tau * 6));
          let ph = 0;
          for (let q = 0; q < len; q++) {
            const f = f0 * (1 + 2.2 * q / (tau * 6));      // rising: the bubble shrinks as it rises
            ph += TAU * f / sr;
            d[ct + q] += a * Math.sin(ph) * Math.exp(-q / tau) * Math.min(1, q / 30);
          }
          ct += Math.round(rand(0.02, 0.09) * sr);
        }
        at = ct + Math.round(rand(0.08, 0.55) * sr);
      }
    });
    v.chain(v.play(bub, t + 0.2, { loop: true, t1: t + dur }), v.filter('lowpass', 1600, 0.8), v.gain(0.5), env);
    return t + dur + 0.05;
  }

  /* ---- snow ------------------------------------------------------------- */

  /** Winter wind: a gusting body of noise, two whistling resonances that
   *  rise with the gusts, a low buffeting, and faint ice ticks as the frost
   *  grows. */
  function wind(v, t, o) {
    const dur = clamp(o.dur || 8, 1, 180);
    const fi = clamp((o.fadeIn || 1500) / 1000, 0.1, dur / 2);
    const fo = clamp((o.fadeOut || 1500) / 1000, 0.1, dur / 2);
    const env = v.gain(0);
    v.env(env.gain, t, [[0, 0], [fi, 1, 'lin'], [dur - fo, 1, 'lin'], [dur, 0, 'lin']]);
    v.out(env, { hall: 0.15 });
    const pts = Math.max(32, Math.round(dur * 30));
    const gust = wander(pts, dur / 6);
    // body
    for (const side of [-0.6, 0.6]) {
      const bn = v.noise('pink', t, t + dur);
      const bp = v.filter('bandpass', 500, 0.6);
      const g2 = wander(pts, dur / 6);
      for (let i = 0; i < pts; i++) g2[i] = g2[i] * 0.5 + gust[i] * 0.5;
      v.curve(bp.frequency, t, dur, g2, 700, 250);
      const bg = v.gain(0);
      v.curve(bg.gain, t, dur, g2, 0.55, 0.12);
      v.chain(bn, bp, bg, v.pan(side), env);
    }
    // whistles
    for (let k = 0; k < 2; k++) {
      const wn = v.noise('white', t, t + dur);
      const bp = v.filter('bandpass', 800, rand(14, 22));
      const g2 = wander(pts, dur / 5);
      for (let i = 0; i < pts; i++) g2[i] = g2[i] * 0.4 + gust[i] * 0.6;
      v.curve(bp.frequency, t, dur, g2, rand(500, 800), rand(380, 520) + k * 200);
      const g3 = new Float32Array(pts);
      for (let i = 0; i < pts; i++) g3[i] = Math.pow(g2[i], 2.2);
      const wg = v.gain(0);
      v.curve(wg.gain, t, dur, g3, 0.32);
      const out = v.chain(wn, bp, wg, v.pan(k ? 0.4 : -0.4));
      out.connect(env);
      out.connect(v.wet('hall', 0.3));
    }
    // buffeting
    const lo = v.noise('brown', t, t + dur);
    const lg = v.gain(0);
    v.curve(lg.gain, t, dur, gust, 0.6, 0.1);
    v.chain(lo, v.filter('lowpass', 160), lg, env);
    // frost ticks
    const sr = v.ac.sampleRate;
    const ice = buffer(v.ac, 5, 2, (d) => {
      for (let k = 0; k < 30; k++) {
        const at = rint(0, d.length - 400), f = rand(4500, 9000), tau = rand(0.0008, 0.002) * sr, a = rand(0.1, 0.5);
        for (let q = 0; q < tau * 6; q++) d[at + q] += a * Math.sin(TAU * f * q / sr) * Math.exp(-q / tau);
      }
    });
    v.chain(v.play(ice, t + fi * 0.5, { loop: true, t1: t + dur }), v.gain(0.12), env);
    return t + dur + 0.05;
  }

  /* ---- Christmas ---------------------------------------------------------- */

  /** Sleigh bells: harness bells shaken in a trot, approaching and passing.
   *  opts.panFrom / panTo sweep the sleigh across. */
  function sleighBells(v, t, o) {
    const dur = clamp(o.dur || 6, 0.5, 20);
    const sr = v.ac.sampleRate;
    const p0 = clamp(o.panFrom != null ? +o.panFrom : -0.8, -1, 1), p1 = clamp(o.panTo != null ? +o.panTo : 0.8, -1, 1);
    v.panner.pan.setValueAtTime(p0, t);
    v.panner.pan.linearRampToValueAtTime(p1, t + dur);
    // a bank of jingles: small brass shells, inharmonic, quick decay
    const bank = [];
    for (let j = 0; j < 12; j++) {
      const f0 = rand(2300, 4600), len = Math.round(0.35 * sr);
      const ratios = [1, rand(1.45, 1.52), rand(2.05, 2.15), rand(2.65, 2.8), rand(3.3, 3.5)];
      const amps = [1, 0.65, 0.45, 0.3, 0.2];
      const tau = rand(0.05, 0.13);
      const s = new Float32Array(len);
      for (let k = 0; k < ratios.length; k++) {
        const w = TAU * f0 * ratios[k] / sr;
        if (f0 * ratios[k] > sr * 0.45) continue;
        const tk = tau / (1 + k * 0.5) * sr, ph = rand(0, TAU);
        for (let q = 0; q < len; q++) s[q] += amps[k] * Math.sin(ph + w * q) * Math.exp(-q / tk);
      }
      for (let q = 0; q < 40; q++) s[q] += (Math.random() * 2 - 1) * (1 - q / 40) * 0.6;   // the pellet's strike
      bank.push(s);
    }
    const b = buffer(v.ac, dur + 0.4, 2, () => {});
    const L = b.getChannelData(0), Rr = b.getChannelData(1);
    const beat = rand(0.19, 0.23);
    let k = 0;
    for (let st = rand(0, 0.05); st < dur; st += beat * rand(0.94, 1.06), k++) {
      const accent = k % 2 ? 0.6 : 1;
      const hits = rint(6, 13);
      for (let h = 0; h < hits; h++) {
        const at = Math.round((st + Math.abs(rand(-1, 1) * rand(0, 1)) * 0.06) * sr);
        const s = pick(bank), a = rand(0.08, 0.2) * accent;
        const p = rand(0.25, 0.75), gl = Math.cos(p * Math.PI / 2), gr = Math.sin(p * Math.PI / 2);
        const n = Math.min(s.length, L.length - at);
        for (let q = 0; q < n; q++) { L[at + q] += s[q] * a * gl; Rr[at + q] += s[q] * a * gr; }
      }
    }
    // approach and recede: louder and brighter as it passes
    const lp = v.filter('lowpass', 5000, 0.6);
    v.env(lp.frequency, t, [[0, 3500], [dur * 0.5, 14000], [dur, 3500]]);
    const g = v.gain(0);
    v.env(g.gain, t, [[0, 0], [Math.min(0.4, dur * 0.1), 0.25, 'lin'], [dur * 0.5, 0.6, 'lin'], [dur, 0, 'lin']]);
    v.out(v.chain(v.play(b, t), v.filter('highpass', 1400), lp, g), { hall: 0.25 });
    return t + dur + 0.4;
  }

  /** A present opening: the lid pops off, paper rustles, a little sparkle. */
  function giftPop(v, t, o) {
    const sr = v.ac.sampleRate;
    const f0 = rand(700, 950);
    const b = buffer(v.ac, 0.08, 2, (d) => {
      let ph = 0;
      for (let i = 0; i < d.length; i++) {
        const x = i / sr;
        ph += TAU * f0 * Math.exp(-x / 0.025) / sr + TAU * 260 / sr * (1 - Math.exp(-x / 0.025));
        d[i] = Math.sin(ph) * Math.exp(-x / 0.018) * Math.min(1, i / 8) + (Math.random() * 2 - 1) * Math.exp(-x / 0.002) * 0.5;
      }
    });
    v.out(v.chain(v.play(b, t), v.gain(0.55)), { room: 0.25 });
    const rn = v.noise('pink', t, t + 0.35);
    const rg = v.gain(0);
    v.env(rg.gain, t, [[0, 0], [0.01, 0.12, 'lin'], [0.3, EPS]]);
    v.out(v.chain(rn, v.filter('bandpass', 3200, 0.7), rg), { room: 0.2 });
    // sparkle: high bells, rising
    const notes = [1568, 1760, 2093, 2349, 2637, 3136, 3520];
    let i0 = rint(0, 2);
    const count = rint(3, 5);
    for (let k = 0; k < count; k++) {
      const at = t + 0.05 + k * rand(0.04, 0.06);
      const f = notes[Math.min(notes.length - 1, i0 + k)];
      for (const [ratio, a] of [[1, 0.06], [2.0, 0.02], [3.01, 0.008]]) {
        const s = v.osc('sine', f * ratio, at, at + 0.6);
        const g = v.gain(0);
        v.env(g.gain, at, [[0, 0], [0.002, a, 'lin'], [0.5 / ratio, EPS]]);
        v.out(v.chain(s, g, v.pan(rand(-0.4, 0.4))), { hall: 0.5 });
      }
    }
    return t + 1;
  }

  /* ---- bugs --------------------------------------------------------------- */

  /** Many small legs on a hard surface: bursts of faint, dry ticks. */
  function skitter(v, t, o) {
    const dur = clamp(o.dur || 6, 0.5, 180);
    const fi = clamp((o.fadeIn || 1000) / 1000, 0.05, dur / 2);
    const fo = clamp((o.fadeOut || 1000) / 1000, 0.05, dur / 2);
    const dens = clamp(o.density || 1, 0.2, 3);
    const env = v.gain(0);
    v.env(env.gain, t, [[0, 0], [fi, 1, 'lin'], [dur - fo, 1, 'lin'], [dur, 0, 'lin']]);
    v.out(env, { room: 0.1 });
    const sr = v.ac.sampleRate;
    const b = buffer(v.ac, 6, 2, () => {});
    const L = b.getChannelData(0), Rr = b.getChannelData(1);
    const n = L.length;
    let at = Math.round(rand(0, 0.3) * sr);
    while (at < n - sr * 0.5) {
      const steps = rint(5, 18), gap = rand(0.012, 0.03) * sr, ba = rand(0.25, 1);
      const p = Math.random(), gl = Math.cos(p * Math.PI / 2), gr = Math.sin(p * Math.PI / 2);
      for (let s = 0; s < steps; s++) {
        const st = Math.round(at + s * gap * rand(0.7, 1.3));
        for (let leg = 0; leg < 3; leg++) {
          const lt = st + rint(0, Math.round(0.004 * sr)), l = rint(10, 45), a = ba * rand(0.2, 1);
          for (let q = 0; q < l && lt + q < n; q++) {
            const x = (Math.random() * 2 - 1) * a * Math.exp(-q / (l / 4));
            L[lt + q] += x * gl; Rr[lt + q] += x * gr;
          }
        }
      }
      at += Math.round(steps * gap + rand(0.05, 0.6) / dens * sr);
    }
    v.chain(v.play(b, t, { loop: true, t1: t + dur }), v.filter('highpass', 1800), v.filter('peaking', 5000, 1, 5), v.gain(0.3), env);
    return t + dur + 0.05;
  }

  /** A bug squashed: a dry crunch of shell, then a small wet squelch. */
  function squish(v, t, o) {
    const sr = v.ac.sampleRate;
    const b = buffer(v.ac, 0.05, 2, (d) => {
      for (let k = 0; k < rint(4, 8); k++) {
        const at = rint(0, Math.round(0.02 * sr)), l = rint(20, 90), a = rand(0.3, 1);
        for (let q = 0; q < l && at + q < d.length; q++) d[at + q] += (Math.random() * 2 - 1) * a * Math.exp(-q / (l / 4));
      }
    });
    v.out(v.chain(v.play(b, t), v.filter('highpass', 900), v.gain(0.4)), { room: 0.15 });
    const sq = v.noise('pink', t + 0.008, t + 0.2);
    const bp = v.filter('bandpass', 1200, 2.5);
    v.env(bp.frequency, t + 0.008, [[0, 1300], [0.12, 260]]);
    const g = v.gain(0);
    v.env(g.gain, t + 0.008, [[0, 0], [0.01, 0.5, 'lin'], [0.14, EPS]]);
    v.out(v.chain(sq, bp, g), { room: 0.15 });
    const th = v.osc('sine', 150, t, t + 0.06);
    th.frequency.exponentialRampToValueAtTime(70, t + 0.04);
    const tg = v.gain(0);
    v.env(tg.gain, t, [[0, 0], [0.002, 0.3, 'lin'], [0.05, EPS]]);
    v.out(v.chain(th, tg));
    return t + 0.3;
  }

  /* ---- prison gate ---------------------------------------------------------- */

  /** Steel on stone: an impact, a heavy thud, a cage of bars ringing at the
   *  inharmonic modes of a free bar, and loose bolts rattling.
   *  opts.energy 0..1.2 (1 = the full slam, less = a bounce). */
  function gateSlam(v, t, o) {
    const e = clamp(o.energy != null ? +o.energy : 1, 0.05, 1.2);
    const sr = v.ac.sampleRate;
    // impact
    const im = v.noise('white', t, t + 0.05);
    const ig = v.gain(0);
    v.env(ig.gain, t, [[0, 0], [0.001, 0.7 * e, 'lin'], [0.03, EPS]]);
    v.out(v.chain(im, v.filter('highpass', 600), ig), { hall: 0.4 });
    // thud
    const th = v.osc('sine', rand(80, 95), t, t + 0.6);
    th.frequency.exponentialRampToValueAtTime(45, t + 0.2);
    const tg = v.gain(0);
    v.env(tg.gain, t, [[0, 0], [0.003, 0.9 * e, 'lin'], [0.4 * (0.5 + e * 0.5), EPS]]);
    v.out(v.chain(th, tg), { hall: 0.25 });
    const tn = v.noise('brown', t, t + 0.5);
    const tng = v.gain(0);
    v.env(tng.gain, t, [[0, 0], [0.002, 1.3 * e, 'lin'], [0.35, EPS]]);
    v.out(v.chain(tn, v.filter('lowpass', 350), tng), { hall: 0.3 });
    // bars ringing + rattle, rendered
    const len = 1.2 + 1.8 * e;
    const ring = buffer(v.ac, len, 2, (d, ch) => {
      const n = d.length;
      const bars = 6;
      for (let bi = 0; bi < bars; bi++) {
        const f0 = rand(150, 240) * (1 + bi * 0.03);
        const side = (bi / (bars - 1)) * 2 - 1, g = ch ? (1 + side) / 2 : (1 - side) / 2;
        const modes = [[1, 1], [2.756, 0.55], [5.404, 0.3], [8.933, 0.15]];
        for (let m = 0; m < modes.length; m++) {
          const [ratio, a] = modes[m];
          const f = f0 * ratio * rand(0.995, 1.005);
          if (f > sr * 0.45) continue;
          const tau = rand(0.5, 1.2) * e / (1 + m * 0.8) * sr;
          const w = TAU * f / sr, ph = rand(0, TAU), l = Math.min(n, Math.round(tau * 6));
          const amp = a * rand(0.5, 1) * (0.3 + 0.7 * g) * 0.12;
          for (let q = 0; q < l; q++) d[q] += amp * Math.sin(ph + w * q) * Math.exp(-q / tau);
        }
      }
      // clang: a bright, quick strike tone
      const cf = rand(1300, 2300), ct = 0.12 * sr;
      for (let q = 0; q < ct * 6 && q < n; q++) d[q] += 0.18 * e * Math.sin(TAU * cf * q / sr) * Math.exp(-q / ct);
      // rattle: loose bolts and hinges, decaying ticks
      const rt = Math.round(0.6 * e * 60);
      for (let k = 0; k < rt; k++) {
        const u = Math.pow(Math.random(), 1.5);
        const at = Math.round((0.02 + u * 0.6 * e) * sr), f = rand(1800, 4200), tau = rand(0.002, 0.005) * sr;
        const a = rand(0.05, 0.2) * (1 - u) * e;
        for (let q = 0; q < tau * 6 && at + q < n; q++) d[at + q] += a * Math.sin(TAU * f * q / sr) * Math.exp(-q / tau);
      }
    });
    v.out(v.chain(v.play(ring, t + 0.001), v.filter('lowpass', 7000), v.gain(1)), { hall: 0.4 });
    return t + len + 0.1;
  }

  /** The winch hauling the gate back up: a ratchet speeding up and a chain
   *  dragging through its guide. */
  function gateLift(v, t, o) {
    const dur = clamp(o.dur || 0.9, 0.2, 5);
    const sr = v.ac.sampleRate;
    const b = buffer(v.ac, dur + 0.1, 2, (d, ch) => {
      const n = d.length;
      let at = 0.0, gap = 0.12;
      while (at < dur) {
        const i0 = Math.round(at * sr) + (ch ? rint(0, 20) : 0);
        const f = rand(1500, 2600), tau = rand(0.004, 0.008) * sr, a = rand(0.25, 0.45);
        for (let q = 0; q < tau * 6 && i0 + q < n; q++) {
          d[i0 + q] += a * Math.sin(TAU * f * q / sr) * Math.exp(-q / tau)
            + 0.3 * a * Math.sin(TAU * 210 * q / sr) * Math.exp(-q / (tau * 1.5));
        }
        at += gap; gap = Math.max(0.035, gap * 0.9);
      }
    });
    v.out(v.chain(v.play(b, t), v.gain(0.55)), { hall: 0.3 });
    const ch = v.noise('white', t, t + dur);
    const am = v.gain(0.5);
    v.chain(v.osc('square', rand(18, 26), t, t + dur), v.gain(0.4)).connect(am.gain);
    const cg = v.gain(0);
    v.env(cg.gain, t, [[0, 0], [0.1, 0.09, 'lin'], [dur * 0.8, 0.07, 'lin'], [dur, 0, 'lin']]);
    v.out(v.chain(ch, v.filter('bandpass', 3200, 1.5), am, cg), { hall: 0.3 });
    return t + dur + 0.15;
  }

  /* ---- webs ----------------------------------------------------------------- */

  /** A web line firing: a quick, wet, falling "thwip". */
  function webShot(v, t, o) {
    const n = v.noise('white', t, t + 0.18);
    const bp = v.filter('bandpass', 3500, 3);
    v.env(bp.frequency, t, [[0, rand(3200, 4200)], [0.09, rand(650, 900)]]);
    const g = v.gain(0);
    v.env(g.gain, t, [[0, 0], [0.003, 0.7, 'lin'], [0.03, 0.4], [0.12, EPS]]);
    v.out(v.chain(n, bp, g), { room: 0.15 });
    const z = v.osc('triangle', rand(700, 900), t, t + 0.09);
    z.frequency.exponentialRampToValueAtTime(rand(1300, 1600), t + 0.07);
    const zg = v.gain(0);
    v.env(zg.gain, t, [[0, 0], [0.004, 0.05, 'lin'], [0.08, EPS]]);
    v.out(v.chain(z, zg));
    return t + 0.25;
  }

  /* ---- ghost ---------------------------------------------------------------- */

  /** Room tone with something in it: a low dissonant drone (minor seconds
   *  and a tritone, beating slowly), slow breathing, and a thin glassy whine
   *  that comes and goes. Loops until stopped (or opts.duration, max 3 min). */
  function ghostAmbience(v, t, o) {
    const dur = clamp(o.dur || 60, 2, 180);
    const env = v.gain(0);
    v.env(env.gain, t, [[0, 0], [Math.min(2.5, dur / 3), 1, 'lin'], [dur - Math.min(1.2, dur / 4), 1, 'lin'], [dur, 0, 'lin']]);
    v.out(env, { hall: 0.45 });
    // drone
    const base = rand(46, 55);
    const lp = v.filter('lowpass', 240, 1.5);
    const sw = v.osc('sine', rand(0.05, 0.09), t, t + dur);
    v.chain(sw, v.gain(110)).connect(lp.frequency);
    for (const ratio of [1, 1.0595, 1.4142, 2.1189]) {
      for (const cents of [-4, 4]) {
        const f = base * ratio * Math.pow(2, (cents + rand(-2, 2)) / 1200);
        v.chain(v.osc('triangle', f, t, t + dur), v.gain(0.07), lp);
        v.chain(v.osc('sawtooth', f, t, t + dur), v.gain(0.018), lp);
      }
    }
    v.chain(lp, v.gain(0.9), env);
    // room tone
    const rt = v.noise('pink', t, t + dur);
    const rg = v.gain(0.05);
    v.chain(v.osc('sine', rand(0.03, 0.06), t, t + dur), v.gain(0.02)).connect(rg.gain);
    v.chain(rt, v.filter('lowpass', 650), v.filter('highpass', 70), rg, env);
    // breathing: slow inhale (rising band), hold, exhale (falling band)
    const rate = 50, pts = Math.max(16, Math.round(dur * rate));
    const bf = new Float32Array(pts), bgv = new Float32Array(pts);
    let x = rand(0.5, 2.5);
    bf.fill(600);
    while (x < dur) {
      const inh = rand(1.2, 1.7), hold = rand(0.15, 0.4), exh = rand(1.6, 2.3), rest = rand(0.6, 2.2);
      const amp = rand(0.6, 1);
      for (let i = Math.round(x * rate); i < Math.min(pts, Math.round((x + inh + hold + exh) * rate)); i++) {
        const s = i / rate - x;
        if (s < inh) { const u = s / inh; bf[i] = 700 + 900 * u; bgv[i] = amp * Math.sin(u * Math.PI / 2) * 0.8; }
        else if (s < inh + hold) { bf[i] = 1600; bgv[i] = 0; }
        else { const u = (s - inh - hold) / exh; bf[i] = 1300 - 800 * u; bgv[i] = amp * Math.sin(Math.min(1, u * 4) * Math.PI / 2) * (1 - u); }
      }
      x += inh + hold + exh + rest;
    }
    bgv[pts - 1] = 0;
    const br = v.noise('pink', t, t + dur);
    const bbp = v.filter('bandpass', 900, 2.2);
    v.curve(bbp.frequency, t, dur, bf);
    const bg = v.gain(0);
    v.curve(bg.gain, t, dur, bgv, 0.16);
    const breath = v.chain(br, bbp, v.filter('highpass', 300), bg);
    breath.connect(env);
    breath.connect(v.wet('hall', 0.4));
    // the whine
    const wf = rand(1150, 1500);
    const wo = v.osc('sine', wf, t, t + dur);
    v.chain(v.osc('sine', rand(4.5, 6), t, t + dur), v.gain(wf * 0.006)).connect(wo.frequency);
    const wg = v.gain(0);
    const sw2 = wander(Math.max(16, Math.round(dur * 4)), dur / 10);
    for (let i = 0; i < sw2.length; i++) sw2[i] = Math.pow(Math.max(0, sw2[i] - 0.45) * 1.8, 2);
    sw2[sw2.length - 1] = 0;
    v.curve(wg.gain, t, dur, sw2, 0.012);
    const whine = v.chain(wo, wg);
    whine.connect(env);
    whine.connect(v.wet('hall', 0.8));
    return t + dur + 0.05;
  }

  // vowel formants (F1, F2, F3), whispered
  const VOWELS = [[800, 1200, 2500], [400, 2000, 2600], [300, 2300, 3000], [450, 800, 2830], [325, 700, 2530], [600, 1700, 2600]];

  /** A whisper: breath through moving vowel formants, syllable by syllable,
   *  with hissed consonants between, drifting across the room. */
  function ghostWhisper(v, t, o) {
    const dur = clamp(o.dur || rand(1.4, 2.6), 0.4, 8);
    const p0 = o.pan != null ? clamp(+o.pan, -1, 1) : rand(-0.8, 0.8);
    v.panner.pan.setValueAtTime(p0, t);
    v.panner.pan.linearRampToValueAtTime(clamp(p0 + rand(-0.6, 0.6), -1, 1), t + dur);
    const src = v.noise('pink', t, t + dur + 0.1);
    const src2 = v.noise('white', t, t + dur + 0.1);
    const mix = v.gain(1);
    src.connect(mix); v.chain(src2, v.gain(0.35), mix);
    const vg = v.gain(0);                    // vowel amplitude
    const fs = [0, 1, 2].map((k) => {
      const f = v.filter('bandpass', VOWELS[0][k], [7, 9, 11][k]);
      mix.connect(f);
      v.chain(f, v.gain([1, 0.7, 0.35][k] * 2.4), vg);
      return f;
    });
    const cons = v.noise('white', t, t + dur + 0.1);
    const chp = v.filter('highpass', 5000, 0.8);
    const cg = v.gain(0);
    v.chain(cons, chp, cg);
    vg.gain.setValueAtTime(0, t); cg.gain.setValueAtTime(0, t);
    const cur = VOWELS[0].slice();
    let x = t + 0.02;
    while (x < t + dur - 0.15) {
      if (Math.random() < 0.55) {            // a consonant: s / sh / h
        const kind = Math.random(), cl = rand(0.04, 0.1);
        chp.frequency.setValueAtTime(kind < 0.4 ? rand(5000, 7000) : kind < 0.8 ? rand(2200, 3000) : 1200, x);
        cg.gain.setValueAtTime(0, x);
        cg.gain.linearRampToValueAtTime(rand(0.15, 0.3), x + cl * 0.4);
        cg.gain.linearRampToValueAtTime(0, x + cl);
        x += cl * 0.8;
      }
      const vw = pick(VOWELS), sl = rand(0.1, 0.24), a = rand(0.5, 1);
      fs.forEach((f, k) => {
        f.frequency.setValueAtTime(cur[k], x);
        cur[k] = vw[k] * rand(0.95, 1.05);
        f.frequency.linearRampToValueAtTime(cur[k], x + 0.04);
      });
      vg.gain.setValueAtTime(0, x);
      vg.gain.linearRampToValueAtTime(a, x + sl * 0.3);
      vg.gain.linearRampToValueAtTime(a * 0.6, x + sl * 0.75);
      vg.gain.linearRampToValueAtTime(0, x + sl);
      x += sl + (Math.random() < 0.25 ? rand(0.08, 0.2) : rand(0, 0.04));
    }
    const out = v.gain(0.55);
    vg.connect(out); cg.connect(out);
    v.out(out, { hall: 0.55 });
    return t + dur + 0.15;
  }

  /** The jumpscare hit, ~1.5 s: a dissonant orchestral stab (clustered
   *  detuned saws through a slamming filter), a low impact and a cymbal
   *  crash under it, and a distorted shriek (detuned saws plus breath
   *  through vowel formants, pitch leaping up and wavering). Very fast
   *  attack; the master limiter keeps it off the rails. */
  function ghostScare(v, t, o) {
    const D = 1.5;
    // stab
    const root = rand(62, 70);
    const chord = [1, 2.1189, 2.8284, 3, 4.2378, 4.7568, 6.3496, 8.4757];
    const stabF = v.filter('lowpass', 300, 1.4);
    v.env(stabF.frequency, t, [[0, 400], [0.008, 7500], [0.3, 2600], [D, 900]]);
    const stabD = v.shaper(driveCurve(2.2));
    const stabG = v.gain(0);
    v.env(stabG.gain, t, [[0, 0], [0.003, 0.5, 'lin'], [0.25, 0.32], [1.1, 0.2], [D + 0.1, EPS]]);
    for (const r of chord) {
      for (let k = 0; k < 4; k++) {
        const f = root * r * Math.pow(2, rand(-14, 14) / 1200);
        v.chain(v.osc('sawtooth', f, t, t + D + 0.15), v.gain(0.06 / Math.sqrt(r)), stabF);
      }
    }
    v.out(v.chain(stabF, stabD, stabG), { hall: 0.5 });
    // low impact
    const sub = v.osc('sine', rand(55, 62), t, t + 1.2);
    sub.frequency.exponentialRampToValueAtTime(28, t + 0.5);
    const sg = v.gain(0);
    v.env(sg.gain, t, [[0, 0], [0.002, 1, 'lin'], [0.9, EPS]]);
    v.out(v.chain(sub, sg), { hall: 0.2 });
    const bn = v.noise('brown', t, t + 0.9);
    const bg = v.gain(0);
    v.env(bg.gain, t, [[0, 0], [0.001, 1.6, 'lin'], [0.7, EPS]]);
    v.out(v.chain(bn, v.filter('lowpass', 260), bg), { hall: 0.4 });
    // cymbal crash
    const cy = v.noise('white', t, t + D + 0.3);
    const cg = v.gain(0);
    v.env(cg.gain, t, [[0, 0], [0.002, 0.35, 'lin'], [D + 0.2, EPS]]);
    v.out(v.chain(cy, v.filter('highpass', 3000), v.filter('peaking', 6500, 1.5, 4), cg), { hall: 0.5 });
    // shriek
    const p0 = rand(520, 650), p1 = rand(1150, 1350);
    const vib = v.osc('sine', rand(6.5, 8), t, t + D + 0.1);
    const vibG = v.chain(vib, v.gain(rand(30, 45)));
    const jit = v.osc('sine', rand(11, 15), t, t + D + 0.1);
    const jitG = v.chain(jit, v.gain(18));
    const voice = v.gain(1);
    for (const cents of [-18, -6, 7, 19]) {
      const s = v.osc(cents === 7 ? 'square' : 'sawtooth', p0, t, t + D + 0.1);
      s.detune.value = cents + rand(-3, 3);
      const fp = s.frequency;
      fp.setValueAtTime(p0, t);
      fp.exponentialRampToValueAtTime(p1, t + 0.09);
      fp.linearRampToValueAtTime(p1 * rand(1.03, 1.08), t + 0.95);
      fp.exponentialRampToValueAtTime(p1 * 0.7, t + D);
      vibG.connect(fp); jitG.connect(fp);
      v.chain(s, v.gain(cents === 7 ? 0.12 : 0.22), voice);
    }
    v.chain(v.noise('white', t, t + D + 0.1), v.gain(0.35), voice);
    const formants = v.gain(1);
    [[rand(850, 1000), 5, 1], [rand(1350, 1550), 6, 0.8], [rand(2700, 3000), 8, 0.5]].forEach(([f, q, a]) => {
      const bp = v.filter('bandpass', f, q);
      bp.frequency.linearRampToValueAtTime(f * rand(0.85, 1.15), t + D);
      v.chain(voice, bp, v.gain(a * 3), formants);
    });
    v.chain(voice, v.filter('highpass', 2000), v.gain(0.15), formants);
    const sh = v.gain(0);
    v.env(sh.gain, t, [[0, 0], [0.006, 0.55, 'lin'], [0.15, 0.5, 'lin'], [1.05, 0.45, 'lin'], [D, 0, 'lin']]);
    v.out(v.chain(formants, v.shaper(driveCurve(3)), v.filter('highpass', 280), sh), { hall: 0.55 });
    return t + D + 0.3;
  }

  /** Something running at you, under a second: a breath-like whoosh rising
   *  in pitch and level, a low riser swelling under it, and a heavy footfall
   *  on every stride, each closer (louder, drier, fuller) than the last.
   *  It ends dead on the hit, where 'ghost-scare' takes over.
   *  opts.hit = ms from the start to the hit (default 900);
   *  opts.steps = footfall times in ms from the start, comma-separated
   *  (only plain values cross the message boundary). */
  function ghostRush(v, t, o) {
    const hit = clamp((+o.hit || 900) / 1000, 0.2, 3);
    const steps = String(o.steps || '0')
      .split(',').map(Number).filter((s) => Number.isFinite(s) && s >= 0 && s / 1000 < hit);
    const end = t + hit;
    // whoosh: breath noise through a rising band, swelling into the hit
    const wn = v.noise('pink', t, end + 0.04);
    const bp = v.filter('bandpass', 320, 1.6);
    v.env(bp.frequency, t, [[0, 320], [hit, 2600]]);
    const wg = v.gain(0);
    v.env(wg.gain, t, [[0, 0], [0.04, 0.05, 'lin'], [hit * 0.7, 0.22], [hit, 0.6], [hit + 0.03, 0, 'lin']]);
    v.out(v.chain(wn, bp, wg), { hall: 0.2 });
    // riser: detuned low saws gliding up an octave and a fifth
    const lp = v.filter('lowpass', 180, 1.2);
    v.env(lp.frequency, t, [[0, 180], [hit, 1400]]);
    const rg = v.gain(0);
    v.env(rg.gain, t, [[0, 0], [hit * 0.5, 0.06, 'lin'], [hit, 0.32], [hit + 0.03, 0, 'lin']]);
    const f0 = rand(44, 52);
    for (const cents of [-11, 0, 13]) {
      const s = v.osc('sawtooth', f0, t, end + 0.05);
      s.detune.value = cents;
      s.frequency.setValueAtTime(f0, t);
      s.frequency.exponentialRampToValueAtTime(f0 * 3, end);
      v.chain(s, v.gain(0.3), lp);
    }
    v.out(v.chain(lp, rg), { hall: 0.3 });
    // footfalls: a body-weight thump plus the scuff of the foot
    steps.forEach((ms, i) => {
      const at = t + ms / 1000;
      const near = steps.length > 1 ? i / (steps.length - 1) : 1;   // 0 far .. 1 close
      const a = 0.35 + 0.65 * near;
      const th = v.osc('sine', rand(95, 115), at, at + 0.22);
      th.frequency.exponentialRampToValueAtTime(38, at + 0.12);
      const tg = v.gain(0);
      v.env(tg.gain, at, [[0, 0], [0.003, 0.9 * a, 'lin'], [0.18, EPS]]);
      v.out(v.chain(th, tg), { hall: 0.35 * (1 - near) + 0.05 });
      const sc = v.noise('brown', at, at + 0.12);
      const sg = v.gain(0);
      v.env(sg.gain, at, [[0, 0], [0.002, 1.4 * a, 'lin'], [0.09, EPS]]);
      v.out(v.chain(sc, v.filter('lowpass', 500 + 1500 * near), sg), { hall: 0.4 * (1 - near) + 0.05 });
    });
    return end + 0.1;
  }

  /* ========================================================================
   * Catalogue. level = the sound's default loudness relative to the others,
   * so effects can call ctx.sound(name) with no volume and get a sane mix.
   * ====================================================================== */
  const SOUNDS = {
    'firework-launch': { fn: fireworkLaunch, level: 0.45 },
    'firework-boom':   { fn: fireworkBoom, level: 0.6 },
    'thunder':         { fn: thunder, level: 0.62 },
    'rain':            { fn: rain, level: 0.38 },
    'crack':           { fn: glassCrack, level: 0.8 },
    'glitch':          { fn: glitchBurst, level: 0.55 },
    'glitch-hum':      { fn: glitchHum, level: 0.5 },
    'snap':            { fn: fingerSnap, level: 1 },
    'dust':            { fn: dust, level: 0.45 },
    'popper':          { fn: popper, level: 0.85 },
    'blackhole':       { fn: blackhole, level: 0.32 },
    'underwater':      { fn: underwater, level: 0.28 },
    'wind':            { fn: wind, level: 0.5 },
    'sleigh-bells':    { fn: sleighBells, level: 0.4 },
    'gift-pop':        { fn: giftPop, level: 0.7 },
    'skitter':         { fn: skitter, level: 0.3 },
    'squish':          { fn: squish, level: 0.8 },
    'gate-slam':       { fn: gateSlam, level: 0.8 },
    'gate-clank':      { fn: gateSlam, level: 0.7 },
    'gate-lift':       { fn: gateLift, level: 0.5 },
    'web-shot':        { fn: webShot, level: 1 },
    'ghost-ambience':  { fn: ghostAmbience, level: 0.24 },
    'ghost-whisper':   { fn: ghostWhisper, level: 0.9 },
    'ghost-scare':     { fn: ghostScare, level: 1 },
    'ghost-rush':      { fn: ghostRush, level: 0.85 }
  };

  /* ========================================================================
   * Engine: one per AudioContext. Owns the master bus, the shared noise and
   * reverbs, and every live voice.
   * ====================================================================== */
  function create(ac, { timer = null, maxVoices = 48 } = {}) {
    const input = ac.createGain();
    input.gain.value = 1;
    const glue = ac.createDynamicsCompressor();
    glue.threshold.value = -16; glue.knee.value = 10; glue.ratio.value = 3;
    glue.attack.value = 0.004; glue.release.value = 0.2;
    const limit = ac.createDynamicsCompressor();
    limit.threshold.value = -4; limit.knee.value = 0; limit.ratio.value = 20;
    limit.attack.value = 0.0008; limit.release.value = 0.08;
    const clip = ac.createWaveShaper();
    clip.curve = softClipCurve(); clip.oversample = '4x';
    const out = ac.createGain();
    out.gain.value = 1;
    input.connect(glue); glue.connect(limit); limit.connect(clip); clip.connect(out); out.connect(ac.destination);

    const noises = {};
    const reverbs = {};
    const REVERBS = {
      room: { len: 1.1, rt60: 0.55, pre: 0.004, bright: 0.7, dark: 0.25, er: [[0.007, 0.5], [0.011, 0.4], [0.017, 0.3], [0.023, 0.25]] },
      hall: { len: 3.6, rt60: 2.6, pre: 0.022, bright: 0.45, dark: 0.06, er: [[0.019, 0.25], [0.031, 0.2], [0.047, 0.15]] },
      sky:  { len: 5.2, rt60: 3.6, pre: 0.03, bright: 0.25, dark: 0.03,
        echoes: [[rand(0.16, 0.22), 0.5, 0.03], [rand(0.34, 0.42), 0.35, 0.05], [rand(0.6, 0.75), 0.25, 0.08], [rand(1.0, 1.3), 0.15, 0.12]] }
    };
    const voices = new Set();

    const eng = {
      ac, input, out,
      levelOf: (name) => (SOUNDS[name] ? SOUNDS[name].level : 1),
      noise(kind) {
        if (!noises[kind]) noises[kind] = buffer(ac, 4, 2, NOISE[kind]);
        return noises[kind];
      },
      reverb(bus) {
        if (!reverbs[bus]) {
          const conv = ac.createConvolver();
          conv.normalize = true;
          conv.buffer = impulse(ac, REVERBS[bus] || REVERBS.room);
          const ret = ac.createGain();
          ret.gain.value = bus === 'room' ? 0.7 : 0.9;
          conv.connect(ret); ret.connect(input);
          reverbs[bus] = { conv, ret };
        }
        return reverbs[bus].conv;
      },
      /** Play a sound. Returns its Voice, or null if the name is unknown. */
      play(name, opts = {}) {
        const def = SOUNDS[name];
        if (!def) return null;
        const o = { ...opts };
        const late = Math.max(0, +o.late || 0);
        const delayMs = Math.max(0, (+o.delay || 0) - late);
        if (o.duration != null) {
          // a sound that was due to start in the past keeps its end time
          const lost = Math.max(0, late - (+o.delay || 0));
          o.dur = Math.max(0.05, (+o.duration - lost) / 1000);
        }
        // the voice limit: shed the oldest rather than pile up
        if (voices.size >= maxVoices) {
          const oldest = voices.values().next().value;
          oldest.stop(0.05);
        }
        restoreWet();
        const v = new Voice(eng, name, o);
        const t = ac.currentTime + 0.012 + delayMs / 1000;
        let end;
        try { end = def.fn(v, t, o); } catch (err) { v.stop(0.01); throw err; }
        v.end = end;
        voices.add(v);
        if (timer) {
          v.timer = timer(() => { if (!v.done) v.finish(ac.currentTime); }, Math.max(0, (end - ac.currentTime) * 1000 + 300));
        }
        return v;
      },
      release(v, at) {
        voices.delete(v);
        if (!timer) return;
        timer(() => {
          for (const n of v.nodes) { try { n.disconnect(); } catch (err) { /* already */ } }
          v.nodes.length = 0; v.srcs.length = 0;
        }, Math.max(0, (at - ac.currentTime) * 1000 + 50));
      },
      /** Fade every voice; when that leaves nothing playing, also choke the
       *  reverb tails so no sound outlives the effect. */
      stopAll(fade = 0.08, filter = null) {
        for (const v of [...voices]) if (!filter || filter(v)) v.stop(fade);
        if (!voices.size) {
          const now = ac.currentTime;
          for (const k in reverbs) {
            const p = reverbs[k].ret.gain;
            p.cancelScheduledValues(now); p.setValueAtTime(p.value, now);
            p.linearRampToValueAtTime(0, now + Math.max(0.05, fade * 2));
          }
          wetChoked = true;
        }
      },
      get active() { return voices.size; },
      names: Object.keys(SOUNDS)
    };
    let wetChoked = false;
    function restoreWet() {
      if (!wetChoked) return;
      wetChoked = false;
      const now = ac.currentTime;
      for (const k in reverbs) {
        const p = reverbs[k].ret.gain;
        p.cancelScheduledValues(now); p.setValueAtTime(p.value, now);
        p.linearRampToValueAtTime(k === 'room' ? 0.7 : 0.9, now + 0.03);
      }
    }
    return eng;
  }

  return { create, names: Object.keys(SOUNDS) };
})();
