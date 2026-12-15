/* Screenick effect module — registers into the runtime in content.js. */
(() => {
  const sfx = window.__screenick;
  if (!sfx || !sfx.kit) return;
  const { R, clamp, div, later, loop, canvasLayer, pageLuminance, gl, lockScroll } = sfx.kit;

  /* ========================================================================
   * SCREEN CRACK: what a real cracked cover glass looks like.
   *
   *    Real broken glass is mostly hard to see. What you actually notice:
   *      - a small crushed spot at the impact: frosted powder, micro-cracks,
   *        a few chipped flakes;
   *      - radial cracks running outward, gently curved, forking at 20-45
   *        degrees, and stopping dead where they meet another crack (a crack
   *        front cannot cross a free surface);
   *      - concentric "spiderweb" arcs between neighbouring radials, dense at
   *        the impact and thinning out with distance;
   *      - every crack is a hairline that catches light: a bright line on
   *        the flank that faces the light, a faint dark line on the other,
   *        and whole stretches nearly invisible where the crack runs parallel
   *        to the light;
   *      - the page shifts by a pixel or so across each crack, because each
   *        laminated shard tilts very slightly.
   *    Restraint is the point: no LCD ink, no rainbow fringes, no big
   *    displacement. Precise hairlines and light are what sell it.
   *
   *    GEOGRAPHY is procedural and seeded per run. Cracks are grown as random
   *    walkers through a spatial hash so they terminate on other cracks.
   *
   *    RENDERING. Hairlines are drawn on a 2D canvas at device pixel ratio,
   *    progressively, as the crack front races out (~150-300ms). With a page
   *    snapshot and WebGL, a shader underneath redraws the page with a per-
   *    shard sub-2px offset (shards labelled by flood fill) and a blurred,
   *    fragmented crush zone. Without them the same canvas sits over the
   *    live page.
   * ====================================================================== */

  /* ---- seeded randomness -------------------------------------------------- */
  function rng(seed) {
    let a = seed >>> 0;
    const next = () => {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    next.r = (lo, hi) => lo + next() * (hi - lo);
    next.i = (lo, hi) => Math.floor(lo + next() * (hi - lo + 1));
    next.g = () => (next() + next() + next() - 1.5) * 1.15;   // ~N(0,1)
    return next;
  }
  // smooth 1D noise along a crack, 0..1
  const hash = (a, b) => { const x = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return x - Math.floor(x); };
  const noise1 = (id, s) => {
    const k = Math.floor(s), f = s - k, u = f * f * (3 - 2 * f);
    return hash(id, k) * (1 - u) + hash(id, k + 1) * u;
  };
  const angDiff = (a, b) => { let d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; };

  /* ---- spatial hash of crack segments: lets a growing crack stop on another */
  function makeGrid(W) {
    const C = 16, cols = Math.ceil((W + 64) / C) + 8;
    const map = new Map();
    const key = (cx, cy) => (cy + 4) * cols + (cx + 4);
    const cells = (ax, ay, bx, by, fn) => {
      const x0 = Math.floor(Math.min(ax, bx) / C), x1 = Math.floor(Math.max(ax, bx) / C);
      const y0 = Math.floor(Math.min(ay, by) / C), y1 = Math.floor(Math.max(ay, by) / C);
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) fn(key(cx, cy));
    };
    return {
      add(ax, ay, bx, by, id, i) {
        const sg = { ax, ay, bx, by, id, i };
        cells(ax, ay, bx, by, (k) => { let l = map.get(k); if (!l) map.set(k, (l = [])); l.push(sg); });
      },
      // first intersection of a->b with an existing segment, or null
      hit(ax, ay, bx, by, id, i, parent) {
        let best = 2;
        const rx = bx - ax, ry = by - ay;
        cells(ax, ay, bx, by, (k) => {
          const l = map.get(k);
          if (!l) return;
          for (let n = 0; n < l.length; n++) {
            const q = l[n];
            if (q.id === id && q.i >= i - 2) continue;
            if (i < 2 && q.id === parent) continue;
            const sx = q.bx - q.ax, sy = q.by - q.ay;
            const den = rx * sy - ry * sx;
            if (Math.abs(den) < 1e-9) continue;
            const qx = q.ax - ax, qy = q.ay - ay;
            const t = (qx * sy - qy * sx) / den, u = (qx * ry - qy * rx) / den;
            if (t > 1e-4 && t <= 1 && u >= 0 && u <= 1 && t < best) best = t;
          }
        });
        return best <= 1 ? [ax + rx * best, ay + ry * best] : null;
      }
    };
  }

  /* ---- one impact: crush zone, radials + forks, spiderweb arcs ------------ */
  function growImpact(rnd, grid, W, H, ox, oy, scale, idBase) {
    const reach = Math.max(Math.hypot(ox, oy), Math.hypot(W - ox, oy), Math.hypot(ox, H - oy), Math.hypot(W - ox, H - oy));
    const rc = rnd.r(5, 9) * Math.sqrt(scale);            // crushed core radius
    const cracks = [];
    const queue = [];

    // If the impact is near an edge, cracks into the bezel are pointless:
    // spread the radials over the on-screen half-plane only.
    const toC = Math.atan2(H / 2 - oy, W / 2 - ox);
    const edgeD = Math.min(ox, oy, W - ox, H - oy);
    const span = edgeD < 90 ? Math.PI * 1.25 : Math.PI * 2;
    const a0 = span < 6 ? toC - span / 2 : rnd.r(0, 6.283);
    const n = Math.round(rnd.i(9, 15) * (span < 6 ? 0.75 : 1) * (scale < 1 ? 0.75 : 1));
    for (let k = 0; k < n; k++) {
      const a = a0 + (k + 0.5 + rnd.r(-0.4, 0.4)) * span / n;
      queue.push({
        x: ox + Math.cos(a) * rc, y: oy + Math.sin(a) * rc, h: a, s: rc, depth: 0, parent: -1,
        kind: 0, a0: a, len: reach * scale * rnd.r(0.3, 1.15)
      });
    }

    const grow = (w) => {
      const id = idBase + cracks.length;
      const c = { id, kind: w.kind, a0: w.a0, pts: [[w.x, w.y, w.s]] };
      cracks.push(c);
      let x = w.x, y = w.y, h = w.h, s = w.s, L = 0;
      let curv = rnd.r(-1, 1) * 0.0012;
      for (let i = 0; L < w.len && i < 900; i++) {
        const d = Math.hypot(x - ox, y - oy);
        const step = clamp(2.5 + d * 0.01, 2.5, 10);
        curv = clamp(curv + (rnd() - 0.5) * 0.0005, -0.0018, 0.0018);
        h += curv * step + rnd.g() * 0.02 * Math.sqrt(step / 5);
        if (rnd() < 0.01 * step / 5) h += rnd.r(-0.22, 0.22);     // a sudden kink
        if (w.steer) h = w.steer(x, y, h);
        let nx = x + Math.cos(h) * step, ny = y + Math.sin(h) * step;
        // radials leave the crush zone together; don't let them stop each other
        const hit = (w.kind === 0 && d < rc * 2.5) ? null : grid.hit(x, y, nx, ny, id, i, w.parent);
        if (hit) { nx = hit[0]; ny = hit[1]; }
        grid.add(x, y, nx, ny, id, i);
        const dl = Math.hypot(nx - x, ny - y);
        s += dl; L += dl;
        c.pts.push([nx, ny, s]);
        if (hit || nx < -8 || ny < -8 || nx > W + 8 || ny > H + 8) break;
        x = nx; y = ny;
        // fork: likelier near the impact, where the front runs fastest
        if (w.depth < 3 && i > 2 && w.kind !== 2) {
          const pb = (0.004 * Math.exp(-d / (reach * 0.2)) + 0.0007) * step * (w.depth ? 0.55 : 1);
          if (rnd() < pb) {
            const sg = rnd() < 0.5 ? -1 : 1, ang = rnd.r(0.35, 0.78);   // 20-45 degrees
            queue.push({ x, y, h: h + sg * ang, s, depth: w.depth + 1, parent: id, kind: 1, len: (w.len - L) * rnd.r(0.2, 0.75) });
            h -= sg * ang * 0.25;                                       // the parent deflects a little
          }
        }
      }
    };
    while (queue.length) grow(queue.shift());

    // spiderweb arcs between angularly neighbouring radials, dense near the core
    const radials = cracks.filter((c) => c.kind === 0).sort((p, q) => p.a0 - q.a0);
    const full = span > 6;
    const rings = [];
    for (let r = rc * rnd.r(2.2, 3); r < reach * scale * 0.55; r *= rnd.r(1.3, 1.6)) rings.push(r);
    rings.forEach((r, k) => {
      const p = 0.92 * Math.exp(-k * 0.32) + 0.04;
      for (let i = 0; i < radials.length; i++) {
        if (!full && i === radials.length - 1) break;
        if (rnd() > p) continue;
        const A = radials[i], B = radials[(i + 1) % radials.length];
        const gap = Math.abs(angDiff(B.a0, A.a0)) || 0.5;
        const rT = r * rnd.r(0.85, 1.15);
        if (gap * rT > 380 || gap > 1.4) continue;
        const j = A.pts.findIndex((q) => Math.hypot(q[0] - ox, q[1] - oy) >= rT);
        if (j < 1) continue;
        const P = A.pts[j];
                const k2 = B.pts.findIndex((q) => Math.hypot(q[0] - ox, q[1] - oy) >= rT * rnd.r(0.9, 1.1));
        if (k2 < 1) continue;
        const Q = B.pts[k2];
        queue.push({
          x: P[0], y: P[1], s: P[2], h: Math.atan2(Q[1] - P[1], Q[0] - P[0]) + rnd.r(-0.1, 0.1), depth: 3, parent: A.id, kind: 2,
          len: gap * rT * 1.5 + 15,
          steer: (x, y, h) => {
            // concentric cracks run in near-straight chords and end on a radial
            return h + angDiff(Math.atan2(Q[1] - y, Q[0] - x), h) * 0.35;
          }
        });
      }
    });
    while (queue.length) grow(queue.shift());

    let smax = 0;
    cracks.forEach((c) => { smax = Math.max(smax, c.pts[c.pts.length - 1][2]); });
    return { ox, oy, rc, reach: reach * scale, cracks, smax };
  }

  /* ---- turn geometry into sorted draw ops -------------------------------- */
  function buildOps(rnd, imp, L, lumAt) {
    const ops = [];
    const { ox, oy, rc, reach } = imp;
    const kB = (x, y) => 1.15 - 0.5 * lumAt(x, y);        // highlights carry dark content
    const kD = (x, y) => 0.3 + 1.1 * lumAt(x, y);         // dark flank carries light content

    // crush zone first (s = 0)
    const crush = { k: 2, s: 0, frost: [], micro: [], dust: [] };
    for (let i = 0; i < 6; i++) {
      crush.frost.push([ox + rnd.g() * rc * 0.25, oy + rnd.g() * rc * 0.25, rc * rnd.r(0.7, 1.25)]);
    }
    // a tight mesh, not a starburst: mostly tangential links between short
    // radial ticks, cells growing with distance from the centre
    for (let i = 0, m = Math.round(55 * rc / 7); i < m; i++) {
      const a = rnd.r(0, 6.283), rho = rc * (0.3 + 1.9 * Math.pow(rnd(), 1.3));
      const dir = a + (rnd() < 0.6 ? Math.PI / 2 : 0) + rnd.r(-0.35, 0.35);
      const l = (1.2 + rho / rc * 1.6) * rnd.r(0.35, 0.65);
      const x = ox + Math.cos(a) * rho, y = oy + Math.sin(a) * rho;
      const dx = Math.cos(dir) * l, dy = Math.sin(dir) * l;
      crush.micro.push([x - dx, y - dy, x + dx, y + dy,
        rnd.r(0.25, 0.7) * kB(x, y), rnd.r(0.25, 0.55) * kD(x, y)]);
    }
    for (let i = 0; i < 110; i++) {
      const a = rnd.r(0, 6.283), rho = Math.abs(rnd.g()) * rc * 0.9;
      crush.dust.push([ox + Math.cos(a) * rho, oy + Math.sin(a) * rho, rnd.r(0.4, 1.1), rnd() < 0.7, rnd.r(0.25, 0.7)]);
    }
    ops.push(crush);

    imp.cracks.forEach((c) => {
      const pts = c.pts;
      const N = pts.length;
      if (N < 2) return;
      const Ltot = pts[N - 1][2] - pts[0][2];
      const nScale = rnd.r(25, 70);
      const aBase = c.kind === 2 ? rnd.r(0.55, 0.95) : c.kind === 1 ? rnd.r(0.6, 1) : rnd.r(0.75, 1);
      for (let j = 1; j < N; j++) {
        const a = pts[j - 1], b = pts[j];
        let ux = b[0] - a[0], uy = b[1] - a[1];
        const len = Math.hypot(ux, uy);
        if (len < 0.05) continue;
        ux /= len; uy /= len;
        let nx = -uy, ny = ux;
        let f = nx * L[0] + ny * L[1];
        if (f < 0) { nx = -nx; ny = -ny; f = -f; }          // n points at the light
        const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
        const d = Math.hypot(mx - ox, my - oy);
        const near = Math.exp(-d / (reach * 0.12));
        const along = a[2] - pts[0][2];
        const tip = clamp((Ltot - along) / 45, 0.3, 1);
        // visibility wanders along the crack; some stretches nearly vanish
        const v = noise1(c.id, a[2] / nScale);
        const m = (0.3 + 0.7 * clamp((v - 0.2) / 0.55, 0, 1)) * tip * aBase * (0.75 + 0.25 * Math.exp(-d / (reach * 0.35)));
        const glint = Math.pow(f, 1.6);
        // a sharp specular glint where the fracture face meets the light
        const spark = Math.pow(clamp((noise1(c.id + 0.5, a[2] / 9) - 0.6) / 0.4, 0, 1), 2) * glint;
        const ab = clamp((0.18 + 0.82 * glint) * m * kB(mx, my) + spark * 0.8, 0, 1);
        const ad = (0.42 + 0.33 * (1 - glint)) * m * kD(mx, my);
        if (ab < 0.015 && ad < 0.015) continue;
        const w = (0.75 + 0.75 * near) * (0.75 + 0.25 * tip) * (c.kind === 2 ? 0.85 : 1);
        const op = {
          k: 0, s: a[2], ax: a[0], ay: a[1], bx: b[0], by: b[1], nx, ny, w,
          sb: `rgba(255,255,255,${clamp(ab, 0, 1).toFixed(3)})`,
          sd: `rgba(14,16,20,${clamp(ad, 0, 1).toFixed(3)})`
        };
        ops.push(op);
        // chipped flakes along cracks near the impact
        if (d < rc * 10 && rnd() < 0.28 * (1 - d / (rc * 10))) {
          const sz = rnd.r(1.2, 4.2) * (1 - d / (rc * 13));
          const side = rnd() < 0.5 ? 1 : -1;
          const t = rnd();
          const px = a[0] + (b[0] - a[0]) * t, py = a[1] + (b[1] - a[1]) * t;
          const poly = [
            [px - ux * sz * 0.6, py - uy * sz * 0.6],
            [px + ux * sz * 0.6, py + uy * sz * 0.6],
            [px + ux * sz * rnd.r(-0.1, 0.4) + nx * side * sz * rnd.r(0.5, 1), py + uy * sz * rnd.r(-0.1, 0.4) + ny * side * sz * rnd.r(0.5, 1)],
            [px - ux * sz * rnd.r(0.1, 0.5) + nx * side * sz * rnd.r(0.3, 0.8), py - uy * sz * rnd.r(0.1, 0.5) + ny * side * sz * rnd.r(0.3, 0.8)]
          ];
          ops.push({ k: 1, s: a[2] + 0.1, poly, lit: side > 0, fa: rnd.r(0.12, 0.3) * kB(px, py), ea: rnd.r(0.35, 0.7) });
        }
      }
    });
    ops.sort((p, q) => p.s - q.s);
    return ops;
  }

  function drawOp(g, o) {
    if (o.k === 0) {
      const ob = o.w * 0.42, od = o.w * 0.48;
      g.lineWidth = o.w * 0.95; g.strokeStyle = o.sd;
      g.beginPath(); g.moveTo(o.ax - o.nx * od, o.ay - o.ny * od); g.lineTo(o.bx - o.nx * od, o.by - o.ny * od); g.stroke();
      g.lineWidth = o.w * 0.8; g.strokeStyle = o.sb;
      g.beginPath(); g.moveTo(o.ax + o.nx * ob, o.ay + o.ny * ob); g.lineTo(o.bx + o.nx * ob, o.by + o.ny * ob); g.stroke();
    } else if (o.k === 1) {
      const P = o.poly;
      g.beginPath(); g.moveTo(P[0][0], P[0][1]);
      for (let i = 1; i < P.length; i++) g.lineTo(P[i][0], P[i][1]);
      g.closePath();
      g.fillStyle = `rgba(236,240,246,${o.fa.toFixed(3)})`; g.fill();
      g.lineWidth = 0.5;
      g.strokeStyle = o.lit ? `rgba(255,255,255,${o.ea.toFixed(3)})` : `rgba(14,16,20,${(o.ea * 0.6).toFixed(3)})`;
      g.beginPath(); g.moveTo(P[1][0], P[1][1]); g.lineTo(P[2][0], P[2][1]); g.lineTo(P[3][0], P[3][1]); g.stroke();
    } else if (o.k === 2) {
      o.frost.forEach(([x, y, r]) => {
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, 'rgba(238,242,247,.36)');
        gr.addColorStop(0.55, 'rgba(232,237,244,.13)');
        gr.addColorStop(1, 'rgba(232,237,244,0)');
        g.fillStyle = gr;
        g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
      });
      g.lineWidth = 0.5;
      o.micro.forEach(([ax, ay, bx, by, ab, ad]) => {
        g.strokeStyle = `rgba(14,16,20,${ad.toFixed(3)})`;
        g.beginPath(); g.moveTo(ax + 0.3, ay + 0.3); g.lineTo(bx + 0.3, by + 0.3); g.stroke();
        g.strokeStyle = `rgba(255,255,255,${ab.toFixed(3)})`;
        g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
      });
      o.dust.forEach(([x, y, sz, white, a]) => {
        g.fillStyle = white ? `rgba(255,255,255,${a.toFixed(2)})` : `rgba(20,22,26,${(a * 0.6).toFixed(2)})`;
        g.fillRect(x - sz / 2, y - sz / 2, sz, sz);
      });
    }
  }

  /* ---- shard map (half res): flood-fill regions, give each a tiny offset -- */
  function shardMap(rnd, impacts, W, H) {
    const sw = Math.max(2, Math.round(W / 2)), sh = Math.max(2, Math.round(H / 2));
    const c = document.createElement('canvas');
    c.width = sw; c.height = sh;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, sw, sh);
    g.scale(0.5, 0.5);
    g.strokeStyle = '#000'; g.lineWidth = 2.6; g.lineCap = 'round'; g.lineJoin = 'round';
    impacts.forEach((imp) => imp.cracks.forEach((cr) => {
      g.beginPath(); g.moveTo(cr.pts[0][0], cr.pts[0][1]);
      for (let i = 1; i < cr.pts.length; i++) g.lineTo(cr.pts[i][0], cr.pts[i][1]);
      g.stroke();
    }));
    const img = g.getImageData(0, 0, sw, sh);
    const px = img.data, N = sw * sh;
    const lab = new Int32Array(N).fill(-1), stack = new Int32Array(N);
    const size = [], cx = [], cy = [];
    for (let i = 0; i < N; i++) {
      if (lab[i] !== -1 || px[i * 4] < 160) continue;
      const id = size.length;
      let top = 0, cnt = 0, sx = 0, sy = 0;
      stack[top++] = i; lab[i] = id;
      while (top) {
        const k = stack[--top];
        const x = k % sw, y = (k / sw) | 0;
        cnt++; sx += x; sy += y;
        if (x > 0 && lab[k - 1] === -1 && px[(k - 1) * 4] >= 160) { lab[k - 1] = id; stack[top++] = k - 1; }
        if (x < sw - 1 && lab[k + 1] === -1 && px[(k + 1) * 4] >= 160) { lab[k + 1] = id; stack[top++] = k + 1; }
        if (y > 0 && lab[k - sw] === -1 && px[(k - sw) * 4] >= 160) { lab[k - sw] = id; stack[top++] = k - sw; }
        if (y < sh - 1 && lab[k + sw] === -1 && px[(k + sw) * 4] >= 160) { lab[k + sw] = id; stack[top++] = k + sw; }
      }
      size.push(cnt); cx.push(sx / cnt * 2); cy.push(sy / cnt * 2);
    }
    for (let pass = 0; pass < 3; pass++) {           // crack pixels join a neighbour
      for (let i = 0; i < N; i++) {
        if (lab[i] !== -1) continue;
        const x = i % sw;
        const nb = (x > 0 && lab[i - 1] !== -1) ? lab[i - 1] : (i >= sw && lab[i - sw] !== -1) ? lab[i - sw]
          : (x < sw - 1 && lab[i + 1] !== -1) ? lab[i + 1] : (i + sw < N && lab[i + sw] !== -1) ? lab[i + sw] : -1;
        if (nb !== -1) lab[i] = nb;
      }
    }
    const big = N * 0.2;
    const tr = new Uint8Array(size.length * 3);
    for (let i = 0; i < size.length; i++) {
      let dn = Infinity, rch = 1;
      impacts.forEach((imp) => { const d = Math.hypot(cx[i] - imp.ox, cy[i] - imp.oy); if (d < dn) { dn = d; rch = imp.reach; } });
      // laminated shards barely move: ~0.3-2px, the most near the impact
      let m = rnd.r(0.25, 1) * (0.3 + 1.5 * Math.exp(-dn / (rch * 0.15)));
      if (size[i] > big) m *= 0.15;                  // the unbroken sheet
      const a = rnd.r(0, 6.283);
      tr[i * 3] = Math.round(128 + clamp(Math.cos(a) * m, -3, 3) * 40);
      tr[i * 3 + 1] = Math.round(128 + clamp(Math.sin(a) * m, -3, 3) * 40);
      tr[i * 3 + 2] = Math.round(128 + rnd.r(-1, 1) * (size[i] > big ? 10 : 90));
    }
    for (let i = 0; i < N; i++) {
      const id = lab[i];
      px[i * 4] = id < 0 ? 128 : tr[id * 3];
      px[i * 4 + 1] = id < 0 ? 128 : tr[id * 3 + 1];
      px[i * 4 + 2] = id < 0 ? 128 : tr[id * 3 + 2];
      px[i * 4 + 3] = 255;
    }
    return img;
  }

  const FRAG = `
uniform sampler2D uShardA, uShardB;
uniform vec2 uO1, uO2;
uniform float uF1, uF2, uRc1, uRc2;

void main() {
  vec2 p = cssPos();
  float d1 = length(p - uO1), d2 = length(p - uO2);
  float r1 = clamp((uF1 - d1) / 24.0, 0.0, 1.0);
  float r2 = clamp((uF2 - d2) / 24.0, 0.0, 1.0);
  vec4 s = r2 > 0.5 ? texture2D(uShardB, vUv) : texture2D(uShardA, vUv);
  float rev = max(r1, r2);
  vec2 off = (s.rg * 255.0 - 128.0) / 40.0 * rev;
  float shade = (s.b * 255.0 - 128.0) / 128.0 * rev;

  // around the impact the glass is fragments a few px across, each one
  // refracting the page a little differently
  float c = max((1.0 - smoothstep(uRc1 * 1.1, uRc1 * 4.0, d1)) * r1,
                (1.0 - smoothstep(uRc2 * 1.1, uRc2 * 4.0, d2)) * r2);
  if (c > 0.0) {
    vec4 v = voronoi(p / 2.8);
    off += (hash22(v.zw) - 0.5) * 2.6 * c;
    shade += (hash12(v.zw) - 0.5) * 0.5 * c;
  }
  vec3 col = pageAt(p + off).rgb;

  // the crushed core is powder: it blurs and greys what is under it
  float k = max((1.0 - smoothstep(uRc1 * 0.4, uRc1 * 1.25, d1)) * r1,
                (1.0 - smoothstep(uRc2 * 0.4, uRc2 * 1.25, d2)) * r2);
  if (k > 0.0) {
    vec3 bl = vec3(0.0);
    for (int i = 0; i < 8; i++) {
      float a = float(i) * 0.785398 + hash12(p) * 0.8;
      bl += pageAt(p + vec2(cos(a), sin(a)) * 2.5).rgb;
    }
    col = mix(col, bl / 8.0 * 0.7 + 0.25, k * 0.75);
  }
  col *= 1.0 + shade * 0.035;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

  /* ---- local page luminance, so each crack is lit for what is under it --- */
  function lumField(snapshot) {
    const fallback = pageLuminance();
    if (!snapshot) return () => fallback;
    try {
      const gw = 48, gh = 28;
      const c = document.createElement('canvas');
      c.width = gw; c.height = gh;
      const g = c.getContext('2d', { willReadFrequently: true });
      g.drawImage(snapshot, 0, 0, gw, gh);
      const d = g.getImageData(0, 0, gw, gh).data;
      const W = window.innerWidth, H = window.innerHeight;
      return (x, y) => {
        const i = (clamp(Math.floor(y / H * gh), 0, gh - 1) * gw + clamp(Math.floor(x / W * gw), 0, gw - 1)) * 4;
        return (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255;
      };
    } catch (err) {
      return () => fallback;
    }
  }

  /* ---- timing ------------------------------------------------------------- */
  const INTRO = 420, OUTRO = 650;

  function crack(stage, css, ctx) {
    const W = window.innerWidth, H = window.innerHeight;
    const rnd = rng((Math.random() * 4294967296) >>> 0);
    const f = ctx.fit(INTRO, OUTRO, 600);
    const total = f.intro + f.hold + f.outro;
    const OUT_AT = f.intro + f.hold;

    // the room light, from somewhere above
    const la = rnd.r(-2.6, -0.55);
    const L = [Math.cos(la), Math.sin(la)];
    const lumAt = lumField(ctx.snapshot);
    const grid = makeGrid(W);

    // phones and monitors break near an edge more often than dead centre
    const pickPoint = (avoid) => {
      for (let tries = 0; tries < 12; tries++) {
        let x, y;
        if (rnd() < 0.4) {
          x = rnd() < 0.5 ? rnd.r(40, 150) : W - rnd.r(40, 150);
          y = rnd.r(0.15, 0.85) * H;
          if (rnd() < 0.5) { const t = x; x = rnd.r(0.15, 0.85) * W; y = t < W / 2 ? rnd.r(40, 150) : H - rnd.r(40, 150); }
        } else {
          x = rnd.r(0.2, 0.8) * W; y = rnd.r(0.2, 0.8) * H;
        }
        x = clamp(x, 30, W - 30); y = clamp(y, 30, H - 30);
        if (!avoid || Math.hypot(x - avoid.ox, y - avoid.oy) > Math.min(W, H) * 0.35) return [x, y];
      }
      return [W * 0.5, H * 0.5];
    };

    const p1 = pickPoint(null);
    const imp1 = growImpact(rnd, grid, W, H, p1[0], p1[1], 1, 0);
    imp1.ops = buildOps(rnd, imp1, L, lumAt);
    imp1.at = 0;

    // a second, smaller hit on the long settings; its cracks stop on the first
    let imp2 = null;
    const t2 = Math.round(f.intro + f.hold * rnd.r(0.3, 0.5));
    if (ctx.duration >= 10000 && rnd() < 0.85 && t2 + 900 < OUT_AT) {
      const p2 = pickPoint(imp1);
      imp2 = growImpact(rnd, grid, W, H, p2[0], p2[1], rnd.r(0.45, 0.7), 100000);
      imp2.ops = buildOps(rnd, imp2, L, lumAt);
      imp2.at = t2;
    }
    const impacts = imp2 ? [imp1, imp2] : [imp1];
    impacts.forEach((imp) => {
      imp.T = ctx.reduced ? 1 : clamp(140 + imp.smax * 0.065, 150, 300) * Math.min(1, f.k + 0.2);
      imp.idx = 0;
    });

    // sound: the knock and the crack racing out, for each hit
    impacts.forEach((imp, n) => {
      ctx.sound('crack', { delay: imp.at, spread: imp.T, size: n ? 0.65 : 1,
        pan: clamp((imp.ox / W) * 2 - 1, -1, 1) * 0.6 });
    });

    const wrap = div('sfx-crk');
    css(`${R} .sfx-crk{position:absolute;inset:0;}
@keyframes sfx-crk-j1{0%{transform:translate3d(0,0,0)}12%{transform:translate3d(-3px,2px,0)}30%{transform:translate3d(2.2px,-1.6px,0)}52%{transform:translate3d(-1.2px,.8px,0)}76%{transform:translate3d(.5px,-.3px,0)}100%{transform:translate3d(0,0,0)}}
@keyframes sfx-crk-j2{0%{transform:translate3d(0,0,0)}14%{transform:translate3d(2px,-1.4px,0)}36%{transform:translate3d(-1.3px,1px,0)}64%{transform:translate3d(.5px,-.3px,0)}100%{transform:translate3d(0,0,0)}}`);
    stage.appendChild(wrap);

    // page layer (WebGL refraction) when we have the real pixels
    let fx = null;
    if (ctx.snapshot) {
      try { fx = gl(wrap, FRAG, { snapshot: ctx.snapshot }); } catch (err) { fx = null; }
      if (!fx) wrap.textContent = '';
    }
    if (fx) {
      lockScroll();
      const A = shardMap(rnd, [imp1], W, H);
      fx.texture('uShardA', A, 1);
      fx.texture('uShardB', imp2 ? shardMap(rnd, impacts, W, H) : A, 2);
      fx.set('uO1', [imp1.ox, imp1.oy]); fx.set('uRc1', imp1.rc);
      fx.set('uO2', imp2 ? [imp2.ox, imp2.oy] : [-9999, -9999]); fx.set('uRc2', imp2 ? imp2.rc : 1);
      fx.set('uF1', 0); fx.set('uF2', 0);
      fx.draw(0);
    }

    // the glass: hairlines at device resolution
    const layer = canvasLayer(wrap, 'sfx-crk-glass');
    const g = layer.g;
    g.lineCap = 'butt';

    const jolt = (name, ms) => {
      if (ctx.reduced) return;
      stage.style.animation = `${name} ${ms}ms cubic-bezier(.2,.7,.3,1) both`;
    };
    jolt('sfx-crk-j1', 280);
    if (imp2) later(() => jolt('sfx-crk-j2', 220), imp2.at);

    const ease = (u) => 1 - (1 - clamp(u, 0, 1)) * (1 - clamp(u, 0, 1));
    let done = false;
    loop((dt, t) => {
      if (t >= total || done) return false;
      let busy = false, moved = false;
      impacts.forEach((imp, n) => {
        const u = (t - imp.at) / imp.T;
        if (u < 0) { busy = true; return; }               // waiting for the second hit
        if (imp.settled) return;
        const D = imp.smax * ease(u);
        const ops = imp.ops;
        while (imp.idx < ops.length && ops[imp.idx].s <= D) drawOp(g, ops[imp.idx++]);
        if (fx) fx.set(n ? 'uF2' : 'uF1', u >= 1 ? 1e6 : D * 0.85);
        moved = true;
        if (u >= 1 && imp.idx >= ops.length) imp.settled = true;
        else busy = true;
      });
      if (fx && moved) fx.draw(t / 1000);
      // after the last front settles nothing moves: stop drawing entirely
      if (!busy) done = true;
    });

    later(() => {
      wrap.style.transition = `opacity ${f.outro}ms cubic-bezier(0.22,1,0.36,1)`;
      wrap.style.opacity = '0';
    }, OUT_AT);
    return total;
  }

  sfx.register('crack', crack);
})();
