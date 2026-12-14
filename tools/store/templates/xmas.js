/* Shared art for the Christmas store images (templates/xmas-*.html).
 *
 * Everything is drawn here in SVG from a fixed seed, so every render is
 * identical: a snow-dusted fir branch, falling snow, glass baubles with satin
 * bows, a gold star, and the gold strings that hang things off the branch.
 *
 *   <svg data-branch='{"seed":3,"stems":[...],"scale":1}'></svg>
 *   <svg data-snow='{"seed":1,"n":160}'></svg>
 *   <div class="hang" data-x="900" data-y="60" data-len="150" data-rot="-3"
 *        data-size="170" data-fx="christmas"></div>   (or data-bauble / data-star)
 *
 * Positions are in template pixels; the svg's viewBox is set to its own
 * rendered size, so 1 unit = 1 px.
 */
(() => {
  // Pin the page to the template's size: headless Chrome's window can be wider
  // than a small tile (minimum ~500 px), and the art measures its svgs.
  const size = document.querySelector('meta[name="size"]')?.content.split('x');
  if (size) for (const n of [document.documentElement, document.body]) { n.style.width = size[0] + 'px'; n.style.height = size[1] + 'px'; }

  const NS = 'http://www.w3.org/2000/svg';
  const ROOT = '../../../';

  const rng = (seed) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const f1 = (n) => Math.round(n * 10) / 10;
  const el = (tag, attrs = {}, parent) => {
    const n = document.createElementNS(NS, tag);
    for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };

  /* ---- paths ------------------------------------------------------------ */

  /** Catmull-Rom through pts, every `step` px: [{x, y, a (angle), s (arc len)}] */
  function spline(pts, step = 2) {
    const out = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
      const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
      for (let k = 0; k < n; k++) {
        const t = k / n, t2 = t * t, t3 = t2 * t;
        const c = (a, b, cc, d) => 0.5 * (2 * b + (-a + cc) * t + (2 * a - 5 * b + 4 * cc - d) * t2 + (-a + 3 * b - 3 * cc + d) * t3);
        out.push({ x: c(p0[0], p1[0], p2[0], p3[0]), y: c(p0[1], p1[1], p2[1], p3[1]) });
      }
    }
    const last = pts[pts.length - 1];
    out.push({ x: last[0], y: last[1] });
    return finish(out);
  }
  function finish(out) {
    let s = 0;
    for (let i = 0; i < out.length; i++) {
      const a = out[Math.max(0, i - 1)], b = out[Math.min(out.length - 1, i + 1)];
      out[i].a = Math.atan2(b.y - a.y, b.x - a.x);
      if (i) s += Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y);
      out[i].s = s;
    }
    return out;
  }
  /** A twig: starts at (x, y) heading `a`, bends by `k` per px and sags under gravity. */
  function twig(x, y, a, len, k, sag, step = 2) {
    const out = [{ x, y }];
    for (let s = 0; s < len; s += step) {
      a += k * step + sag * Math.cos(a) * step;
      x += Math.cos(a) * step; y += Math.sin(a) * step;
      out.push({ x, y });
    }
    return finish(out);
  }
  const at = (path, t) => path[Math.min(path.length - 1, Math.max(0, Math.round(t * (path.length - 1))))];

  /* ---- the fir branch ----------------------------------------------------- */

  // Fir greens, lit from above. Index 0 is darkest.
  const GREENS = ['#08221A', '#0C2D20', '#103826', '#15432D', '#1B5035', '#225E3D', '#2B6C46', '#367A4F', '#45895B', '#5A9B69'];
  const BACK = ['#071C15', '#09231A', '#0C2B1F', '#0F3324'];

  /** Needle as a tapered, slightly bent leaf shape (base half-width w). */
  function needle(x, y, ang, len, w, bend) {
    const tx = x + Math.cos(ang) * len, ty = y + Math.sin(ang) * len;
    const px = -Math.sin(ang), py = Math.cos(ang);
    const mx = (x + tx) / 2 + px * bend * len, my = (y + ty) / 2 + py * bend * len;
    return `M${f1(x + px * w)} ${f1(y + py * w)}Q${f1(mx + px * w * 0.7)} ${f1(my + py * w * 0.7)} ${f1(tx)} ${f1(ty)}` +
      `Q${f1(mx - px * w * 0.7)} ${f1(my - py * w * 0.7)} ${f1(x - px * w)} ${f1(y - py * w)}Z`;
  }

  /**
   * Needles along a path into colour buckets. Fir needles sit in two flat
   * rows, pointing forward, shorter toward the tip; a third set of short
   * ones points at the viewer for volume. `up` is which side faces the sky.
   */
  function clothe(path, o, buckets, r, palette) {
    const total = path[path.length - 1].s;
    const gap = o.gap * o.scale;
    for (let s = o.from * total; s < total; s += gap * (0.75 + r() * 0.5)) {
      const p = path.find((q) => q.s >= s) || path[path.length - 1];
      const t = s / total;
      const taper = t > 0.62 ? 1 - ((t - 0.62) / 0.38) * 0.62 : Math.min(1, 0.7 + t * 3);
      const up = Math.sin(p.a + Math.PI / 2) < 0 ? 1 : -1; // which normal side points up
      for (const side of [-1, 1]) {
        const ang = p.a + side * (0.95 + r() * 0.4) - side * 0.05;
        const len = o.len * o.scale * taper * (0.8 + r() * 0.4);
        const sky = side === up;
        let ci = Math.floor(r() * 5) + (sky ? 3 : 0) + (r() < 0.12 ? 2 : 0);
        if (palette) ci = Math.floor(r() * palette.length);
        buckets[Math.min(ci, (palette || GREENS).length - 1)].push(
          needle(p.x, p.y, ang, len, 1.25 * o.scale * (0.85 + r() * 0.3), side * (0.03 + r() * 0.08)));
      }
      if (!palette && r() < 0.8) { // toward the viewer: short, lighter
        const ang = p.a + (r() - 0.5) * 2.6;
        const len = o.len * o.scale * taper * (0.3 + r() * 0.35);
        buckets[Math.min(GREENS.length - 1, 4 + Math.floor(r() * 6))].push(
          needle(p.x, p.y, ang, len, 1.2 * o.scale, (r() - 0.5) * 0.1));
      }
    }
  }

  /** Lumpy snow resting on top of the needles, in patches along a path. */
  function snowOn(path, o, snow, shade, specks, r) {
    const total = path[path.length - 1].s;
    const ph = r() * 10, ph2 = r() * 10;
    const blob = (cx, cy, rx, ry, rot) => {
      const c = Math.cos(rot), s2 = Math.sin(rot), deg = f1(rot * 180 / Math.PI);
      return `M${f1(cx - rx * c)} ${f1(cy - rx * s2)}a${f1(rx)} ${f1(ry)} ${deg} 1 0 ${f1(2 * rx * c)} ${f1(2 * rx * s2)}` +
        `a${f1(rx)} ${f1(ry)} ${deg} 1 0 ${f1(-2 * rx * c)} ${f1(-2 * rx * s2)}Z`;
    };
    for (let s = total * 0.06; s < total * 0.8; s += (4 + r() * 4) * o.scale) {
      const p = path.find((q) => q.s >= s);
      if (!p) break;
      const tilt = Math.abs(Math.cos(p.a));
      if (tilt < 0.72) continue; // too steep to hold snow
      const cover = Math.sin(s / (30 * o.scale) + ph) * 0.65 + Math.sin(s / (13 * o.scale) + ph2) * 0.35;
      if (cover < 0.55 - o.snow * 0.6) continue;
      const nx = Math.sin(p.a), ny = -Math.cos(p.a);
      const sgn = ny < 0 ? 1 : -1; // normal pointing up
      const lift = o.len * o.scale * (0.25 + r() * 0.2);
      const k = Math.min(1, cover + 0.3) * o.snowSize;
      const rx = (4.5 + r() * 5.5) * o.scale * k, ry = (3 + r() * 3) * o.scale * k;
      const cx = p.x + nx * sgn * lift + (r() - 0.5) * 6 * o.scale;
      const cy = p.y + ny * sgn * lift + (r() - 0.5) * 3 * o.scale;
      const rot = Math.atan(Math.tan(p.a)) + (r() - 0.5) * 0.4;
      shade.push(blob(cx, cy + ry * 0.45, rx * 1.05, ry, rot));
      snow.push(blob(cx, cy, rx, ry, rot));
      if (r() < 0.45) { // dust caught on needle tips around the patch
        const d = o.len * o.scale * (0.4 + r() * 0.6), side = r() < 0.5 ? -1 : 1;
        const sx = p.x + Math.cos(p.a + side * 1.1) * d, sy = p.y + Math.sin(p.a + side * 1.1) * d - 2;
        const sr = (0.7 + r() * 1.2) * o.scale;
        specks.push(`M${f1(sx - sr)} ${f1(sy)}a${f1(sr)} ${f1(sr)} 0 1 0 ${f1(sr * 2)} 0a${f1(sr)} ${f1(sr)} 0 1 0 ${f1(-sr * 2)} 0Z`);
      }
    }
  }

  /** Twigs off a stem, alternating sides, plus little side shoots. */
  function grow(stem, o, r) {
    const twigs = [];
    const total = stem[stem.length - 1].s;
    let side = r() < 0.5 ? -1 : 1;
    for (let s = total * (o.start ?? 0.04); s < total * 0.9; s += o.every * o.scale * (0.7 + r() * 0.6)) {
      const p = stem.find((q) => q.s >= s);
      side = r() < 0.75 ? -side : side;
      const ang = p.a + side * (0.55 + r() * 0.45);
      const goesUp = Math.sin(ang) < -0.15;
      const left = 1 - s / total;
      const len = o.twig * o.scale * (0.6 + r() * 0.6) * (goesUp ? 0.7 : 1) * (0.55 + left * 0.6);
      const tw = twig(p.x, p.y, ang, len, -side * (0.001 + r() * 0.003), 0.0016 * (o.sag ?? 1));
      twigs.push(tw);
      if (len > 70 * o.scale) {
        for (let j = 0; j < 2; j++) {
          const q = at(tw, 0.25 + r() * 0.4);
          const sd = r() < 0.5 ? -1 : 1;
          twigs.push(twig(q.x, q.y, q.a + sd * (0.5 + r() * 0.4), len * (0.3 + r() * 0.2), -sd * 0.003, 0.0012));
        }
      }
    }
    return twigs;
  }

  function branch(svg, opt) {
    const o = Object.assign({ scale: 1, gap: 1.9, len: 33, every: 30, twig: 120, snow: 0.75, snowSize: 1.3, back: true, seed: 1 }, opt);
    const r = rng(o.seed);
    const w = svg.clientWidth, h = svg.clientHeight;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const uid = 'b' + o.seed + Math.floor(r() * 1e6);
    const defs = el('defs', {}, svg);
    defs.innerHTML = `
      <filter id="${uid}blur" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="${2.6 * o.scale}"/></filter>
      <filter id="${uid}soft" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="${0.5 * o.scale}"/></filter>
      <filter id="${uid}shade" x="-10%" y="-30%" width="120%" height="160%"><feGaussianBlur stdDeviation="${1.6 * o.scale}"/></filter>
      <filter id="${uid}snow" x="-5%" y="-20%" width="110%" height="140%" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="${0.7 / o.scale}" numOctaves="2" seed="${o.seed}" result="noise"/>
        <feDisplacementMap in="SourceGraphic" in2="noise" scale="${3.5 * o.scale}" xChannelSelector="R" yChannelSelector="G" result="rough"/>
        <feGaussianBlur in="rough" stdDeviation="${1.8 * o.scale}" result="bump"/>
        <feDiffuseLighting in="bump" surfaceScale="${4 * o.scale}" diffuseConstant="1.15" lighting-color="#fff" result="diff">
          <feDistantLight azimuth="250" elevation="50"/></feDiffuseLighting>
        <feColorMatrix in="diff" type="matrix" values="0.62 0 0 0 0.38  0 0.66 0 0 0.35  0 0 0.6 0 0.42  0 0 0 0 1" result="tint"/>
        <feSpecularLighting in="bump" surfaceScale="${4 * o.scale}" specularConstant="0.55" specularExponent="22" lighting-color="#fff" result="spec">
          <feDistantLight azimuth="250" elevation="40"/></feSpecularLighting>
        <feComposite in="tint" in2="spec" operator="arithmetic" k2="1" k3="1" result="lit"/>
        <feComposite in="lit" in2="rough" operator="in"/>
      </filter>
      <linearGradient id="${uid}wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7A5233"/><stop offset="1" stop-color="#3E2516"/></linearGradient>`;

    const stems = o.stems.map((st) => ({ path: spline(st.pts), st }));

    // out-of-focus branches behind, for depth
    if (o.back) {
      const back = BACK.map(() => []);
      for (const { st } of stems) {
        const pts = st.pts.map(([x, y]) => [x + 30 * o.scale, y - 26 * o.scale]);
        const path = spline(pts);
        const bo = { ...o, ...st, len: o.len * 1.15, scale: o.scale, from: 0, twig: (st.twig ?? o.twig) * 0.9 };
        clothe(path, bo, back, r, BACK);
        for (const tw of grow(path, bo, r)) clothe(tw, { ...bo, from: 0.05 }, back, r, BACK);
      }
      const g = el('g', { filter: `url(#${uid}blur)`, opacity: 0.95 }, svg);
      back.forEach((d, i) => el('path', { d: d.join(''), fill: BACK[i] }, g));
    }

    const under = GREENS.map(() => []), over = GREENS.map(() => []);
    const wood = [], snow = [], shade = [], specks = [];
    for (const { path, st } of stems) {
      const so = { ...o, ...st };
      const twigs = grow(path, so, r);
      wood.push({ path, wd: 3.6 * o.scale });
      for (const tw of twigs) {
        wood.push({ path: tw, wd: 1.6 * o.scale });
        // the half of the needles below the twig goes under the wood
        clothe(tw, { ...so, from: 0.03, len: so.len * 0.92 }, r() < 0.5 ? under : over, r);
        if (r() < 0.25 + so.snow * 0.45) snowOn(tw, so, snow, shade, specks, r); // not every twig holds snow
      }
      clothe(path, { ...so, from: 0.0, len: so.len * 1.05 }, over, r);
      snowOn(path, { ...so, snowSize: so.snowSize * 1.25 }, snow, shade, specks, r);
    }
    const g = el('g', {}, svg);
    under.forEach((d, i) => d.length && el('path', { d: d.join(''), fill: GREENS[i] }, g));
    for (const { path, wd } of wood) {
      const d = 'M' + path.filter((_, i) => i % 2 === 0).map((p) => `${f1(p.x)} ${f1(p.y)}`).join('L');
      el('path', { d, fill: 'none', stroke: `url(#${uid}wood)`, 'stroke-width': wd, 'stroke-linecap': 'round', opacity: 0.85 }, g);
    }
    over.forEach((d, i) => d.length && el('path', { d: d.join(''), fill: GREENS[i] }, g));
    // snow: a cool shadow under each clump, the clump, then a bright top edge
    el('path', { d: shade.join(''), fill: '#06201A', opacity: 0.5, filter: `url(#${uid}shade)`, transform: `translate(0 ${2 * o.scale})` }, g);
    el('path', { d: snow.join(''), fill: '#fff', filter: `url(#${uid}snow)` }, g);
    // a few needles poke up through the snow
    over.forEach((d, i) => { if (i >= 3) el('path', { d: d.filter((_, k) => k % 11 === 0).join(''), fill: GREENS[i] }, g); });
    el('path', { d: specks.join(''), fill: '#F4F8FB', opacity: 0.95 }, g);
  }

  /* ---- falling snow --------------------------------------------------------- */

  function snowfall(svg, opt) {
    const o = Object.assign({ seed: 9, n: 140, max: 3.2, scale: 1 }, opt);
    const r = rng(o.seed);
    const w = svg.clientWidth, h = svg.clientHeight;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    const uid = 'sf' + o.seed;
    el('defs', {}, svg).innerHTML =
      `<filter id="${uid}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${3 * o.scale}"/></filter>
       <filter id="${uid}s" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${0.5 * o.scale}"/></filter>`;
    const crisp = el('g', { fill: '#fff', filter: `url(#${uid}s)` }, svg);
    const soft = el('g', { fill: '#fff', filter: `url(#${uid})` }, svg);
    for (let i = 0; i < o.n; i++) {
      const x = r() * w, y = r() * h;
      const big = r() < 0.07;
      const rad = big ? (4 + r() * 5) * o.scale : (0.6 + Math.pow(r(), 2.4) * o.max) * o.scale;
      el('circle', { cx: f1(x), cy: f1(y), r: f1(rad), opacity: big ? (0.12 + r() * 0.16).toFixed(2) : (0.35 + r() * 0.6).toFixed(2) }, big ? soft : crisp);
    }
  }

  /* ---- ornaments ---------------------------------------------------------------- */

  let n = 0;
  const GLASS = {
    gold:   ['#FFF6D6', '#F2CF7A', '#C8923A', '#7A4C12', '#3E2306'],
    red:    ['#FFD2CF', '#F2434B', '#B8101F', '#6A0711', '#2E0206'],
    silver: ['#FFFFFF', '#EEF1F4', '#BCC4CC', '#76808A', '#3A4048'],
    green:  ['#D9F5DF', '#3E9C5C', '#1D6B3A', '#0D3A1F', '#05170C'],
    cream:  ['#FFFFFF', '#FBF3E6', '#E6D5BC', '#A88F6E', '#5A4630']
  };

  /** A glass bauble with a ridged gold cap; size = ball diameter. */
  function bauble(size, color = 'gold', bow = true) {
    const id = 'bb' + (++n), c = GLASS[color];
    const W = size, H = size * 1.42;
    const cx = W / 2, cy = H - W / 2 - 2, rr = W / 2 - 2;
    const capW = W * 0.26, capH = W * 0.15, capY = cy - rr - capH * 0.55;
    return `<svg xmlns="${NS}" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" style="overflow:visible">
      <defs>
        <radialGradient id="${id}g" cx="0.36" cy="0.32" r="0.78">
          <stop offset="0" stop-color="${c[0]}"/><stop offset="0.2" stop-color="${c[1]}"/>
          <stop offset="0.62" stop-color="${c[2]}"/><stop offset="0.9" stop-color="${c[3]}"/><stop offset="1" stop-color="${c[4]}"/>
        </radialGradient>
        <radialGradient id="${id}r" cx="0.5" cy="0.95" r="0.6">
          <stop offset="0" stop-color="#fff" stop-opacity="0.55"/><stop offset="1" stop-color="#fff" stop-opacity="0"/>
        </radialGradient>
        <linearGradient id="${id}cap" x1="0" x2="1">
          <stop offset="0" stop-color="#6E4A12"/><stop offset="0.35" stop-color="#F7DE95"/><stop offset="0.55" stop-color="#C9943A"/><stop offset="1" stop-color="#5C3C0C"/>
        </linearGradient>
        <filter id="${id}f" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${W * 0.025}"/></filter>
      </defs>
      <circle cx="${cx}" cy="${cy}" r="${rr}" fill="url(#${id}g)"/>
      <ellipse cx="${cx}" cy="${cy + rr * 0.55}" rx="${rr * 0.62}" ry="${rr * 0.35}" fill="url(#${id}r)"/>
      <path d="M${cx - rr * 0.52} ${cy - rr * 0.38} q${rr * 0.18} ${-rr * 0.36} ${rr * 0.55} ${-rr * 0.42}" stroke="#fff" stroke-opacity="0.85" stroke-width="${W * 0.05}" stroke-linecap="round" fill="none" filter="url(#${id}f)"/>
      <circle cx="${cx - rr * 0.42}" cy="${cy - rr * 0.44}" r="${W * 0.035}" fill="#fff" opacity="0.95"/>
      <rect x="${cx - capW / 2}" y="${capY}" width="${capW}" height="${capH}" rx="${capW * 0.12}" fill="url(#${id}cap)"/>
      ${[0.25, 0.5, 0.75].map((k) => `<rect x="${cx - capW / 2 + capW * k - 0.5}" y="${capY}" width="1" height="${capH}" fill="#5C3C0C" opacity="0.5"/>`).join('')}
      <rect x="${cx - capW / 2}" y="${capY + capH - 1.6}" width="${capW}" height="1.6" fill="#4A300A" opacity="0.6"/>
      <ellipse cx="${cx}" cy="${capY - W * 0.035}" rx="${W * 0.045}" ry="${W * 0.05}" fill="none" stroke="url(#${id}cap)" stroke-width="${Math.max(1.2, W * 0.02)}"/>
      ${bow ? satinBow(cx, capY + capH * 0.35, W * 0.72) : ''}
    </svg>`;
  }

  /** A satin bow centred on (x, y), `s` wide. */
  function satinBow(x, y, s) {
    const id = 'bw' + (++n);
    const L = s / 2;
    const loop = (dir) => `<path d="M${x} ${y} C${x + dir * L * 0.4} ${y - L * 0.75} ${x + dir * L * 1.05} ${y - L * 0.6} ${x + dir * L * 0.95} ${y - L * 0.08}
        C${x + dir * L * 0.9} ${y + L * 0.3} ${x + dir * L * 0.4} ${y + L * 0.15} ${x} ${y}Z" fill="url(#${id}s)"/>
      <path d="M${x + dir * L * 0.12} ${y - L * 0.06} C${x + dir * L * 0.45} ${y - L * 0.5} ${x + dir * L * 0.8} ${y - L * 0.42} ${x + dir * L * 0.78} ${y - L * 0.12}"
        stroke="#FF8A8A" stroke-opacity="0.55" stroke-width="${Math.max(1, s * 0.03)}" fill="none" stroke-linecap="round"/>`;
    const tail = (dir) => `<path d="M${x} ${y} C${x + dir * L * 0.2} ${y + L * 0.4} ${x + dir * L * 0.45} ${y + L * 0.8} ${x + dir * L * 0.55} ${y + L * 1.15}
        L${x + dir * L * 0.32} ${y + L * 1.05} L${x + dir * L * 0.25} ${y + L * 1.25} C${x + dir * L * 0.15} ${y + L * 0.8} ${x + dir * L * 0.02} ${y + L * 0.4} ${x} ${y}Z" fill="url(#${id}t)"/>`;
    return `<defs>
        <linearGradient id="${id}s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#E8222F"/><stop offset="0.55" stop-color="#A80E1A"/><stop offset="1" stop-color="#5E0610"/></linearGradient>
        <linearGradient id="${id}t" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#C2121F"/><stop offset="1" stop-color="#6A0812"/></linearGradient>
        <radialGradient id="${id}k" cx="0.4" cy="0.35"><stop offset="0" stop-color="#F0434E"/><stop offset="1" stop-color="#8A0A16"/></radialGradient>
      </defs>
      ${tail(-1)}${tail(1)}${loop(-1)}${loop(1)}
      <ellipse cx="${x}" cy="${y}" rx="${L * 0.2}" ry="${L * 0.24}" fill="url(#${id}k)"/>`;
  }

  /** A faceted gold star (s = point-to-point width). */
  function star(s) {
    const id = 'st' + (++n);
    const R = s / 2, r = R * 0.42, cx = R, cy = R * 1.05;
    const P = (rad, k) => [cx + Math.sin(k) * rad, cy - Math.cos(k) * rad];
    let facets = '';
    for (let i = 0; i < 5; i++) {
      const k = (i / 5) * Math.PI * 2;
      const tip = P(R, k), l = P(r, k - Math.PI / 5), rt = P(r, k + Math.PI / 5);
      facets += `<path d="M${cx} ${cy}L${tip}L${l}Z" fill="url(#${id}a)"/><path d="M${cx} ${cy}L${tip}L${rt}Z" fill="url(#${id}b)"/>`;
    }
    return `<svg xmlns="${NS}" width="${s}" height="${s * 1.05}" viewBox="0 0 ${s} ${s * 1.05}" style="overflow:visible">
      <defs>
        <linearGradient id="${id}a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#FFF3C8"/><stop offset="1" stop-color="#E1B054"/></linearGradient>
        <linearGradient id="${id}b" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#C08A2E"/><stop offset="1" stop-color="#7A4E10"/></linearGradient>
        <radialGradient id="${id}glow"><stop offset="0" stop-color="#FFE9A8" stop-opacity="0.55"/><stop offset="1" stop-color="#FFE9A8" stop-opacity="0"/></radialGradient>
      </defs>
      <circle cx="${cx}" cy="${cy}" r="${R * 1.5}" fill="url(#${id}glow)"/>
      ${facets}
      <ellipse cx="${cx}" cy="${cy - R - s * 0.03}" rx="${s * 0.035}" ry="${s * 0.045}" fill="none" stroke="#C99A3A" stroke-width="${Math.max(1.2, s * 0.018)}"/>
    </svg>`;
  }

  /* ---- things hanging on gold strings ------------------------------------------ */

  // Where the hanger ring meets each clay sticker: y of its top edge (192 px art).
  const TOP = { blackhole: 40, bugs: 34, christmas: 40, confetti: 16, crack: 12, fireworks: 14, glitch: 16,
    hair: 28, prisonBars: 24, random: 12, schedule: 12, snap: 14, snowstorm: 12, spiderman: 12,
    thunderstorm: 28, underwater: 40, webShooter: 22, settings: 12 };

  function hang(node) {
    const d = node.dataset;
    const len = +d.len, size = +(d.size || 120);
    node.style.left = d.x + 'px';
    node.style.top = d.y + 'px';
    node.style.transform = `rotate(${d.rot || 0}deg)`;
    let item = '', ring = true;
    if (d.fx) {
      const top = (TOP[d.fx] ?? 14) * size / 192;
      item = `<img class="orn sticker-orn" src="${ROOT}icons/fx/${d.fx}.png" style="width:${size}px;left:${-size / 2}px;top:${len - top}px">`;
    } else if (d.bauble) {
      const H = size * 1.42, capY = H - size / 2 - 2 - (size / 2 - 2) - size * 0.15 * 0.55;
      const topY = capY - size * 0.085;
      item = `<div class="orn" style="left:${-size / 2}px;top:${len - topY}px">${bauble(size, d.bauble, d.bow !== 'no')}</div>`;
      ring = false;
    } else if (d.star) {
      const topY = -0.05 * size; // top of the star's hanger ring
      item = `<div class="orn" style="left:${-size / 2}px;top:${len - topY}px">${star(size)}</div>`;
      ring = false;
    } else if (d.html) {
      item = `<div class="orn" style="left:${-size / 2}px;top:${len}px;width:${size}px">${document.getElementById(d.html).innerHTML}</div>`;
      ring = false;
    }
    node.innerHTML = `<i class="string" style="height:${len}px"></i>${ring ? `<i class="ring" style="top:${len - 5}px"></i>` : ''}${item}`;
  }

  document.querySelectorAll('svg[data-branch]').forEach((s) => branch(s, JSON.parse(s.dataset.branch)));
  document.querySelectorAll('svg[data-snow]').forEach((s) => snowfall(s, JSON.parse(s.dataset.snow)));
  document.querySelectorAll('.hang').forEach(hang);
  document.querySelectorAll('[data-bauble-inline]').forEach((e) => { e.innerHTML = bauble(+e.dataset.size, e.dataset.baubleInline, e.dataset.bow !== 'no'); });
  document.querySelectorAll('[data-star-inline]').forEach((e) => { e.innerHTML = star(+e.dataset.size); });
  window.Xmas = { branch, snowfall, bauble, star, satinBow };
})();
