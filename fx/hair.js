/* Screenick effect module — registers into the runtime in content.js. */
(() => {
  const sfx = window.__screenick;
  if (!sfx || !sfx.kit) return;
  const { rand, pick, canvasLayer, pageLuminance } = sfx.kit;

  /* ========================================================================
   * STRAY HAIRS: usually one short hair (now and then two) lying flat on the glass, the classic
   *    "hair on screen" prank photo. The victim tries to brush them off and
   *    nothing happens, because they are not on the page, they are "on the
   *    screen".
   *
   *    No interaction, by design. The hairs never react to the pointer: no
   *    bending, sliding, wipe response or drift. Anything that moves gives the
   *    trick away as software; a thing that ignores every swipe reads as a
   *    physical object on the glass. The canvas has no pointer events, so
   *    every click goes to the page. No text, no hints.
   *
   *    Look (from the reference photos):
   *    - Thin, nearly uniform, near-black lines, ~0.8-1.2 CSS px, drawn once
   *      at device resolution (kit.canvasLayer) as a filled outline offset
   *      along the normals, so the width tapers crisply and anti-aliases
   *      cleanly. No sheen, no colour variation, no shadow.
   *    - The root end is blunt and a touch thicker for its first few px; the
   *      other end tapers to a fine point over the last fifth or so.
   *    - Shape is integrated from a smooth curvature function k(s) along arc
   *      length: gentle arcs, S-curves, short C-shaped pieces. No loops or
   *      tight curls: a single shed hair on glass lies in a soft, open curve.
   *    - Not math-perfect: a faint short-wavelength waviness and, on some
   *      hairs, one small kink (a localised bend of 8-25 degrees), as real
   *      hair has. Width wobbles ~8% along the length.
   *    - Sits a hair's breadth in front of the pixels, so its edge is a touch
   *      soft: a wide, faint, blurred underlay beneath the crisp core. The
   *      tip end is a little lighter and more see-through than the root.
   *    - Spread out: placed inside a safe margin, clear of the dismiss button,
   *      and kept apart from each other.
   *    - Colour #1c1a18-#3a3530 at ~0.9 opacity; on dark pages a mid grey so
   *      it can still be seen.
   *
   *    Time: drawn once, then the canvas fades in over ~1.5 s on the
   *    compositor (noticed, not popped), holds at zero per-frame cost, fades
   *    out. Reduced motion: the same, it is already still.
   * ====================================================================== */

  const TAU = Math.PI * 2;
  const DS = 1.25;                 // centreline sample spacing, px
  const OPACITY = 0.9;
  const MARGIN = 56;               // keep-out from the viewport edges, px
  const GAP = 28;                  // minimum distance between two hairs, px

  /* Centreline in local coordinates: integrate heading from k(s). */
  function centreline(o) {
    const n = Math.max(8, Math.ceil(o.len / DS) + 1);
    const ds = o.len / (n - 1);
    const xs = new Float32Array(n), ys = new Float32Array(n);
    let x = 0, y = 0, a = 0;
    for (let i = 0; i < n; i++) {
      xs[i] = x; ys[i] = y;
      const s = i * ds;
      let k = o.k0 + o.k1 * Math.sin(TAU * s / o.l1 + o.p1) + o.k2 * Math.sin(TAU * s / o.l2 + o.p2);
      // irregular waviness: a few incommensurate wavelengths, so it never
      // reads as a regular sine
      for (const w of o.waves) k += w.k * Math.sin(TAU * s / w.l + w.p);
      // bends: gaussian curvature bumps, each turning the hair by b.a in total
      for (const b of o.bends) {
        const u = (s - b.s) / b.w;
        if (u > -4 && u < 4) k += b.a / (b.w * 2.5066) * Math.exp(-0.5 * u * u);
      }
      // a light curl in the last stretch, as a shed hair's tip often has
      const t = s / o.len;
      if (t > 0.8) k += o.curl * (t - 0.8) / 0.2;
      a += k * ds;
      x += Math.cos(a) * ds; y += Math.sin(a) * ds;
    }
    return { n, xs, ys };
  }

  /* Shape recipes. len in px. */
  function recipe(kind, len) {
    const sgn = () => pick([-1, 1]);
    const o = {
      len, kind,
      k0: 0, k1: 0, l1: len, p1: rand(0, TAU),
      k2: rand(0.15, 0.5) / len * sgn(), l2: len * rand(0.25, 0.45), p2: rand(0, TAU),
      curl: rand(0, 1) < 0.5 ? rand(0.004, 0.016) * sgn() : 0,
      waves: [], bends: []
    };
    /* Uneven waviness, the thing that makes a real hair look real (see the
       meme photos): 3 terms, wavelength 70-220 px, lateral 0.3-1.4 px each: long, lazy wobble, never a zigzag.
       Curvature amplitude for lateral amplitude A at wavelength L is
       A * (2pi / L)^2. */
    for (let i = 0; i < 3; i++) {
      const l = rand(70, 220), A = rand(0.3, 1.4) * (len < 120 ? 0.5 : 1);
      o.waves.push({ k: A * (TAU / l) ** 2 * sgn(), l, p: rand(0, TAU) });
    }
    /* One soft bend most of the time (a hair rarely lies straight: it
       changes direction once, 25-65 degrees over 15-45 px), plus 0-2 small
       kinks of 4-15 degrees over a few px. */
    if (kind !== 'short' && Math.random() < 0.7) {
      o.bends.push({ s: len * rand(0.25, 0.75), w: rand(15, 45), a: rand(0.45, 1.15) * sgn() });
    }
    const kinks = kind === 'short' ? (Math.random() < 0.4 ? 1 : 0) : (Math.random() * 3) | 0;
    for (let i = 0; i < kinks; i++) {
      o.bends.push({ s: len * rand(0.1, 0.9), w: rand(4, 9), a: rand(0.07, 0.26) * sgn() });
    }
    if (kind === 'short') {                    // a short curved piece: C or soft hook
      o.k0 = rand(0.5, 1.4) / len * sgn();
      o.k1 = rand(0, 0.6) / len * sgn();
      o.l1 = len * rand(0.9, 1.6);
    } else if (kind === 'scurve') {            // sweeping S
      o.k0 = rand(-0.2, 0.2) / len;
      o.k1 = rand(0.8, 1.6) / len * sgn();
      o.l1 = len * rand(0.8, 1.15);
    } else {                                   // 'arc': a gentle sweep
      o.k0 = rand(0.1, 0.6) / len * sgn();
      o.k1 = rand(0.1, 0.6) / len * sgn();
      o.l1 = len * rand(0.9, 1.8);
    }
    return o;
  }

  /* Width along the strand, CSS px: blunt, slightly thick root; fine tip. */
  function widthAt(t, w0, root, tipFrom, wob) {
    let w = w0 * (wob ? 1 + 0.08 * Math.sin(wob.f * t + wob.p) * Math.sin(wob.f * 0.37 * t + wob.q) : 1);
    w *= 1 + root * Math.max(0, 1 - t / 0.05) ** 2;            // root swell, first ~5%
    if (t > tipFrom) {
      const u = (t - tipFrom) / (1 - tipFrom);
      w *= 1 - 0.88 * u * u * (3 - 2 * u);                     // smooth taper to ~0.12
    }
    return w;
  }

  /* Transform a local centreline into a placed one. */
  function place(c, x, y, a) {
    const ca = Math.cos(a), sa = Math.sin(a);
    const px = new Float32Array(c.n), py = new Float32Array(c.n);
    for (let i = 0; i < c.n; i++) {
      px[i] = x + c.xs[i] * ca - c.ys[i] * sa;
      py[i] = y + c.xs[i] * sa + c.ys[i] * ca;
    }
    return { n: c.n, px, py };
  }

  function hair(stage, css, ctx) {
    const f = ctx.fit(1500, 700, 300);
    const total = f.intro + f.hold + f.outro;
    const { cv, g, W, H } = canvasLayer(stage, 'sfx-hair');
    const dark = pageLuminance() < 0.38;

    const inside = (x, y) =>
      x > MARGIN && x < W - MARGIN && y > MARGIN && y < H - MARGIN &&
      !(x > W - 150 && y < 120);                                   // dismiss button

    /* spatial hash of everything already placed, for spacing */
    const CELL = GAP;
    const grid = new Map();
    const key = (x, y) => ((x / CELL) | 0) * 4096 + ((y / CELL) | 0);
    const clear = (x, y) => {
      const cx = (x / CELL) | 0, cy = (y / CELL) | 0;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const b = grid.get((cx + i) * 4096 + cy + j);
        if (b) for (let m = 0; m < b.length; m += 2) {
          if ((b[m] - x) ** 2 + (b[m + 1] - y) ** 2 < GAP * GAP) return false;
        }
      }
      return true;
    };
    const commit = (p) => {
      for (let i = 0; i < p.n; i += 2) {
        const k = key(p.px[i], p.py[i]);
        let b = grid.get(k);
        if (!b) grid.set(k, (b = []));
        b.push(p.px[i], p.py[i]);
      }
    };

    /* Which hairs: one hair (180-380 px), mostly straight with one soft bend, uneven waviness and a few small kinks, like the hair in the 'hair on your screen' memes;
       now and then a second, shorter one. More than two, or long curly ones,
       stop being believable. */
    const count = Math.random() < 0.85 ? 1 : 2;
    const plan = [];
    plan.push([pick(['arc', 'arc', 'arc', 'scurve']), rand(180, 380)]);
    if (count === 2) {
      plan.push(Math.random() < 0.6
        ? ['short', rand(60, 130)]
        : ['arc', rand(110, 200)]);
    }

    const hairs = [];
    for (const [kind, len0] of plan) {
      let done = false;
      for (let attempt = 0; attempt < 6 && !done; attempt++) {
        const len = len0 * (1 - attempt * 0.12);
        const c = centreline(recipe(kind, len));
        for (let tries = 0; tries < 40 && !done; tries++) {
          const p = place(c, rand(MARGIN, W - MARGIN), rand(MARGIN, H - MARGIN), rand(0, TAU));
          let ok = true;
          for (let i = 0; i < p.n && ok; i += 2) ok = inside(p.px[i], p.py[i]) && clear(p.px[i], p.py[i]);
          if (!ok) continue;
          commit(p);
          hairs.push({ p, kind });
          done = true;
        }
      }
    }

    /* Draw once: each hair as one filled ribbon (nonzero, so overlaps stay solid). Two passes: a wide,
       faint, blurred underlay for the soft edge, then the crisp core with a
       root-to-tip gradient (tip lighter and more see-through). */
    const ribbon = (p, scale, w0, root, tipFrom, wob) => {
      const { n, px, py } = p;
      const lx = new Float32Array(n), ly = new Float32Array(n);
      const rx = new Float32Array(n), ry = new Float32Array(n);
      for (let i = 0; i < n; i++) {
        const a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1);
        let tx = px[b] - px[a], ty = py[b] - py[a];
        const tl = Math.hypot(tx, ty) || 1;
        tx /= tl; ty /= tl;
        const h = widthAt(i / (n - 1), w0, root, tipFrom, wob) * scale / 2;
        lx[i] = px[i] - ty * h; ly[i] = py[i] + tx * h;
        rx[i] = px[i] + ty * h; ry[i] = py[i] - tx * h;
      }
      g.beginPath();
      g.moveTo(lx[0], ly[0]);
      for (let i = 1; i < n; i++) g.lineTo(lx[i], ly[i]);
      for (let i = n - 1; i >= 0; i--) g.lineTo(rx[i], ry[i]);
      // blunt root: a small round end
      const rh = widthAt(0, w0, root, tipFrom, wob) * scale / 2;
      const ra = Math.atan2(ry[0] - ly[0], rx[0] - lx[0]);
      g.arc(px[0], py[0], rh, ra, ra + Math.PI, true);
      g.closePath();
    };

    for (const { p } of hairs) {
      const w0 = rand(0.8, 1.05);
      const root = rand(0.05, 0.2);
      const tipFrom = rand(0.86, 0.94);
      const wob = { f: rand(18, 40), p: rand(0, TAU), q: rand(0, TAU) };
      const v = dark ? rand(118, 138) : rand(26, 50);
      const rgb = (val, al) => `rgba(${val | 0},${(val * 0.94) | 0},${(val * 0.88) | 0},${al})`;

      g.save();
      g.filter = 'blur(0.8px)';
      ribbon(p, 1.8, w0, root, tipFrom, wob);
      g.fillStyle = rgb(v, 0.12);
      g.fill('nonzero');
      g.restore();

      const end = p.n - 1;
      const grad = g.createLinearGradient(p.px[0], p.py[0], p.px[end], p.py[end]);
      const tipV = dark ? v * 0.9 : v + 38;
      grad.addColorStop(0, rgb(v * 0.9, 1));
      grad.addColorStop(0.6, rgb(v, 0.97));
      grad.addColorStop(1, rgb(tipV, 0.72));
      ribbon(p, 1, w0, root, tipFrom, wob);
      g.fillStyle = grad;
      g.fill('nonzero');
    }

    /* Compositor-only fades. The resting opacity lives on the element, so the
       hold needs no animation at all. */
    cv.style.opacity = String(OPACITY);
    cv.animate([{ opacity: 0 }, { opacity: OPACITY }],
      { duration: f.intro, easing: 'cubic-bezier(0.45, 0, 0.55, 1)' });
    cv.animate([{ opacity: OPACITY }, { opacity: 0 }],
      { duration: f.outro, delay: f.intro + f.hold, easing: 'cubic-bezier(0.4, 0, 1, 1)', fill: 'forwards' });

    return total;
  }

  sfx.register('hair', hair);
})();
