/* Screenick effect module — registers into the runtime in content.js. */
(() => {
  const sfx = window.__screenick;
  if (!sfx || !sfx.kit) return;
  // eslint-disable-next-line no-unused-vars
  const { R, SPRING, SPRING_MS, rand, rint, pick, clamp, svgFrom, el, div, later, listen, loop, canvasLayer, envelope, easeOut3, easeIn2, shake, breathe, pageLuminance, gl, lockScroll, blocks } = sfx.kit;

  /* ========================================================================
   * 4. GLITCH: a digital video pipeline losing the stream, applied to the
   *    real page.
   *
   *    MODEL. The page snapshot is treated as a decoded frame of a block-coded
   *    video (MPEG/H.264 style) shown through a GPU and an HDMI link, and the
   *    failures are the ones each stage really shows:
   *
   *    Decoder
   *    - Transform quantisation. Each 8x8 block is re-coded through a 4-point
   *      DCT (DC plus the first AC terms) with a brutal quantiser step, in
   *      YCbCr. The DC term survives, so mean luminance is kept: no flashing.
   *    - Datamosh. When an I-frame is lost the decoder keeps applying P-frame
   *      motion vectors to stale pixels. The last output frame is copied into
   *      a texture (GPU-side copy) and moshed macroblocks resample it along a
   *      coherent vector field, so content smears until the next I-frame.
   *    - Skipped / stale macroblocks: a block simply repeats what the previous
   *      frame had there, corruption included.
   *    - Slice loss: the rest of a macroblock row is lost. Zeroed YCbCr
   *      decodes to the famous dark green (0,135,0); with concealment the
   *      previous frame shows through instead.
   *    - 4:2:0 chroma decimated and slipping against luma, wrong-chroma blocks
   *      (Cb/Cr crossed or inverted, luma intact).
   *    Framebuffer / link
   *    - Wrong pitch: a band read back with the wrong row stride, so the
   *      picture shears diagonally and wraps.
   *    - Scan-out offset: the whole frame displaced by a macroblock multiple,
   *      wrapping, for a few frames.
   *    - Low bit depth on a few bands (posterised, ordered dither).
   *    - Line-buffer tearing on slice-aligned bands, sync slip shearing
   *      everything below a line, line-hold dropout bands, slight RGB slip.
   *    - Frame freeze (the picture stalls mid-corruption) and stutter (the
   *      decoder ping-pongs two frames at a few Hz).
   *    - One HDMI dropout on longer settings: a short black frame, then the
   *      link re-locks with garbage and settles.
   *
   *    Deliberately left out: triangle shards, checkerboards, stuck pixel
   *    lines, snow, colour overflow. Each one reads as a "glitch filter"
   *    rather than a real failure on a web page; restraint sells it.
   *
   *    CADENCE. Mostly calm: between bursts the canvas is hidden and the live
   *    page shows. The first hiccup is tiny and comes early; gaps shrink and
   *    bursts lengthen and grow along an escalation curve that peaks around
   *    80% of the way through, with some bursts arriving as stuttering
   *    clusters. A freeze (two on 12s+) lands in the escalation; on 6s+ the
   *    link drops near the peak. Then a couple of mild aftershocks, a clean
   *    I-frame, and the last ~10% of the duration is the untouched page.
   *    Timing scales with ctx.duration: 3s is one tight escalation, 30s is
   *    long calm stretches building to a dense finale.
   *
   *    PHOTOSENSITIVITY. Nothing inverts. Large-area events are spaced at
   *    least 400ms apart (never more than 3 a second) and band-limited, except
   *    the scan-out offset (same picture, displaced) and the single dropout. Block re-coding keeps local mean luminance. ctx.reduced gives one
   *    static, gently degraded frame that fades in and out with no strobing.
   * ====================================================================== */

  const FRAG = `
uniform sampler2D uPrev;
uniform float uHasPrev;
uniform float uAmt, uSeed, uMoshSeed, uBlk, uMosh, uTear, uRgb, uChroma, uCrush, uBlack;
uniform vec4 uSlice;  // x first row, y first column, z rows, w mode (1 green, 2 conceal)
uniform vec4 uDrop;   // x top px, y height px, z on
uniform vec2 uSkew;   // x slip line px, y shear px
uniform vec2 uShift;  // whole-frame scan-out offset, px
uniform vec3 uPitch;  // wrong row pitch on a band: x top px, y height px, z pitch px (0 off)
const float PI = 3.14159265;

vec3 pg(vec2 p) { return pageAt(clamp(p, vec2(0.5), uRes - 0.5)).rgb; }
vec3 pv(vec2 p) { p = clamp(p, vec2(0.5), uRes - 0.5); return texture2D(uPrev, vec2(p.x / uRes.x, 1.0 - p.y / uRes.y)).rgb; }
vec3 toYCC(vec3 c) { float y = dot(c, vec3(0.299, 0.587, 0.114)); return vec3(y, (c.b - y) * 0.564, (c.r - y) * 0.713); }
vec3 toRGB(vec3 y) { return vec3(y.x + 1.403 * y.z, y.x - 0.344 * y.y - 0.714 * y.z, y.x + 1.773 * y.y); }
float wrapX(float x) { return mod(x, uRes.x); }

// The decoded picture at source position q: per-band RGB misregistration and
// decimated, delayed 4:2:0 chroma.
vec3 base(vec2 q, float band) {
  float s = uRgb * (0.35 + 1.3 * hash12(vec2(band, uSeed + 4.4)));
  vec3 c = vec3(pg(vec2(wrapX(q.x + s), q.y)).r, pg(q).g, pg(vec2(wrapX(q.x - s), q.y)).b);
  if (uChroma > 0.0) {
    float cs = 2.0 + floor(uChroma * 3.0) * 2.0;
    vec2 cell = vec2(cs * 2.0, cs);
    vec2 cq = (floor(q / cell) + 0.5) * cell + vec2(uChroma * 7.0, 0.0);
    vec3 cc = toYCC(pg(vec2(wrapX(cq.x), cq.y)));
    vec3 yc = toYCC(c);
    c = toRGB(vec3(yc.x, mix(yc.yz, cc.yz, min(1.0, uChroma * 1.4))));
  }
  return c;
}

// One 8x8 block re-coded: 4x4 decimated 4-point DCT, DC + first AC terms,
// coarse quantiser, chroma reduced to a single DC pair.
vec3 dctBlock(vec2 sp, vec2 shift, float qs) {
  vec2 o = floor(sp / 8.0) * 8.0;
  vec2 f = (sp - o) / 8.0;
  float c00 = 0.0, c10 = 0.0, c01 = 0.0, c11 = 0.0;
  vec2 ch = vec2(0.0);
  for (int j = 0; j < 4; j++) {
    for (int i = 0; i < 4; i++) {
      vec2 tp = o + vec2(float(i), float(j)) * 2.0 + 1.0 + shift;
      vec3 y = toYCC(pg(vec2(wrapX(tp.x), tp.y)));
      float bx = cos(PI * (float(i) + 0.5) / 4.0);
      float by = cos(PI * (float(j) + 0.5) / 4.0);
      c00 += y.x; c10 += y.x * bx; c01 += y.x * by; c11 += y.x * bx * by;
      ch += y.yz;
    }
  }
  c00 /= 16.0; c10 /= 8.0; c01 /= 8.0; c11 /= 4.0;
  c00 = floor(c00 * 32.0 + 0.5) / 32.0;
  c10 = floor(c10 / qs + 0.5) * qs;
  c01 = floor(c01 / qs + 0.5) * qs;
  c11 = floor(c11 / (qs * 2.0) + 0.5) * qs * 2.0;
  ch = floor(ch / 16.0 * 10.0 + 0.5) / 10.0;
  float Y = c00 + c10 * cos(PI * f.x) + c01 * cos(PI * f.y) + c11 * cos(PI * f.x) * cos(PI * f.y);
  return toRGB(vec3(Y, ch));
}

void main() {
  vec2 sp = cssPos();
  if (uBlack > 0.5) { gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0); return; }   // link down
  if (uAmt <= 0.0 && uPitch.z == 0.0 && uShift == vec2(0.0)) { gl_FragColor = vec4(pg(sp), 1.0); return; }

  // scan-out start address off by a slice / macroblock multiple
  sp = mod(sp + uShift, uRes);

  // a band of the framebuffer read back with the wrong row pitch
  if (uPitch.z > 0.0 && sp.y >= uPitch.x && sp.y < uPitch.x + uPitch.y) {
    float a = floor(sp.y - uPitch.x) * uPitch.z + floor(sp.x);
    sp = vec2(mod(a, uRes.x), uPitch.x + floor(a / uRes.x)) + 0.5;
  }

  // horizontal sync: slice-aligned band offsets, line jitter, sync slip
  float bh = 16.0 * (1.0 + floor(hash12(vec2(uSeed, 1.7)) * 4.0));
  float band = floor(sp.y / bh);
  float torn = step(1.0 - 0.6 * uTear, hash12(vec2(band, uSeed * 1.31)));
  float dx = torn * (hash12(vec2(band, uSeed + 9.2)) - 0.5) * 2.0 * (8.0 + 130.0 * uTear * uTear);
  dx += (hash12(vec2(floor(sp.y), uSeed)) - 0.5) * 2.0 * uTear;
  if (uSkew.y != 0.0 && sp.y > uSkew.x) dx += uSkew.y * min(1.0, (sp.y - uSkew.x) / 80.0);
  vec2 shift = vec2(floor(dx + 0.5), 0.0);
  vec2 q = vec2(wrapX(sp.x + shift.x), sp.y);

  vec2 mb = floor(sp / 16.0);
  // errors run along a macroblock row until the decoder resyncs
  float runL = 1.0 + floor(hash12(vec2(mb.y, uSeed + 3.3)) * 7.0);
  vec2 run = vec2(floor(mb.x / runL), mb.y);
  float hm = hash12(run + fract(uSeed * 0.1234) * 97.0);
  float cl = vnoise(mb * 0.21 + uSeed * 3.7);
  float hot = 0.1 + 3.2 * cl * cl * cl;                    // corruption clusters
  float mcl = vnoise(mb * 0.17 + uMoshSeed * 5.1) * 0.72 + hash12(mb + uMoshSeed) * 0.28;
  bool sliceHit = uSlice.w > 0.0 && mb.y >= uSlice.x && mb.y < uSlice.x + uSlice.z && (mb.y > uSlice.x || mb.x >= uSlice.y);
  vec3 col;

  if (sliceHit && uSlice.w < 1.5) {
    // lost slice, no concealment: zeroed YCbCr decodes to dark green
    col = vec3(0.0, 0.53, 0.0) + (hash12(mb + uSeed) - 0.5) * 0.04;
  } else if (sliceHit) {
    col = uHasPrev > 0.5 ? pv(sp) : base(q, band);
  } else if (uMosh > 0.0 && mcl > 1.0 - uMosh) {
    // datamosh: stale pixels dragged along this macroblock's motion vector
    vec2 mv = vec2(vnoise(mb * 0.13 + uMoshSeed * 2.3), vnoise(mb * 0.13 + uMoshSeed * 2.3 + 7.7)) - 0.5;
    mv = floor(mv * 14.0 * 2.0 + 0.5) / 2.0;          // half-pel vectors
    col = uHasPrev > 0.5 ? pv(sp - mv) : base(q - mv, band);
  } else if (hm < uBlk * hot) {
    // a corrupt block: what kind depends on which syntax element was hit
    float kind = hash12(run * 1.37 + uSeed + 5.0);
    if (kind < 0.36) {
      // residual lost: coarse re-quantisation, sometimes with Cb/Cr crossed
      vec3 y = toYCC(dctBlock(sp, shift, mix(0.05, 0.6, hash12(mb * 1.7 + uSeed))));
      float hc = hash12(mb + uSeed * 0.71);
      if (uChroma > 0.4 && hc > 0.7) y.yz = hc > 0.85 ? y.zy : -y.yz;
      col = toRGB(y);
    } else if (kind < 0.62) {
      // motion vector corrupt: the run predicts from the wrong place
      vec2 off = floor((hash22(run + floor(uSeed)) - 0.5) * vec2(46.0, 18.0) + 0.5) * 8.0;
      col = base(vec2(wrapX(q.x + off.x), q.y + off.y), band);
    } else if (kind < 0.7) {
      // chroma DC corrupt: luma intact, the colour of the whole block wrong
      vec3 y = toYCC(dctBlock(sp, shift, 0.08));
      y.yz = (hash22(run * 2.1 + uSeed) - 0.5) * 0.36 * (0.12 + 0.88 * 4.0 * y.x * (1.0 - y.x));
      col = toRGB(y);
    } else if (kind < 0.8 && uHasPrev > 0.5) {
      // skipped macroblock: whatever the last frame had here, stale
      col = pv(sp);
    } else {
      // streak: the decoder repeats the block's edge column or top row
      vec2 o = floor(sp / 16.0) * 16.0;
      vec2 s2 = hm > uBlk * hot * 0.5 ? vec2(wrapX(o.x + shift.x), q.y) : vec2(q.x, o.y);
      col = base(s2, band);
    }
  } else {
    col = base(q, band);
  }

  // bit errors on bands: low bit depth with an ordered dither
  float cb = floor(sp.y / (bh * 2.0));
  if (uCrush > 0.0 && hash12(vec2(cb, uSeed + 2.9)) > 1.0 - 0.25 * uCrush) {
    float L = 3.0 + floor(hash12(vec2(cb, uSeed + 5.3)) * 4.0);
    vec2 d2 = mod(floor(sp), 2.0);
    float dith = (d2.x * 2.0 + d2.y - 1.5) / 4.0 / L;
    col = floor((col + dith) * L + 0.5) / L;
  }

  // line-buffer underrun: one line held down the whole band
  if (uDrop.z > 0.0 && sp.y >= uDrop.x && sp.y < uDrop.x + uDrop.y) {
    col = base(vec2(q.x, uDrop.x), band);
  }

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

  function glitch(stage, css, ctx) {
    let fx = null;
    if (ctx.snapshot) {
      try { fx = gl(stage, FRAG, { snapshot: ctx.snapshot }); } catch (err) { fx = null; }
      if (!fx) stage.textContent = '';
    }
    if (!fx) return glitchCss(stage, css, ctx);
    lockScroll();

    const total = ctx.duration;
    const cv = fx.canvas;
    const g = fx.gl;
    const W = fx.W, H = fx.H;

    const zero = () => {
      fx.set('uAmt', 0); fx.set('uBlk', 0); fx.set('uMosh', 0); fx.set('uBlack', 0);
      fx.set('uTear', 0); fx.set('uRgb', 0); fx.set('uChroma', 0); fx.set('uCrush', 0);
      fx.set('uSlice', [0, 0, 0, 0]); fx.set('uDrop', [0, 0, 0, 0]); fx.set('uSkew', [0, 0]);
      fx.set('uShift', [0, 0]); fx.set('uPitch', [0, 0, 0]);
      fx.set('uHasPrev', 0); fx.set('uSeed', 1); fx.set('uMoshSeed', 1);
    };
    zero();

    if (ctx.reduced) {
      // One static, gently degraded frame. No strobe, no motion.
      fx.set('uAmt', 0.3); fx.set('uRgb', 1.2); fx.set('uChroma', 0.45); fx.set('uBlk', 0.05);
      fx.set('uSeed', rand(1, 50));
      fx.draw(0);
      const fade = Math.min(600, total / 4);
      cv.style.opacity = '0';
      cv.style.transition = `opacity ${fade}ms cubic-bezier(0.22,1,0.36,1)`;
      later(() => { cv.style.opacity = '1'; }, 30);
      later(() => { cv.style.opacity = '0'; }, Math.max(0, total - fade));
      return total;
    }

    // ---- previous-frame buffer for datamosh / stale blocks / concealment ---
    const prevTex = g.createTexture();
    g.activeTexture(g.TEXTURE2);
    g.bindTexture(g.TEXTURE_2D, prevTex);
    g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, cv.width, cv.height, 0, g.RGBA, g.UNSIGNED_BYTE, null);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);
    fx.set('uPrev', 2, '1i');
    let hasPrev = false;
    const grabPrev = () => {
      g.activeTexture(g.TEXTURE2);
      g.bindTexture(g.TEXTURE_2D, prevTex);
      g.copyTexSubImage2D(g.TEXTURE_2D, 0, 0, 0, 0, 0, cv.width, cv.height);
      hasPrev = true;
    };

    // ---- timeline -------------------------------------------------------------
    const TAIL = clamp(total * 0.1, 260, 1400);      // clean, recovered page at the end
    const END = total - TAIL;                        // the last corruption is over by here
    const T0 = clamp(total * 0.05, 140, 900);        // first, tiny hiccup
    const SPAN = Math.max(1, END - T0);
    const LONG = total >= 6000;
    // escalation: low and sparse, building to a peak ~80% in, then aftershocks
    const level = (t) => {
      const p = clamp((t - T0) / SPAN, 0, 1);
      return p < 0.8 ? 0.12 + 0.88 * Math.pow(p / 0.8, 1.35) : 0.1 + 0.3 * (1 - (p - 0.8) / 0.2);
    };
    const gapLong = clamp(total * 0.11, 320, 3000);
    const gapShort = clamp(total * 0.01, 60, 220);
    const durK = clamp(total / 6000, 0.6, 1.25);

    const bursts = [];
    const addBurst = (a, b, amp, extra) => {
      a = Math.max(0, a); b = Math.min(END, b);
      if (b - a < 30) return null;
      const o = Object.assign({ a, b, amp, L: level(a), mosh: false, stutter: false,
        ms: rand(1, 99), s1: rand(1, 200), s2: rand(1, 200) }, extra);
      bursts.push(o);
      return o;
    };
    let t = T0;
    while (t < END - 60) {
      const L = level(t);
      const dur = (45 + 560 * L) * rand(0.6, 1.3) * durK;
      const b = addBurst(t, t + dur, clamp(L * rand(0.8, 1.15), 0.1, 1), {
        mosh: bursts.length > 0 && Math.random() < 0.1 + 0.45 * L,
        stutter: L > 0.45 && Math.random() < 0.3
      });
      let tEnd = t + dur;
      // the decoder rarely fails once: some bursts trail one or two hiccups
      if (b && Math.random() < 0.2 + 0.3 * L) {
        const n = rint(1, 2);
        for (let i = 0; i < n; i++) {
          const a = tEnd + rand(40, 120);
          const m = addBurst(a, a + rand(40, 130), b.amp * rand(0.5, 0.9));
          if (m) tEnd = m.b;
        }
      }
      t = tEnd + (gapLong + (gapShort - gapLong) * L) * rand(0.5, 1.5);
    }

    // Large-area events: at least 400ms apart, so never more than 3 per second.
    const big = [];
    const canBig = (at) => big.every((e) => Math.abs(e.a - at) >= 400);

    // one HDMI dropout on longer settings: degrade, black, re-lock with garbage
    if (LONG) {
      const tb = T0 + SPAN * rand(0.72, 0.8);
      const len = rand(150, 260);
      {
        big.push({ kind: 'black', a: tb, b: tb + len });
        addBurst(tb - rand(160, 320), tb, 0.85);
        addBurst(tb + len, tb + len + rand(300, 460), 1, { mosh: true });
      }
    }

    // full-frame stalls: the picture freezes mid-corruption, then catches up
    const freezes = [];
    const nFreeze = total >= 12000 ? 2 : 1;
    const freezeLen = clamp(total * 0.035, 180, 900);
    const pickBurst = (lo, hi, minLen) => {
      const c = bursts.filter((b) => b.b - b.a >= minLen && b.a >= T0 + SPAN * lo && b.a <= T0 + SPAN * hi);
      return c.length ? pick(c) : null;
    };
    for (let i = 0; i < nFreeze; i++) {
      const b = pickBurst(i === 0 ? 0.45 : 0.25, i === 0 ? 0.78 : 0.55, 120);
      if (!b || freezes.some((f) => Math.abs(f.a - b.a) < 1000) ||
          big.some((e) => b.b > e.a - 400 && b.a < e.b + 600)) continue;
      const a = b.a + rand(0.3, 0.6) * (b.b - b.a);
      const len = freezeLen * rand(0.8, 1.2);
      freezes.push({ a, b: a + len });
      b.b = Math.max(b.b, a + 40);
      addBurst(a + len, a + len + rand(90, 200), Math.max(0.7, b.amp));
    }

    bursts.sort((x, y) => x.a - y.a);
    bursts.forEach((b) => {
      if (Math.random() > 0.1 + 0.8 * b.L) return;
      const len = b.b - b.a;
      const at = b.a + rand(0.1, 0.7) * len;
      if (!canBig(at)) return;
      const kind = b.L < 0.35
        ? pick(['skew', 'drop', 'slice'])
        : pick(['slice', 'slice', 'drop', 'skew', 'stride', 'stride', 'shift']);
      const e = { kind, a: at, b: at + rand(80, 200), r: Math.random(), r2: Math.random() };
      if (kind === 'stride') {
        e.b = at + rand(60, 160);
        const top = Math.round(rand(0.15, 0.7) * H);
        const pitch = Math.random() < 0.75 ? W + (Math.random() < 0.5 ? -1 : 1) * rint(1, 6) * 8 : W * 2;
        e.pitch = [top, Math.round(rand(0.1, 0.28) * H), pitch];
      } else if (kind === 'shift') {
        e.b = at + rand(50, 140);
        e.off = Math.random() < 0.6 ? [(Math.random() < 0.5 ? -1 : 1) * rint(1, 8) * 16, 0]
          : [0, (Math.random() < 0.5 ? -1 : 1) * rint(1, 4) * 16];
      } else if (kind === 'skew') {
        e.shear = (e.r2 - 0.5) * 2 * rand(20, 60);
      }
      big.push(e);
    });


    const env = (b, tt) => clamp(Math.min((tt - b.a) / 30, (b.b - tt) / 60), 0, 1);
    let seed = rand(1, 50), nextSeed = 0;
    let drewClean = true, cleanSince = 0;
    let nextStutter = 0, flip = 0;
    cv.style.visibility = 'hidden';

    loop((dt, tt) => {
      if (tt >= total) return false;

      const goClean = () => {
        if (!drewClean) { zero(); fx.draw(tt / 1000); drewClean = true; cleanSince = tt; cv.style.visibility = 'hidden'; }
      };
      if (tt >= END) { goClean(); return; }              // recovered: the page, untouched

      // a stall keeps whatever frame is on screen
      if (!drewClean && freezes.some((f) => tt >= f.a && tt < f.b)) return;

      let A = 0, cur = null;
      for (const b of bursts) {
        if (tt >= b.a && tt < b.b) { const v = b.amp * env(b, tt); if (v >= A) { A = v; cur = b; } }
      }
      let black = false, slice = [0, 0, 0, 0], drop = [0, 0, 0, 0], skew = [0, 0], shift = [0, 0];
      let pitch = [0, 0, 0];
      for (const e of big) {
        if (tt < e.a || tt >= e.b) continue;
        if (e.kind === 'black') black = true;
        else if (e.kind === 'slice') {
          const rows = Math.ceil(H / 16);
          slice = [Math.floor(e.r * rows * 0.9), Math.floor(e.r2 * W / 16), e.r < 0.5 ? 1 : 2, e.r2 < 0.35 ? 1 : 2];
        } else if (e.kind === 'drop') {
          drop = [Math.floor(e.r * (H - 60)), 18 + e.r2 * 30, 1, 0];
        } else if (e.kind === 'skew') {
          skew = [e.r * H * 0.8, e.shear];
        } else if (e.kind === 'stride') {
          pitch = e.pitch;
        } else if (e.kind === 'shift') {
          shift = e.off;
        }
      }

      if (cur) {
        // fast, noisy flicker inside a burst
        const step = Math.floor(tt / 70);
        const h = Math.sin(step * 91.7 + cur.ms * 7.3) * 43758.5453;
        A = Math.min(1, A * (0.45 + 0.75 * (h - Math.floor(h))));
      }

      const active = black || A > 0.002 || pitch[2] > 0 || shift[0] !== 0 || shift[1] !== 0;
      if (!active) { goClean(); return; }
      if (drewClean) {
        cv.style.visibility = 'visible';
        if (tt - cleanSince > 400) hasPrev = false;     // stale data only survives a short gap
        drewClean = false;
      }

      if (black) {
        zero(); fx.set('uBlack', 1); fx.draw(tt / 1000);
        hasPrev = false;
        return;
      }

      // stutter: the decoder ping-pongs two frames at a few Hz
      if (cur && cur.stutter) {
        if (tt < nextStutter) return;
        nextStutter = tt + rand(90, 150);
        flip ^= 1;
        seed = flip ? cur.s1 : cur.s2;
      } else if (tt >= nextSeed) {
        // otherwise the corruption pattern re-rolls at decoder rate
        seed = rand(1, 200);
        const L = cur ? cur.L : 0.5;
        nextSeed = tt + rand(55, 110) + 160 * (1 - L);
      }

      fx.set('uBlack', 0);
      fx.set('uAmt', Math.max(A, 0.001));
      fx.set('uSeed', seed);
      fx.set('uMoshSeed', cur ? cur.ms : 1);
      fx.set('uTear', A);
      fx.set('uRgb', 0.2 + 1.4 * A);
      fx.set('uChroma', clamp(A * 1.1, 0, 1));
      fx.set('uBlk', 0.55 * A);
      fx.set('uCrush', cur && cur.L > 0.4 ? clamp((A - 0.45) * 1.8, 0, 1) : 0);
      fx.set('uMosh', cur && cur.mosh ? clamp(0.12 + 0.5 * (tt - cur.a) / Math.max(1, cur.b - cur.a), 0, 0.55) : 0);
      fx.set('uSlice', slice);
      fx.set('uDrop', drop);
      fx.set('uSkew', skew);
      fx.set('uShift', shift);
      fx.set('uPitch', pitch);
      fx.set('uHasPrev', hasPrev ? 1 : 0);
      fx.draw(tt / 1000);
      grabPrev();
    });

    return total;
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
