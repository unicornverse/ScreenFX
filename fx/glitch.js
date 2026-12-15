/* Screenick effect module — registers into the runtime in content.js. */
(() => {
  const sfx = window.__screenick;
  if (!sfx || !sfx.kit) return;
  // eslint-disable-next-line no-unused-vars
  const { R, SPRING, SPRING_MS, rand, rint, pick, clamp, svgFrom, el, div, later, listen, loop, canvasLayer, envelope, easeOut3, easeIn2, shake, breathe, pageLuminance, gl, lockScroll, blocks } = sfx.kit;

  /* ========================================================================
   * 4. GLITCH: the user's own screen failing — GPU, link and panel — applied
   *    to the real page snapshot.
   *
   *    WHAT REAL FAILURES LOOK LIKE (and what this draws)
   *    GPU / driver crash
   *    - Macroblock-aligned garbage: 16px tiles showing the wrong texture
   *      (the same fragment repeated along a run), DC-only 8x8 blocks (the AC
   *      coefficients are gone, each block one flat colour), stale tiles from
   *      the previous frame, and uninitialised VRAM (two-colour bit stripes).
   *    - Whole-frame stalls: the broken frame freezes, then jumps.
   *    - Wrong pixel format: red and blue swapped, or the colour depth crushed
   *      to a few levels with an ordered dither.
   *    - Wrong mode / pitch: the picture repeated twice side by side.
   *    HDMI / DisplayPort link
   *    - Horizontal tearing on slice-aligned bands, shifted by exact pixel
   *      multiples (no wobble), with the channels slipping on torn lines only.
   *    - Sync loss: the frame rolls vertically with a black blanking bar.
   *    - Dropout: black frames; on long settings the monitor briefly puts up
   *      its "No Signal" box, then re-locks with garbage.
   *    - Scan-out offset: the whole picture displaced by a macroblock multiple.
   *    Codec
   *    - Slice loss to the classic dark green (zeroed YCbCr) or concealment,
   *      and datamosh drag of stale pixels on some later bursts.
   *    LCD panel
   *    - Stuck horizontal bands: a band shifted by an exact offset (or one
   *      line held down the band) that STAYS through the calm gaps.
   *    - Single-pixel coloured columns that appear and persist, even over
   *      the black frames, because they are in the glass, not the signal.
   *
   *    CADENCE. The first frame is already broken: the crash is drawn
   *    synchronously before glitch() returns, re-rolls a couple of times,
   *    freezes, then cuts hard to a calm page that is "almost normal" (a dead
   *    column, a stuck band). Bursts then arrive at irregular gaps, each one
   *    worse than the last, with hard cuts in and out (no easing), freezes,
   *    and sparse large events. The finale is the most violent burst, then a
   *    hard cut to the clean page, like the display just recovered.
   *
   *    PHOTOSENSITIVITY. Large-area events (black, inversion, roll, repeat,
   *    scan-out shift, colour swap) are at least 400ms apart, so never more
   *    than 3 a second; inversion fires at most twice, 1.5s+ apart. Tile and
   *    band corruption is local and mostly keeps the page's own colours.
   *    ctx.reduced: a static broken frame whose blocks and bands change only
   *    every 1.2-1.8s, with no black, inversion, roll or colour swap.
   * ====================================================================== */

  const FRAG = `
uniform sampler2D uPrev;
uniform float uHasPrev, uSeed, uMoshSeed, uBlk, uTear, uRgb, uGarb, uMosh, uCrush;
uniform float uBlack, uInvert, uSwap, uDup, uRoll;
uniform vec2 uShift;     // scan-out offset, px
uniform vec4 uSlice;     // x first mb row, y first mb column, z rows, w mode (1 green, 2 conceal)
uniform vec4 uBands[4];  // x top, y height, z dx, w mode (1 shifted, 2 line held, 3 shifted + stale)
uniform vec4 uLines[8];  // x column (px centre, 0 = unused), yzw colour

vec3 pg(vec2 p) { return pageAt(clamp(p, vec2(0.5), uRes - 0.5)).rgb; }
vec3 pv(vec2 p) { p = clamp(p, vec2(0.5), uRes - 0.5); return texture2D(uPrev, vec2(p.x / uRes.x, 1.0 - p.y / uRes.y)).rgb; }
float wx(float x) { return mod(x, uRes.x); }
vec3 rgbAt(vec2 q, float s) {
  if (s == 0.0) return pg(q);
  return vec3(pg(vec2(wx(q.x + s), q.y)).r, pg(q).g, pg(vec2(wx(q.x - s), q.y)).b);
}

void main() {
  vec2 s0 = floor(cssPos()) + 0.5;      // the physical pixel (panel space)
  vec2 p = s0;
  vec3 col = vec3(0.0);
  bool blank = uBlack > 0.5;
  if (!blank && uRoll != 0.0) {         // vertical sync lost: picture rolls past a blanking bar
    float y = mod(p.y + uRoll, uRes.y + 48.0);
    if (y >= uRes.y) blank = true; else p.y = y;
  }
  if (!blank) {
    if (uDup > 1.0) p.x = floor(mod(p.x * uDup, uRes.x)) + 0.5;   // wrong mode: picture repeated
    p = mod(p + uShift, uRes);

    // stuck bands (persist across bursts)
    bool stale = false;
    for (int i = 0; i < 4; i++) {
      vec4 b = uBands[i];
      if (b.y > 0.0 && p.y >= b.x && p.y < b.x + b.y) {
        if (b.w > 1.5 && b.w < 2.5) p.y = b.x + 0.5;
        else p.x = wx(p.x - b.z);
        if (b.w > 2.5) stale = true;
      }
    }

    // link tearing: slice-aligned bands displaced by exact multiples of 4px
    float bh = 8.0 * (1.0 + floor(hash12(vec2(uSeed, 1.7)) * 5.0));
    float band = floor(p.y / bh);
    float torn = step(1.0 - 0.6 * uTear, hash12(vec2(band, uSeed * 1.31)));
    float k = floor((hash12(vec2(band, uSeed + 9.2)) - 0.5) * 2.0 * (1.0 + 36.0 * uTear * uTear) + 0.5);
    vec2 q = vec2(wx(p.x + torn * k * 4.0), p.y);
    float rs = torn * uRgb * floor(1.0 + 3.0 * hash12(vec2(band, uSeed + 4.4)));

    vec2 mb = floor(p / 16.0);
    float runL = 1.0 + floor(hash12(vec2(mb.y, uSeed + 3.3)) * 8.0);   // errors run along the row
    vec2 run = vec2(floor(mb.x / runL), mb.y);
    float hm = hash12(run + fract(uSeed * 0.1234) * 97.0);
    float cl = vnoise(mb * vec2(0.09, 0.16) + uSeed * 3.7);
    float hot = 0.04 + 4.5 * cl * cl * cl * cl;                                // clustered, not uniform
    bool sliceHit = uSlice.w > 0.0 && mb.y >= uSlice.x && mb.y < uSlice.x + uSlice.z && (mb.y > uSlice.x || mb.x >= uSlice.y);

    if (stale && uHasPrev > 0.5) {
      col = pv(p);
    } else if (sliceHit && uSlice.w < 1.5) {
      col = vec3(0.0, 0.53, 0.0);                                         // zeroed YCbCr
    } else if (sliceHit) {
      col = uHasPrev > 0.5 ? pv(s0) : pg(q);
    } else if (uMosh > 0.0 && vnoise(mb * 0.17 + uMoshSeed * 5.1) * 0.72 + hash12(mb + uMoshSeed) * 0.28 > 1.0 - uMosh) {
      vec2 mv = vec2(vnoise(mb * 0.13 + uMoshSeed * 2.3), vnoise(mb * 0.13 + uMoshSeed * 2.3 + 7.7)) - 0.5;
      mv = floor(mv * 28.0 + 0.5);
      col = uHasPrev > 0.5 ? pv(s0 - mv) : pg(q - mv);
    } else if (hm < uBlk * hot) {
      float kind = hash12(run * 1.37 + uSeed + 5.0);
      if (kind < 0.28) {
        // DC only: each 8x8 block one flat colour, with a DC prediction error
        vec2 c8 = floor(q / 8.0);
        col = floor(pg(c8 * 8.0 + 4.0) * 24.0 + 0.5) / 24.0 + (hash12(c8 + uSeed) - 0.5) * 0.14;
      } else if (kind < 0.52) {
        // wrong texture: one 16px fragment repeated along the run
        vec2 src = floor(hash22(run + floor(uSeed)) * (uRes - 32.0) / 16.0) * 16.0;
        col = pg(src + mod(p, 16.0));
      } else if (kind < 0.7) {
        // wrong reference: the run copied from elsewhere, 8px aligned
        vec2 off = floor((hash22(run + floor(uSeed) + 7.0) - 0.5) * vec2(40.0, 16.0) + 0.5) * 8.0;
        col = rgbAt(vec2(wx(q.x + off.x), q.y + off.y), rs);
      } else if (kind < 0.7 + 0.08 * uGarb) {
        // uninitialised VRAM: two-colour bit stripes
        vec3 cA = step(0.5, vec3(hash12(run + uSeed), hash12(run + uSeed + 1.3), hash12(run + uSeed + 2.7)));
        vec3 cB = step(0.5, vec3(hash12(run - uSeed), hash12(run - uSeed + 1.9), hash12(run - uSeed + 3.1)));
        float bits = step(0.5, hash12(vec2(floor(p.x / 4.0), p.y) + floor(uSeed)));
        col = mix(cA, cB, bits) * (0.35 + 0.6 * hash12(run + 11.0));
      } else if (uHasPrev > 0.5 && kind < 0.92) {
        col = pv(s0);                                                     // skipped: stale tile
      } else {
        col = pg(vec2(floor(p.x / 16.0) * 16.0 + 0.5, q.y));               // streak: edge column held
      }
    } else {
      col = rgbAt(q, rs);
    }

    if (uCrush > 0.0) {                                                   // colour depth crushed
      vec2 d2 = mod(floor(s0), 2.0);
      float dith = (d2.x * 2.0 + d2.y - 1.5) / 4.0 / uCrush;
      col = floor((col + dith) * uCrush + 0.5) / uCrush;
    }
    col = mix(col, col.bgr, uSwap);
    col = mix(col, 1.0 - col, uInvert);
  }
  // dead panel columns: in the glass, so they show over everything
  for (int i = 0; i < 8; i++) {
    vec4 L = uLines[i];
    if (L.x > 0.0 && abs(s0.x - L.x) < 0.5) col = L.yzw;
  }
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

  const LINE_COLORS = [[1, 0, 1], [0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 0, 0], [0, 0, 1], [1, 1, 0], [0, 0, 0]];

  function glitch(stage, css, ctx) {
    let fx = null;
    if (ctx.snapshot) {
      try { fx = gl(stage, FRAG, { snapshot: ctx.snapshot }); } catch (err) { fx = null; }
      if (!fx) stage.textContent = '';
    }
    if (!fx) return glitchCss(stage, css, ctx);
    lockScroll();

    const D = ctx.duration;
    const cv = fx.canvas;
    const g = fx.gl;
    const W = fx.W, H = fx.H;
    const TAIL = clamp(D * 0.06, 250, 900);          // the recovered page, untouched
    const END = D - TAIL;

    // ---- previous-frame buffer (stale tiles, mosh, frozen bands) -----------
    const prevTex = g.createTexture();
    g.activeTexture(g.TEXTURE2);
    g.bindTexture(g.TEXTURE_2D, prevTex);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, cv.width, cv.height, 0, g.RGBA, g.UNSIGNED_BYTE, null);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.NEAREST);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.NEAREST);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    fx.set('uPrev', 2, '1i');
    let hasPrev = false;

    // ---- persistent panel / band defects -------------------------------------
    const lines = [];                                // {at, x, c}
    const addLine = (at) => {
      if (lines.length >= 8) return;
      const x = Math.floor(rand(0.03, 0.97) * W) + 0.5;
      const c = pick(LINE_COLORS);
      lines.push({ at, x, c });
      if (lines.length < 8 && Math.random() < 0.3) lines.push({ at, x: x + 1, c });
    };
    const stuck = [];                                // {a, b, y, h, dx, mode}
    const addStuck = (a, len) => {
      const h = 8 * rint(1, 6);
      stuck.push({ a, b: a + len, y: 8 * rint(1, Math.floor((H - h) / 8) - 1), h,
        dx: (Math.random() < 0.5 ? -1 : 1) * 8 * rint(1, 14), mode: pick([1, 1, 1, 2, 3]) });
    };

    const lineArr = new Float32Array(32);
    const bandArr = new Float32Array(16);
    const setDefects = (tt, extraBands) => {
      lineArr.fill(0);
      let n = 0;
      for (const l of lines) if (l.at <= tt && n < 8) { lineArr.set([l.x, l.c[0], l.c[1], l.c[2]], n * 4); n++; }
      bandArr.fill(0);
      let m = 0;
      for (const s of stuck.concat(extraBands || [])) {
        if (tt < s.a || tt >= s.b || m >= 4) continue;
        bandArr.set([s.y, s.h, s.dx, s.mode], m * 4); m++;
      }
      fx.set('uLines', lineArr, '4fv');
      fx.set('uBands', bandArr, '4fv');
      return n + ':' + m + ':' + stuck.filter((s) => tt >= s.a && tt < s.b).map((s) => s.y).join(',');
    };

    const zero = () => {
      fx.set('uBlk', 0); fx.set('uTear', 0); fx.set('uRgb', 0); fx.set('uGarb', 0);
      fx.set('uMosh', 0); fx.set('uCrush', 0); fx.set('uBlack', 0); fx.set('uInvert', 0);
      fx.set('uSwap', 0); fx.set('uDup', 0); fx.set('uRoll', 0); fx.set('uShift', [0, 0]);
      fx.set('uSlice', [0, 0, 0, 0]); fx.set('uSeed', 1); fx.set('uMoshSeed', 1);
    };
    const draw = (tt) => {
      fx.set('uHasPrev', hasPrev ? 1 : 0);
      fx.draw(tt / 1000);
      g.activeTexture(g.TEXTURE2);
      g.bindTexture(g.TEXTURE_2D, prevTex);
      g.copyTexSubImage2D(g.TEXTURE_2D, 0, 0, 0, 0, 0, cv.width, cv.height);
      hasPrev = true;
    };
    const burstUniforms = (A, seed, o) => {
      fx.set('uSeed', seed);
      fx.set('uBlk', 0.5 * A);
      fx.set('uTear', A);
      fx.set('uRgb', A > 0.35 ? 1 : 0);
      fx.set('uGarb', o.garb ? 1 : 0);
      fx.set('uCrush', o.crush || 0);
      fx.set('uSwap', o.swap ? 1 : 0);
      fx.set('uMosh', o.mosh ? clamp(0.15 + 0.4 * A, 0, 0.55) : 0);
      fx.set('uMoshSeed', o.ms || 1);
    };
    zero();

    // sound: the hum dies with the display, a hard cut at END
    ctx.sound('glitch-hum', { duration: END, volume: ctx.reduced ? 0.5 : 1 });

    if (ctx.reduced) {
      // A static broken frame. Blocks and bands change at most every 1.2s;
      // no black, inversion, roll, swap or colour crush.
      addLine(0);
      let next = rand(1200, 1800), seed = 0;
      loop((dt, tt) => {
        if (tt >= END) { cv.style.visibility = 'hidden'; return tt < D ? undefined : false; }
        if (tt < next) return;
        next = tt + rand(1200, 1800);
        seed = rand(1, 200);
        stuck.length = 0;
        addStuck(tt, 1e9); addStuck(tt, 1e9);
        zero();
        burstUniforms(0.4, seed, {});
        fx.set('uRgb', 0);
        setDefects(tt);
        draw(tt);
      });
      zero(); burstUniforms(0.4, rand(1, 200), {}); fx.set('uRgb', 0);
      addStuck(0, 1e9); setDefects(0); draw(0);      // broken from the first frame
      return D;
    }

    // ---- timeline -------------------------------------------------------------
    const bursts = [];   // {a, b, amp, garb, mosh, crush, swap, ms}
    const freezes = [];  // {a, b}: nothing is drawn, the broken frame just sits there
    const big = [];      // large-area events, {kind, a, b, ...}
    const mk = (a, b, amp, o) => {
      const B = Object.assign({ a, b, amp, garb: false, mosh: false, crush: 0, swap: false, ms: rand(1, 99) }, o);
      bursts.push(B);
      return B;
    };
    let inverts = 0;
    const tryBig = (e) => {
      if (e.a >= END || big.some((o) => e.a < o.b + 400 && e.b > o.a - 400)) return false;
      if (e.kind === 'invert') {
        if (inverts >= 2 || big.some((o) => o.kind === 'invert' && Math.abs(o.a - e.a) < 1500)) return false;
        inverts++;
      }
      e.b = Math.min(e.b, END);
      big.push(e);
      return true;
    };

    // the crash: broken at t=0, a couple of re-rolls, then it hangs
    const crashRoll = rand(110, 170);
    const crashFreeze = Math.min(rand(260, 420), D * 0.12);
    const crash = mk(0, crashRoll + crashFreeze + 1, rand(0.72, 0.86), { garb: true });
    freezes.push({ a: crashRoll, b: crashRoll + crashFreeze });
    addLine(0);
    addStuck(0, rand(900, 1700));

    const FIN = clamp(D * 0.09, 380, 1300);
    const finA = END - FIN;

    // on long settings the link drops once: black, the monitor's "No Signal" box, re-lock
    let osdAt = null;
    if (D >= 9000) {
      const a = finA * rand(0.55, 0.68);
      const len = rand(1000, 1400);
      tryBig({ kind: 'black', a, b: a + len });
      mk(a - rand(180, 300), a, 0.85, { garb: true });
      mk(a + len, a + len + rand(260, 420), 1, { garb: true, mosh: true });
      osdAt = { a: a + rand(250, 380), b: a + len };
      addLine(a + len);
    }

    let t = crash.b;
    for (;;) {
      const p = clamp(t / finA, 0, 1);
      const gap = rand(200, 1100) * (1.15 - 0.6 * p) * (Math.random() < 0.2 ? 1.7 : 1);
      const a = t + gap;
      const len = rand(70, 360) * (0.7 + 1.1 * p);
      if (a + len > finA - 160) break;
      if (bursts.some((b) => a < b.b + 120 && a + len > b.a - 120)) { t = a + len; continue; }
      const B = mk(a, a + len, clamp(0.32 + 0.62 * p + rand(-0.12, 0.12), 0.25, 1), {
        garb: Math.random() < 0.25 + 0.55 * p,
        mosh: p > 0.25 && Math.random() < 0.15 + 0.3 * p,
        crush: Math.random() < 0.12 + 0.25 * p ? rint(3, 6) : 0
      });
      // the frame hangs mid-burst, then jumps
      if (Math.random() < 0.25 + 0.35 * p) {
        const fa = a + len * rand(0.3, 0.7);
        const f = { a: fa, b: fa + rand(150, 320 + 520 * p) };
        freezes.push(f);
        B.b = Math.max(B.b, f.b + rand(30, 140));
      }
      // one large-area event per burst at most
      if (Math.random() < 0.3 + 0.5 * p) {
        const at = B.a + rand(0, 0.6) * (B.b - B.a);
        const kind = p < 0.3 ? pick(['slice', 'shift', 'roll'])
          : pick(['slice', 'shift', 'roll', 'roll', 'dup', 'black', 'swap', 'invert', 'slice']);
        const e = { kind, a: at, b: at + rand(80, 200), r: Math.random(), r2: Math.random() };
        if (kind === 'roll') { e.b = at + rand(220, 420); e.speed = (Math.random() < 0.5 ? -1 : 1) * rand(1.2, 3.2); }
        if (kind === 'invert') e.b = at + rand(50, 80);
        if (kind === 'black') e.b = at + rand(70, 160);
        if (kind === 'swap') e.b = B.b;
        if (kind === 'dup') e.b = at + rand(140, 300);
        if (kind === 'shift') e.off = Math.random() < 0.6 ? [(Math.random() < 0.5 ? -1 : 1) * rint(1, 10) * 16, 0]
          : [0, (Math.random() < 0.5 ? -1 : 1) * rint(1, 6) * 16];
        if (tryBig(e)) B.b = Math.max(B.b, e.b);
      }
      if (Math.random() < 0.3 + 0.3 * p) addStuck(B.a + rand(0, B.b - B.a), rand(400, 1800) * (0.6 + p));
      if (Math.random() < 0.15 + 0.3 * p) addLine(B.a);
      // the decoder rarely fails once: aftershocks
      let tEnd = B.b;
      if (Math.random() < 0.3) {
        for (let i = rint(1, 2); i > 0; i--) {
          const ma = tEnd + rand(50, 140);
          if (ma + 140 > finA - 160) break;
          tEnd = mk(ma, ma + rand(40, 120), B.amp * rand(0.5, 0.85), { garb: B.garb }).b;
        }
      }
      t = tEnd;
    }

    // the finale: everything at once, then the display recovers
    mk(finA, END, 1, { garb: true, mosh: true, crush: Math.random() < 0.5 ? 4 : 0 });
    addLine(finA);
    addStuck(finA, FIN); addStuck(finA + FIN * 0.4, FIN);
    {
      const e1 = { kind: Math.random() < 0.5 ? 'dup' : 'roll', a: finA + rand(40, 120), b: 0, speed: rand(1.5, 3) };
      e1.b = e1.a + rand(200, 300);
      tryBig(e1);
      tryBig({ kind: 'black', a: END - rand(260, 320) - 100, b: END - rand(160, 220) - 100 });
      if (!tryBig({ kind: 'invert', a: END - 90, b: END - 30 })) tryBig({ kind: 'shift', a: END - 100, b: END, off: [16 * rint(2, 8), 0] });
    }

    bursts.sort((x, y) => x.a - y.a);

    // sound: static on every burst. Requested ~200ms ahead rather than all
    // at once, so a long glitch is not dozens of sounds queued at t=0.
    const t0 = performance.now();
    bursts.forEach((b) => {
      later(() => ctx.sound('glitch', {
        delay: Math.max(0, b.a - (performance.now() - t0)), duration: Math.max(30, b.b - b.a), amp: b.amp
      }), Math.max(0, b.a - 200));
    });

    // the monitor's own OSD for the dropout
    let osd = null;
    if (osdAt) {
      css(`${R} .sfx-osd{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);visibility:hidden;
 min-width:220px;padding:14px 22px;background:#1b1b1b;border:1px solid #4a4a4a;color:#d8d8d8;
 font:500 15px/1.35 Arial,Helvetica,sans-serif;text-align:center;letter-spacing:.02em;}
${R} .sfx-osd b{display:block;font-weight:600;font-size:17px;margin-bottom:4px;color:#f0f0f0}`);
      osd = div('sfx-osd');
      const hd = el('b'); hd.textContent = 'No Signal';
      osd.append(hd, document.createTextNode('HDMI 1'));
      stage.appendChild(osd);
    }

    // ---- per frame ------------------------------------------------------------
    let seed = rand(1, 200), nextSeed = 0, A = 0, curB = null, lastSig = '', done = false;
    let transient = [];
    const frame = (tt) => {
      if (osd) osd.style.visibility = tt >= osdAt.a && tt < osdAt.b ? 'visible' : 'hidden';
      if (freezes.some((f) => tt >= f.a && tt < f.b)) return;     // stall: keep the broken frame

      let cur = null;
      for (const b of bursts) if (tt >= b.a && tt < b.b && (!cur || b.amp > cur.amp)) cur = b;
      const ev = big.filter((e) => tt >= e.a && tt < e.b);

      zero();
      if (cur) {
        // hard re-rolls at decoder rate: a new broken frame, never a fade
        if (cur !== curB || tt >= nextSeed) {
          curB = cur;
          seed = rand(1, 200);
          A = cur.amp * rand(0.6, 1.1);
          nextSeed = tt + rand(60, 150);
          transient = Math.random() < 0.6 ? [{ a: 0, b: 1e9, y: 8 * rint(0, Math.floor(H / 8) - 4),
            h: 8 * rint(2, 10), dx: (Math.random() < 0.5 ? -1 : 1) * 8 * rint(2, 30), mode: Math.random() < 0.2 ? 2 : 1 }] : [];
        }
        burstUniforms(clamp(A, 0, 1), seed, cur);
      } else {
        curB = null;
        transient = [];
      }
      for (const e of ev) {
        if (e.kind === 'black') fx.set('uBlack', 1);
        else if (e.kind === 'invert') fx.set('uInvert', 1);
        else if (e.kind === 'swap') fx.set('uSwap', 1);
        else if (e.kind === 'dup') fx.set('uDup', 2);
        else if (e.kind === 'shift') fx.set('uShift', e.off);
        else if (e.kind === 'roll') fx.set('uRoll', Math.round((tt - e.a) * e.speed));
        else if (e.kind === 'slice') {
          const rows = Math.ceil(H / 16);
          fx.set('uSlice', [Math.floor(e.r * rows * 0.9), Math.floor(e.r2 * W / 16), 1 + Math.floor(e.r * 4), e.r2 < 0.4 ? 1 : 2]);
        }
      }
      const sig = setDefects(tt, transient);
      if (!cur && !ev.length) {
        // calm: the page, plus whatever the panel has kept. Redraw only on change.
        if (sig === lastSig) return;
      }
      lastSig = cur || ev.length ? '' : sig;
      draw(tt);
    };

    loop((dt, tt) => {
      if (tt >= END) {
        if (!done) { done = true; cv.style.visibility = 'hidden'; if (osd) osd.remove(); }   // recovered: hard cut
        return tt < D ? undefined : false;
      }
      frame(tt);
    });
    frame(0);                                        // the first frame is already broken
    return D;
  }

  /* ---- fallback: no snapshot or no WebGL --------------------------------
     backdrop-filter slices still tear through the live page. Strobing is
     capped at 3 cycles no matter how long the user asked for. After that it
     settles into a non-strobing residual wash. No full-screen white flash,
     and the full-screen inversion fires once per cycle (under 1 Hz). */
  function glitchCss(stage, css, ctx) {
    const cyclesFit = clamp(Math.floor(ctx.duration / 1560), 1, 3);
    const CYCLE = cyclesFit * 1560 > ctx.duration ? Math.floor(ctx.duration / cyclesFit) : 1560;

    if (ctx.reduced) {
      const total = ctx.duration;
      css(`${R} .sfx-calm{position:absolute;inset:0;opacity:0;
 -webkit-backdrop-filter:saturate(.25) contrast(1.15) hue-rotate(20deg);
 backdrop-filter:saturate(.25) contrast(1.15) hue-rotate(20deg);}`);
      const calm = div('sfx-calm');
      breathe(calm, total, 400, 450);
      stage.appendChild(calm);
      return total;
    }

    const cycles = cyclesFit;
    const strobe = cycles * CYCLE;
    const residual = Math.max(0, ctx.duration - strobe);
    const total = strobe + residual;

    // sound: hum through the strobe, cut dead when it settles; static where
    // the slice keyframes flash (their % stops, roughly)
    ctx.sound('glitch-hum', { duration: strobe });
    for (let c = 0; c < cycles; c++) {
      for (const at of [0.03, 0.09, 0.22, 0.34, 0.46, 0.58, 0.68, 0.81, 0.88]) {
        if (Math.random() < 0.75) {
          ctx.sound('glitch', { delay: (c + at) * CYCLE, duration: rand(0.04, 0.1) * CYCLE, amp: rand(0.5, 1) });
        }
      }
    }

    css(`
${R} .sfx-gs{position:absolute;left:-8%;width:116%;opacity:0;
 box-shadow:inset 0 3px 0 rgba(255,0,72,.6),inset 0 -3px 0 rgba(0,246,232,.55);}
${R} .sfx-gs-a{-webkit-backdrop-filter:invert(1) hue-rotate(95deg) saturate(1.7);backdrop-filter:invert(1) hue-rotate(95deg) saturate(1.7);}
${R} .sfx-gs-b{-webkit-backdrop-filter:hue-rotate(190deg) contrast(1.7) saturate(2.4);backdrop-filter:hue-rotate(190deg) contrast(1.7) saturate(2.4);}
${R} .sfx-gs-c{-webkit-backdrop-filter:grayscale(1) contrast(2.4) brightness(1.3);backdrop-filter:grayscale(1) contrast(2.4) brightness(1.3);}
${R} .sfx-ginv{position:absolute;inset:0;opacity:0;
 -webkit-backdrop-filter:invert(1) hue-rotate(40deg);backdrop-filter:invert(1) hue-rotate(40deg);
 animation:sfx-ginv ${CYCLE}ms steps(1,end) ${cycles} both;}
${R} .sfx-scan{position:absolute;inset:-10px;opacity:.5;
 background:repeating-linear-gradient(180deg,rgba(0,0,0,.26) 0 1px,rgba(0,0,0,0) 1px 3px);
 animation:sfx-scan 420ms steps(6,end) infinite;
 transition:opacity 320ms cubic-bezier(0.22,1,0.36,1);}
${R} .sfx-band{position:absolute;left:0;width:100%;height:96px;
 background:linear-gradient(180deg,rgba(255,255,255,0),rgba(255,255,255,.16) 45%,rgba(255,255,255,.3) 52%,rgba(255,255,255,0));
 animation:sfx-band 760ms cubic-bezier(.4,0,.6,1) ${cycles * 2} both;}
${R} .sfx-noise{position:absolute;left:-50%;top:-50%;width:200%;height:200%;opacity:.14;
 animation:sfx-noise 160ms steps(1,end) infinite;}
${R} .sfx-resid{position:absolute;inset:0;opacity:0;
 -webkit-backdrop-filter:contrast(1.22) saturate(.3) hue-rotate(-12deg);
 backdrop-filter:contrast(1.22) saturate(.3) hue-rotate(-12deg);}
@keyframes sfx-scan{from{transform:translate3d(0,0,0)}to{transform:translate3d(0,6px,0)}}
@keyframes sfx-band{from{transform:translate3d(0,-110%,0)}to{transform:translate3d(0,${window.innerHeight + 40}px,0)}}
@keyframes sfx-noise{0%{transform:translate3d(0,0,0)}25%{transform:translate3d(-7%,4%,0)}50%{transform:translate3d(5%,-6%,0)}75%{transform:translate3d(-3%,-2%,0)}100%{transform:translate3d(6%,3%,0)}}
@keyframes sfx-ginv{0%{opacity:0}43%{opacity:1}47%{opacity:0}100%{opacity:0}}
@keyframes sfx-jit{0%,100%{transform:translate3d(0,0,0)}9%{transform:translate3d(-5px,2px,0)}17%{transform:translate3d(0,0,0)}31%{transform:translate3d(7px,-3px,0)}38%{transform:translate3d(0,0,0)}56%{transform:translate3d(-9px,0,0)}62%{transform:translate3d(0,0,0)}79%{transform:translate3d(4px,3px,0)}86%{transform:translate3d(0,0,0)}}
@keyframes sfx-gsA{0%{opacity:0;transform:translate3d(0,0,0)}3%{opacity:1;transform:translate3d(-34px,0,0)}13%{opacity:0;transform:translate3d(0,0,0)}22%{opacity:1;transform:translate3d(22px,0,0)}33%{opacity:0;transform:translate3d(0,0,0)}46%{opacity:1;transform:translate3d(-42px,0,0)}57%{opacity:0;transform:translate3d(0,0,0)}68%{opacity:1;transform:translate3d(15px,0,0)}78%{opacity:0;transform:translate3d(0,0,0)}88%{opacity:1;transform:translate3d(-11px,0,0)}96%{opacity:0}100%{opacity:0}}
@keyframes sfx-gsB{0%{opacity:0;transform:translate3d(0,0,0)}9%{opacity:1;transform:translate3d(29px,0,0)}20%{opacity:0;transform:translate3d(0,0,0)}34%{opacity:1;transform:translate3d(-19px,0,0)}45%{opacity:0;transform:translate3d(0,0,0)}58%{opacity:1;transform:translate3d(38px,0,0)}70%{opacity:0;transform:translate3d(0,0,0)}81%{opacity:1;transform:translate3d(-25px,0,0)}92%{opacity:0}100%{opacity:0}}
`);

    // Churning grain, drawn as a live SVG filter — no data: URI, no CSP surprises.
    stage.appendChild(svgFrom(`<svg xmlns="http://www.w3.org/2000/svg" class="sfx-noise">
      <filter id="sfxN"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" seed="7"/></filter>
      <rect width="100%" height="100%" filter="url(#sfxN)"/></svg>`));

    const kinds = ['sfx-gs-a', 'sfx-gs-b', 'sfx-gs-c'];
    for (let i = 0; i < 13; i++) {
      // Negative delays desync the slices without needing 13 keyframe sets.
      stage.appendChild(div('sfx-gs ' + pick(kinds),
        `top:${rand(-2, 92)}%;height:${rand(3.5, 11)}%;` +
        `animation:${i % 2 ? 'sfx-gsB' : 'sfx-gsA'} ${CYCLE}ms steps(1,end) ${-rint(0, CYCLE)}ms ${cycles} both;`));
    }

    const scan = div('sfx-scan');
    stage.append(scan, div('sfx-ginv'), div('sfx-band'));
    stage.style.animation = `sfx-jit ${CYCLE}ms steps(1,end) ${cycles} both`;

    if (residual > 0) {
      const resid = div('sfx-resid');
      resid.style.animation =
        `sfx-fade-in 500ms cubic-bezier(0.22,1,0.36,1) ${Math.max(0, strobe - 250)}ms both,` +
        `sfx-fade-out 500ms cubic-bezier(0.22,1,0.36,1) ${total - 500}ms forwards`;
      stage.appendChild(resid);
      later(() => {
        stage.querySelectorAll('.sfx-gs, .sfx-ginv, .sfx-band').forEach((n) => n.remove());
        scan.style.opacity = '.3';
      }, strobe);
    }
    later(() => { scan.style.opacity = '0'; }, total - 340);
    return total;
  }

  sfx.register('glitch', glitch);
})();
