/* Screenick effect module — registers into the runtime in content.js. */
(() => {
  const sfx = window.__screenick;
  if (!sfx || !sfx.kit) return;
  const { rand, clamp, el, listen, loop, canvasLayer, pageLuminance, lockScroll } = sfx.kit;

  /* ========================================================================
   * 9. DEEP FREEZE: the screen becomes a cold window pane. Fern frost grows
   *    in from the frame, the page behind it fogs and frosts over, and the
   *    pointer wipes a clear streak like a fingertip on fogged glass.
   *
   *    Restraint is the brief: three things, each made to look real.
   *
   *    1. Fern frost (crisp, device px). Real window frost nucleates on the
   *       cold frame and grows diffusion-limited: tips outrun flat faces, so
   *       it grows as dendrites, a stem with side barbs at ~60 degrees (the
   *       hexagonal ice lattice), barbs branching again. Growth is simulated
   *       once as an event queue of tips in time order, with an occupancy
   *       grid so fronds stop where they meet another one (that competition is
   *       what packs real frost into feathers instead of a hairball). Every
   *       segment keeps its arrival time; each frame draws only the segments
   *       that have just arrived, so the ice visibly grows tip-first and the
   *       per-frame cost is a few hundred strokes, never a full redraw.
   *    2. Frosted glass (half res). A cold field T(p) (0 at the frame, 1 in
   *       the middle, corners coldest, fbm-rough boundary) drives two fronts:
   *       a fog front (lightly blurred, cooled page) and a thick front behind
   *       it (heavily blurred, whitened, grainy hoarfrost). Both plates are
   *       blurred ONCE from the snapshot; per frame only a tiny mask grid is
   *       rewritten and the plates are composited through it. Grown fronds
   *       also leave a milky halo in the mask, as real frost does. The middle
   *       stays readable at first; the clear patch shrinks as the fronts move.
   *    3. Wipe. pointermove (passive; clicks go through) clears a soft streak
   *       in the mask and erases the crystals under it. The streak fogs back
   *       over in a few seconds but the fronds stay gone, and the wipe leaves
   *       a few beads of water that slide down in stick-slip jumps, cutting
   *       thin clear tracks through the fog.
   *
   *    Time: the growth clock runs s = (t / THAW)^0.62, fast nucleation then
   *    a diffusion-limited slowdown, over the whole freeze phase: a 3 s run
   *    freezes over at once, a 30 s run creeps. The thaw melts thin frost in
   *    the middle first and the thick frame last, then the layer fades.
   * ====================================================================== */

  const TAU = Math.PI * 2;
  // thick and fog fronts in cold-field units, as a function of growth time s
  const FT0 = 0.03, FT1 = 0.5;
  const FF0 = 0.07, FF1 = 0.85;

  const smooth = (u) => { u = u < 0 ? 0 : u > 1 ? 1 : u; return u * u * (3 - 2 * u); };
  const mkCanvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    return c;
  };

  const hash = (ix, iy, seed) => {
    const h = Math.sin(ix * 127.1 + iy * 311.7 + seed * 74.7) * 43758.5453;
    return h - Math.floor(h);
  };
  const vnoise = (x, y, seed) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy, seed), b = hash(ix + 1, iy, seed), c = hash(ix, iy + 1, seed), d = hash(ix + 1, iy + 1, seed);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };

  /* Cold field on a coarse grid: harmonic distance to the frame, normalised
     to 1 at the centre, roughened with fbm (never at the frame itself). */
  function coldField(W, H, G) {
    const gw = Math.ceil(W / G) + 1, gh = Math.ceil(H / G) + 1;
    const hx = W / 2, hy = H / 2, ec = (hx * hy) / (hx + hy);
    const T = new Float32Array(gw * gh);
    const seed = rand(0, 100);
    for (let j = 0; j < gh; j++) {
      for (let i = 0; i < gw; i++) {
        const x = (i + 0.5) * G, y = (j + 0.5) * G;
        const dx = Math.max(0, Math.min(x, W - x)), dy = Math.max(0, Math.min(y, H - y));
        const e = (dx * dy) / (dx + dy + 1e-3) / ec;
        const n = vnoise(x / 190, y / 190, seed) * 0.55 + vnoise(x / 80, y / 80, seed + 3) * 0.3 +
          vnoise(x / 31, y / 31, seed + 7) * 0.15 - 0.5;
        T[j * gw + i] = e + n * 0.34 * smooth(e / 0.1);
      }
    }
    return { gw, gh, T };
  }

  /* Grow the fern frost once. Coordinates are CSS px; arrival is growth time
     s in 0..1. Returns flat typed arrays plus the draw order by arrival. */
  function growFrost(W, H, red, Tat) {
    const minD = Math.min(W, H);
    // the feather scale grows with the screen, so a big display gets bigger
    // barbs rather than four times the strokes
    const sk = Math.max(1, minD / 800), wk = Math.sqrt(sk);
    const LIMIT = red ? 26000 : 64000;
    const GRAINS = red ? 1200 : 3200;
    const CAP = LIMIT + GRAINS * 3;
    const X0 = new Float32Array(CAP), Y0 = new Float32Array(CAP), X1 = new Float32Array(CAP), Y1 = new Float32Array(CAP);
    const Wd = new Float32Array(CAP), A = new Float32Array(CAP);
    let n = 0;
    const seg = (x0, y0, x1, y1, w, a) => { X0[n] = x0; Y0[n] = y0; X1[n] = x1; Y1[n] = y1; Wd[n] = w; A[n] = a; n++; };

    const CS = 3 * sk, cw = Math.ceil(W / CS) + 1, ch = Math.ceil(H / CS) + 1;
    const occ = new Int32Array(cw * ch);
    const cellOf = (x, y) => {
      const i = (x / CS) | 0, j = (y / CS) | 0;
      return i < 0 || j < 0 || i >= cw || j >= ch ? -1 : j * cw + i;
    };

    const heap = [];
    const hpush = (o) => {
      let i = heap.length;
      heap.push(o);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (heap[p].t <= o.t) break;
        heap[i] = heap[p]; i = p;
      }
      heap[i] = o;
    };
    const hpop = () => {
      const top = heap[0], end = heap.pop();
      if (heap.length) {
        let i = 0;
        const L = heap.length;
        for (;;) {
          const l = 2 * i + 1;
          if (l >= L) break;
          const r = l + 1, c = r < L && heap[r].t < heap[l].t ? r : l;
          if (heap[c].t >= end.t) break;
          heap[i] = heap[c]; i = c;
        }
        heap[i] = end;
      }
      return top;
    };

    const STEP = [4 * sk, 3 * sk, 2.4 * sk];
    const V = [minD * 0.62, minD * 0.34, minD * 0.22];        // tip speed per unit s, by depth
    let ids = 1;
    const tip = (x, y, ang, depth, cap, t, parent, w0) => hpush({
      x, y, ang, depth, cap, t, parent, w0, id: ids++, len: 0, k: 0,
      curv: depth === 0 ? rand(-0.004, 0.004) : rand(-0.002, 0.002),
      bias: depth === 0 ? rand(-0.3, 0.3) : 0
    });

    const sparks = [];
    const endTip = (a) => { if (a.depth < 2 && Math.random() < 0.3) sparks.push([a.x, a.y, a.t, rand(0, TAU), rand(1.2, 2.6)]); };

    // stems from the frame, longer and earlier towards the corners
    const corner = (x, y) => 1 - clamp(Math.min(Math.hypot(x, y), Math.hypot(W - x, y), Math.hypot(x, H - y), Math.hypot(W - x, H - y)) / (minD * 0.4), 0, 1);
    const seeds = [];
    const edge = (len, mk) => { for (let u = rand(8, 50); u < len - 4; u += rand(40, 100)) seeds.push(mk(u)); };
    edge(W, (u) => [u, rand(0, 3), Math.PI / 2]);
    edge(W, (u) => [u, H - rand(0, 3), -Math.PI / 2]);
    edge(H, (u) => [rand(0, 3), u, 0]);
    edge(H, (u) => [W - rand(0, 3), u, Math.PI]);
    for (const [x, y, ang] of seeds) {
      const c = corner(x, y);
      tip(x, y, ang + rand(-0.65, 0.65), 0, minD * rand(0.1, 0.38) * (1 + 0.6 * c),
        rand(0, 0.24) * (1 - 0.7 * c), -1, rand(1.3, 1.9));
    }
    [[2, 2, Math.PI / 4], [W - 2, 2, Math.PI * 0.75], [2, H - 2, -Math.PI / 4], [W - 2, H - 2, -Math.PI * 0.75]].forEach(([x, y, a]) => {
      tip(x, y, a + rand(-0.25, 0.1), 0, minD * rand(0.36, 0.52), rand(0, 0.04), -1, 2);
      tip(x, y, a + rand(0.1, 0.3), 0, minD * rand(0.3, 0.45), rand(0, 0.06), -1, 1.8);
    });
    // a few stellar crystals on scratches inside the pane, later and small
    for (let i = 0, m = red ? 2 : 6; i < m; i++) {
      const x = rand(0.1, 0.9) * W, y = rand(0.1, 0.9) * H, T = Tat(x, y);
      if (T < 0.3 || T > 0.78) continue;
      const cid = ids++, c0 = cellOf(x, y);
      if (c0 >= 0) occ[c0] = cid;
      const a0 = rand(0, TAU), cap = minD * rand(0.03, 0.07), t0 = rand(0.25, 0.7);
      for (let k = 0; k < 6; k++) tip(x, y, a0 + (k * Math.PI) / 3 + rand(-0.05, 0.05), 0, cap * rand(0.8, 1.15), t0, cid, 1.05);
    }

    while (heap.length && n < LIMIT) {
      const a = hpop();
      if (a.t > 1) break;                      // the queue is in time order
      const d = a.depth, st = STEP[d];
      if (d === 0) a.curv = clamp(a.curv + rand(-0.0012, 0.0012), -0.006, 0.006);
      a.ang += a.curv * st + rand(-1, 1) * (d === 0 ? 0.035 : 0.05);
      const nx = a.x + Math.cos(a.ang) * st, ny = a.y + Math.sin(a.ang) * st;
      if (nx < -3 || ny < -3 || nx > W + 3 || ny > H + 3 || Tat(nx, ny) > (d === 0 ? 0.88 : 0.95)) { endTip(a); continue; }
      const c1 = cellOf(nx, ny), cm = cellOf((a.x + nx) / 2, (a.y + ny) / 2);
      if (a.len > st * 1.5) {
        const o1 = c1 >= 0 ? occ[c1] : 0, om = cm >= 0 ? occ[cm] : 0;
        if ((o1 && o1 !== a.id && o1 !== a.parent) || (om && om !== a.id && om !== a.parent)) { endTip(a); continue; }
      }
      if (c1 >= 0) occ[c1] = a.id;
      if (cm >= 0) occ[cm] = a.id;
      const dts = st / V[d];
      seg(a.x, a.y, nx, ny, wk * a.w0 * Math.max(0.4, 1 - (a.len / a.cap) * 0.65), a.t + dts);
      a.x = nx; a.y = ny; a.len += st; a.t += dts; a.k++;
      if (a.len >= a.cap) { endTip(a); continue; }
      // barbs, alternating sides: every step on a stem, every other on a barb
      if (d < 2 && a.k > 1 && (d === 0 || a.k % 2 === 0)) {
        const side = (a.k >> (d === 0 ? 0 : 1)) & 1 ? 1 : -1;
        if (Math.random() < (d === 0 ? 0.86 + side * a.bias : 0.6)) {
          tip(nx, ny, a.ang + side * (Math.PI / 3) * rand(0.9, 1.1), d + 1,
            a.cap * (d === 0 ? rand(0.2, 0.38) : rand(0.3, 0.5)),
            a.t + rand(0, 0.015), a.id, a.w0 * (d === 0 ? 0.56 : 0.66));
        }
      }
      // now and then a stem splits in two
      if (d === 0 && a.len > 40 * sk && Math.random() < 0.005) {
        const sg = Math.random() < 0.5 ? 1 : -1;
        tip(nx, ny, a.ang + sg * rand(0.35, 0.6), 0, (a.cap - a.len) * rand(0.6, 0.9), a.t, a.id, a.w0 * 0.85);
        a.ang -= sg * rand(0.15, 0.3);
      }
      if (Math.random() < 0.012) sparks.push([nx, ny, a.t, rand(0, TAU), rand(0.9, 1.8)]);
      hpush(a);
    }

    // hoarfrost grains in the thick band: needles and tiny stars, arriving
    // with the thick front
    for (let tries = 0, g = 0; tries < GRAINS * 8 && g < GRAINS; tries++) {
      const x = Math.random() * W, y = Math.random() * H, T = Tat(x, y);
      if (T > 0.5 || Math.random() > Math.pow(1 - T / 0.5, 1.5)) continue;
      const arr = Math.max(0, (T - FT0) / FT1 + rand(-0.06, 0.02));
      if (arr > 1) continue;
      g++;
      const a0 = rand(0, Math.PI);
      if (Math.random() < 0.6) {
        const r = rand(1, 3.2);
        seg(x - Math.cos(a0) * r, y - Math.sin(a0) * r, x + Math.cos(a0) * r, y + Math.sin(a0) * r, rand(0.4, 0.7), arr);
      } else {
        const r = rand(1.2, 2.6);
        for (let k = 0; k < 3; k++) {
          const a = a0 + (k * Math.PI) / 3;
          seg(x - Math.cos(a) * r, y - Math.sin(a) * r, x + Math.cos(a) * r, y + Math.sin(a) * r, 0.42, arr);
        }
      }
    }

    const order = new Uint32Array(n);
    for (let i = 0; i < n; i++) order[i] = i;
    order.sort((i, j) => A[i] - A[j]);
    sparks.sort((p, q) => p[2] - q[2]);
    return { X0, Y0, X1, Y1, Wd, A, order, count: n, sparks };
  }

  /* The two frosted plates, at glass resolution: fog (light blur, cooled)
     and thick frost (heavy blur, whitened, grainy, packed at the frame). */
  function frostPlates(snap, w, h) {
    const light = mkCanvas(w, h), heavy = mkCanvas(w, h);
    const lg = light.getContext('2d'), hg = heavy.getContext('2d');
    if (snap) {
      lg.drawImage(snap, 0, 0, w, h);                     // under the blur, so the borders do not go see-through
      lg.filter = 'blur(2.2px) saturate(0.72) brightness(1.04)';
      lg.drawImage(snap, 0, 0, w, h);
      lg.filter = 'none';
      lg.fillStyle = 'rgba(206,224,246,0.2)';
      lg.fillRect(0, 0, w, h);
      hg.fillStyle = 'rgb(226,235,246)';
      hg.fillRect(0, 0, w, h);
      hg.filter = 'blur(10px) saturate(0.45) brightness(1.08)';
      hg.globalAlpha = 0.55;
      hg.drawImage(snap, 0, 0, w, h);
      hg.globalAlpha = 1;
      hg.filter = 'none';
    } else {
      lg.fillStyle = 'rgba(224,235,249,0.34)';
      lg.fillRect(0, 0, w, h);
      hg.fillStyle = 'rgba(234,241,250,0.84)';
      hg.fillRect(0, 0, w, h);
    }
    // frost packs densest against the frame
    const e = Math.min(w, h) * 0.08;
    const band = (x0, y0, x1, y1, rx, ry, rw, rh) => {
      const gr = hg.createLinearGradient(x0, y0, x1, y1);
      gr.addColorStop(0, 'rgba(246,250,255,0.75)');
      gr.addColorStop(1, 'rgba(246,250,255,0)');
      hg.fillStyle = gr;
      hg.fillRect(rx, ry, rw, rh);
    };
    band(0, 0, 0, e, 0, 0, w, e);
    band(0, h, 0, h - e, 0, h - e, w, e);
    band(0, 0, e, 0, 0, 0, e, h);
    band(w, 0, w - e, 0, w - e, 0, e, h);
    // texture: micro-droplets in the fog, needle grain in the thick frost
    const speckle = (g, count, rMax, lite, dark) => {
      const pl = new Path2D(), pd = new Path2D();
      for (let i = 0; i < count; i++) {
        const x = Math.random() * w, y = Math.random() * h, r = Math.random() * rMax + 0.25;
        const p = Math.random() < 0.7 ? pl : pd;
        p.moveTo(x + r, y); p.arc(x, y, r, 0, TAU);
      }
      g.fillStyle = lite; g.fill(pl);
      g.fillStyle = dark; g.fill(pd);
    };
    speckle(lg, (w * h) / 60, 0.55, 'rgba(255,255,255,0.22)', 'rgba(60,90,130,0.06)');
    hg.lineCap = 'round';
    const nl = new Path2D(), nd = new Path2D();
    for (let i = 0, m = (w * h) / 45; i < m; i++) {
      const x = Math.random() * w, y = Math.random() * h, a = Math.random() * Math.PI, r = Math.random() * 1.6 + 0.3;
      const p = Math.random() < 0.72 ? nl : nd;
      p.moveTo(x - Math.cos(a) * r, y - Math.sin(a) * r); p.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    hg.lineWidth = 0.6;
    hg.strokeStyle = 'rgba(255,255,255,0.5)'; hg.stroke(nl);
    hg.strokeStyle = 'rgba(70,100,140,0.14)'; hg.stroke(nd);
    return { light, heavy };
  }

  /* A water bead: a tiny inverted lens, dark rim where light is bent away,
     a specular point top-left and a caustic bottom-right. */
  function beadSprite() {
    const S = 48, m = S / 2, r = m - 2;
    const c = mkCanvas(S, S), g = c.getContext('2d');
    const body = g.createRadialGradient(m - 3, m - 4, 1, m, m, r);
    body.addColorStop(0, 'rgba(255,255,255,0.28)');
    body.addColorStop(0.55, 'rgba(214,230,248,0.1)');
    body.addColorStop(0.86, 'rgba(36,64,102,0.36)');
    body.addColorStop(1, 'rgba(36,64,102,0)');
    g.fillStyle = body;
    g.beginPath(); g.arc(m, m, r, 0, TAU); g.fill();
    const hl = g.createRadialGradient(m - 7, m - 8, 0, m - 7, m - 8, 5.5);
    hl.addColorStop(0, 'rgba(255,255,255,0.95)');
    hl.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = hl; g.fillRect(0, 0, S, S);
    const cs = g.createRadialGradient(m + 3, m + 10, 0, m + 3, m + 10, 8);
    cs.addColorStop(0, 'rgba(255,255,255,0.42)');
    cs.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = cs; g.fillRect(0, 0, S, S);
    return c;
  }

  /* A glint on an ice facet: a soft core with a thin four-point flare. */
  function glintSprite() {
    const S = 40, m = S / 2;
    const c = mkCanvas(S, S), g = c.getContext('2d');
    const core = g.createRadialGradient(m, m, 0, m, m, 6);
    core.addColorStop(0, 'rgba(255,255,255,1)');
    core.addColorStop(0.4, 'rgba(240,248,255,0.55)');
    core.addColorStop(1, 'rgba(240,248,255,0)');
    g.fillStyle = core; g.fillRect(0, 0, S, S);
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const gr = g.createLinearGradient(m - dx * m, m - dy * m, m + dx * m, m + dy * m);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(0.5, 'rgba(255,255,255,0.9)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = gr;
      if (dx) g.fillRect(0, m - 0.5, S, 1); else g.fillRect(m - 0.5, 0, 1, S);
    }
    return c;
  }

  /* Mean luminance of the snapshot (or the page background). */
  function meanLum(snap) {
    if (snap) {
      try {
        const c = mkCanvas(16, 9), g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(snap, 0, 0, 16, 9);
        const d = g.getImageData(0, 0, 16, 9).data;
        let s = 0;
        for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        return s / (d.length / 4) / 255;
      } catch (err) { /* fall through */ }
    }
    return pageLuminance();
  }

  function snowstorm(stage, css, ctx) {
    const W = window.innerWidth, H = window.innerHeight;
    const total = ctx.duration, red = ctx.reduced;
    const thawMs = clamp(total * 0.2, 750, 3600);
    const THAW = total - thawMs;
    const FADE = Math.min(500, thawMs * 0.4);
    ctx.sound('wind', { duration: total, fadeIn: Math.min(1800, total * 0.3), fadeOut: thawMs });
    const snap = ctx.snapshot;
    if (snap) lockScroll();                    // the glass shows the snapshot: keep it registered

    /* ---- fields ------------------------------------------------------------ */
    const G = clamp(Math.round(Math.min(W, H) / 170), 5, 12);
    const { gw, gh, T: Tn } = coldField(W, H, G);
    const cells = gw * gh;
    const cellAt = (x, y) => clamp((y / G) | 0, 0, gh - 1) * gw + clamp((x / G) | 0, 0, gw - 1);
    const Tat = (x, y) => Tn[cellAt(x, y)];
    const halo = new Float32Array(cells);      // milky haze left by grown fronds
    const wipe = new Float32Array(cells);      // 1 = just wiped, decays as it fogs back
    const remain = new Float32Array(cells).fill(1);
    const fr = growFrost(W, H, red, Tat);

    /* ---- layers: frosted glass (half res), crystals (device px), beads ----- */
    const Q = 0.5;
    const glassCv = el('canvas');
    glassCv.width = Math.max(1, Math.round(W * Q)); glassCv.height = Math.max(1, Math.round(H * Q));
    glassCv.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;';
    let bd = null;
    if (!snap) {
      // no snapshot: let the compositor blur the live page under the fog
      bd = el('div', '', 'position:absolute;inset:0;-webkit-backdrop-filter:blur(5px) saturate(.7);backdrop-filter:blur(5px) saturate(.7);');
      stage.appendChild(bd);
    }
    stage.appendChild(glassCv);
    const gg = glassCv.getContext('2d');
    const GWc = glassCv.width, GHc = glassCv.height;
    const scratch = mkCanvas(GWc, GHc), sc = scratch.getContext('2d');
    const plates = frostPlates(snap, GWc, GHc);
    const maskOf = () => {
      const c = mkCanvas(gw, gh), g = c.getContext('2d');
      const img = g.createImageData(gw, gh);
      for (let i = 0; i < img.data.length; i += 4) { img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; }
      return { c, g, img, d: img.data };
    };
    const mF = maskOf(), mT = maskOf(), mM = maskOf();
    const MW = gw * G * Q, MH = gh * G * Q;   // mask cells land exactly on the grid

    const cr = canvasLayer(stage);
    const cg = cr.g;
    cg.lineCap = 'round';
    const fxL = canvasLayer(stage);
    const fg = fxL.g;

    // crystal shading: a refraction shadow under a bright core, a little
    // stronger on bright pages where white alone would vanish
    const lum = meanLum(snap);
    const shadowCol = `rgba(28,56,96,${(0.2 + 0.2 * clamp((lum - 0.3) / 0.6, 0, 1)).toFixed(3)})`;
    const bead = beadSprite();
    const glint = glintSprite();

    /* ---- crystals, drawn as they arrive ------------------------------------ */
    const { X0, Y0, X1, Y1, Wd, A, order, count, sparks } = fr;
    const NB = 8;
    let cur = 0;
    const growTo = (sNow) => {
      if (cur >= count) return;
      const P = [];
      while (cur < count) {
        const i = order[cur];
        if (A[i] > sNow) break;
        cur++;
        const c = cellAt((X0[i] + X1[i]) * 0.5, (Y0[i] + Y1[i]) * 0.5);
        if (wipe[c] > 0.25) continue;          // a wiped track stays clear of fronds
        halo[c] = Math.min(1, halo[c] + 0.035 * Wd[i]);
        const b = Math.min(NB - 1, Math.round(Wd[i] * 3));
        const p = P[b] || (P[b] = new Path2D());
        p.moveTo(X0[i], Y0[i]); p.lineTo(X1[i], Y1[i]);
      }
      cg.save();
      cg.translate(0.6, 0.8);
      cg.strokeStyle = shadowCol;
      P.forEach((p, b) => { if (p) { cg.lineWidth = b / 3 + 0.9; cg.stroke(p); } });
      cg.restore();
      cg.strokeStyle = 'rgba(232,243,255,0.15)';
      P.forEach((p, b) => { if (p) { cg.lineWidth = (b / 3) * 2.6 + 1.2; cg.stroke(p); } });
      cg.strokeStyle = 'rgba(255,255,255,0.93)';
      P.forEach((p, b) => { if (p) { cg.lineWidth = Math.max(0.45, b / 3); cg.stroke(p); } });
    };

    /* ---- the wipe ---------------------------------------------------------- */
    const R = 24;
    let wipeLive = false, travel = 0, last = null;
    const mouse = { x: W / 2, y: H / 2 };
    const beads = [];
    const markWipe = (x0, y0, x1, y1, rad, v) => {
      const i0 = clamp(Math.floor((Math.min(x0, x1) - rad) / G), 0, gw - 1), i1 = clamp(Math.ceil((Math.max(x0, x1) + rad) / G), 0, gw - 1);
      const j0 = clamp(Math.floor((Math.min(y0, y1) - rad) / G), 0, gh - 1), j1 = clamp(Math.ceil((Math.max(y0, y1) + rad) / G), 0, gh - 1);
      const vx = x1 - x0, vy = y1 - y0, ll = vx * vx + vy * vy || 1;
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const px = (i + 0.5) * G, py = (j + 0.5) * G;
          const u = clamp(((px - x0) * vx + (py - y0) * vy) / ll, 0, 1);
          const d = Math.hypot(px - x0 - vx * u, py - y0 - vy * u);
          const k = v * (1 - smooth((d - rad * 0.6) / (rad * 0.6)));
          const c = j * gw + i;
          if (k > wipe[c]) wipe[c] = k;
        }
      }
      wipeLive = true;
    };
    const erase = (path, width, alpha) => {
      cg.save();
      cg.globalCompositeOperation = 'destination-out';
      cg.strokeStyle = `rgba(0,0,0,${alpha})`;
      cg.lineWidth = width;
      cg.stroke(path);
      cg.restore();
    };
    const spawnBead = (x, y, r, slide) => {
      if (beads.length >= 70) return;
      beads.push({ x, y, r, vy: 0, stick: slide ? 0 : rand(0.3, 1.4), run: 0, life: rand(4, 7), a: 0 });
    };
    let frozen = true;
    listen(window, 'pointermove', (e) => {
      const x = e.clientX, y = e.clientY;
      mouse.x = x; mouse.y = y;
      if (!frozen) return;
      const near = last && Math.hypot(x - last[0], y - last[1]) < 160;
      const x0 = near ? last[0] : x, y0 = near ? last[1] : y;
      last = [x, y];
      const p = new Path2D();
      p.moveTo(x0, y0); p.lineTo(x + 0.01, y);
      erase(p, R * 2 + 10, 0.35);                // soft fingertip edge
      erase(p, R * 2 - 8, 0.96);
      markWipe(x0, y0, x, y, R, 1);
      // the wiped water gathers into beads along the lower lip of the streak
      travel += Math.hypot(x - x0, y - y0);
      while (travel > 46) {
        travel -= 46;
        if (Math.random() < 0.55) spawnBead(x + rand(-R, R) * 0.8, y + R * rand(0.55, 0.85), rand(1.6, 3.2), false);
      }
    }, { passive: true });

    /* ---- frame ------------------------------------------------------------- */
    const compose = (cold) => {
      gg.globalCompositeOperation = 'source-over';
      gg.clearRect(0, 0, GWc, GHc);
      gg.drawImage(plates.light, 0, 0);
      gg.globalCompositeOperation = 'destination-in';
      gg.drawImage(mF.c, 0, 0, gw, gh, 0, 0, MW, MH);
      sc.globalCompositeOperation = 'source-over';
      sc.clearRect(0, 0, GWc, GHc);
      sc.drawImage(plates.heavy, 0, 0);
      sc.globalCompositeOperation = 'destination-in';
      sc.drawImage(mT.c, 0, 0, gw, gh, 0, 0, MW, MH);
      gg.globalCompositeOperation = 'source-over';
      gg.drawImage(scratch, 0, 0);
      if (cold > 0.01) {                          // the whole pane runs a touch cold
        gg.fillStyle = `rgba(176,204,238,${(0.06 * cold).toFixed(3)})`;
        gg.fillRect(0, 0, GWc, GHc);
      }
    };

    const GL = red ? 0.985 : 0.96;              // glint threshold: fewer, calmer with reduced motion
    let bdKey = '';
    loop((dt, t) => {
      if (t >= total) return false;
      const s = dt / 1000;
      const thawing = t >= THAW;
      const sNow = thawing ? 1 : Math.pow(t / THAW, 0.62);
      const m = thawing ? clamp((t - THAW) / (thawMs * 0.85), 0, 1) : 0;
      frozen = !thawing;
      const cold = smooth(t / (THAW * 0.4)) * (1 - m);

      if (!thawing) growTo(sNow);

      // wiped glass fogs back over: clear for ~2 s, then refogs over ~2.5 s
      if (wipeLive) {
        let any = false;
        const k = s / 4.5;
        for (let c = 0; c < cells; c++) {
          if (wipe[c] > 0) { wipe[c] = Math.max(0, wipe[c] - k); any = true; }
        }
        wipeLive = any;
      }

      // the masks
      const Ft = FT0 + FT1 * sNow, Ff = FF0 + FF1 * sNow;
      const DF = mF.d, DT = mT.d, DM = mM.d;
      for (let c = 0, q = 3; c < cells; c++, q += 4) {
        const T = Tn[c];
        let th = smooth((Ft - T) / 0.09);
        let fo = smooth((Ff - T) / 0.14) * 0.8;
        const h = halo[c] * 0.8;
        if (h > fo) fo = h;
        if (th > fo) fo = th;
        const w = wipe[c];
        if (w > 0) { const k = 1 - 0.97 * smooth(w / 0.5); fo *= k; th *= k; }
        if (thawing) {
          // thin frost in the middle melts first, the thick frame last
          const Tc = T < 0 ? 0 : T > 1 ? 1 : T;
          const rem = 1 - smooth((m * 1.2 - (1 - Tc) * 0.9) / 0.2);
          if (rem < remain[c]) remain[c] = rem;
          fo *= remain[c]; th *= remain[c];
          DM[q] = (1 - remain[c]) * 255;
        }
        DF[q] = fo * 255;
        DT[q] = th * 255;
      }
      mF.g.putImageData(mF.img, 0, 0);
      mT.g.putImageData(mT.img, 0, 0);
      compose(cold);

      if (bd) {
        const a = (1 - Ff) * 92, key = a.toFixed(0) + '|' + m.toFixed(2);
        if (key !== bdKey) {
          bdKey = key;
          const mk = `radial-gradient(ellipse farthest-corner at 50% 50%,transparent ${a.toFixed(1)}%,#000 ${(a + 26).toFixed(1)}%)`;
          bd.style.webkitMaskImage = mk; bd.style.maskImage = mk;
          bd.style.opacity = String(1 - smooth(m / 0.8));
        }
      }

      // the crystals melt through the same mask
      if (thawing) {
        mM.g.putImageData(mM.img, 0, 0);
        cg.save();
        cg.globalCompositeOperation = 'destination-out';
        cg.globalAlpha = clamp(dt / 160, 0, 1) * 0.6;
        cg.drawImage(mM.c, 0, 0, gw, gh, 0, 0, gw * G, gh * G);
        cg.restore();
        // meltwater beads where the frost is going
        const tries = Math.round((W * H) / 400000 * s * 60) + 1;
        for (let i = 0; i < tries; i++) {
          const x = Math.random() * W, y = Math.random() * H * 0.9, c = cellAt(x, y);
          if (remain[c] > 0.2 && remain[c] < 0.8 && Tn[c] < Ff && Math.random() < 0.4) spawnBead(x, y, rand(1.3, 2.8), Math.random() < 0.5);
        }
      }

      // beads: stick, slip, stick; each run cuts a clear track
      fg.clearRect(0, 0, W, H);
      if (beads.length) {
        const track = new Path2D();
        let hasTrack = false;
        for (let i = beads.length - 1; i >= 0; i--) {
          const b = beads[i];
          b.life -= s;
          b.a = Math.min(1, b.a + s * 6) * clamp(b.life / 0.8, 0, 1);
          if (b.stick > 0) {
            b.stick -= s;
            if (b.stick <= 0) { b.vy = rand(45, 120) * (b.r / 2.4); b.run = rand(10, 60); }
          } else {
            const dy = b.vy * s;
            const ox = b.x, oy = b.y;
            b.y += dy;
            b.x += Math.sin(b.y * 0.09 + b.r) * 0.12;
            b.run -= dy;
            track.moveTo(ox, oy); track.lineTo(b.x, b.y);
            hasTrack = true;
            markWipe(ox, oy, b.x, b.y, b.r * 1.6, 0.8);
            if (b.run <= 0) b.stick = rand(0.25, 1.4);
          }
          if (b.life <= 0 || b.y > H + 10) { beads.splice(i, 1); continue; }
          const sl = b.stick > 0 ? 1 : 1.25;
          fg.globalAlpha = b.a * 0.9;
          fg.drawImage(bead, b.x - b.r, b.y - b.r * sl, b.r * 2, b.r * 2 * sl);
        }
        fg.globalAlpha = 1;
        if (hasTrack) erase(track, 3.2, 0.9);
      }

      // glints: a few facets catch the light; moving the pointer moves the
      // light, so the sparkle travels across the ice
      {
        for (let i = 0; i < sparks.length; i++) {
          const p = sparks[i];
          if (p[2] > sNow - 0.02) break;
          const c = cellAt(p[0], p[1]);
          if (wipe[c] > 0.15 || remain[c] < 0.6) continue;
          const v = Math.sin(p[3] + t * 0.0011 * p[4] + (p[0] - mouse.x) * 0.011 + (p[1] - mouse.y) * 0.008);
          if (v < GL) continue;
          const k = (v - GL) / (1 - GL);
          const sz = (5 + 9 * k) * (p[4] / 1.8);
          fg.globalAlpha = k * 0.85 * (1 - m);
          fg.drawImage(glint, p[0] - sz, p[1] - sz, sz * 2, sz * 2);
        }
        fg.globalAlpha = 1;
      }

      stage.style.opacity = String(1 - smooth((t - (total - FADE)) / FADE));
      return true;
    });

    return total;
  }

  sfx.register('snowstorm', snowstorm);
})();
