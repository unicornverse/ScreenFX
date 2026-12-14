/* Scene art for the Christmas / New Year store images (xmas-*.html), drawn in
 * SVG from fixed seeds so every render is identical. Load after xmas.js.
 *
 *   Scene.trees(svg, [{x, y, h, seed, blur, fade}])   frosted bottle-brush trees
 *   Scene.ground(svg, {...})                         snow surface with grain and glints
 *   Scene.cane(svg, {pts, w, seed})                  snow-crusted candy cane
 *   Scene.knit(svg, {cell, motif})                   knitted jumper texture
 *   Scene.bursts(svg, [{x, y, r, color, seed}])      firework bursts
 *   Scene.confetti(svg, {...})                       gold confetti and streamers
 *   Scene.bokeh(svg, {...})                          out-of-focus lights
 *
 * Coordinates are template pixels; each svg's viewBox is set to its own size.
 */
(() => {
  const NS = 'http://www.w3.org/2000/svg';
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
  const fit = (svg) => {
    const w = svg.clientWidth, h = svg.clientHeight;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    return [w, h];
  };
  const defs = (svg) => svg.querySelector('defs') || el('defs', {}, svg);
  let uid = 0;
  const dot = (x, y, r) => `M${f1(x - r)} ${f1(y)}a${f1(r)} ${f1(r)} 0 1 0 ${f1(2 * r)} 0a${f1(r)} ${f1(r)} 0 1 0 ${f1(-2 * r)} 0Z`;

  /* ---- frosted bottle-brush trees ------------------------------------------ */

  const TREE = ['#081E18', '#0C2A21', '#12382B', '#194534', '#22543F', '#2F664D'];
  function tree(g, o, r) {
    const { x, y, h } = o;
    const W = h * (o.wide ?? 0.58), top = y - h;
    const buckets = TREE.map(() => []);
    const trunkH = h * 0.06;
    const sw = Math.max(1, h / 150);
    // the trunk
    el('rect', { x: x - h * 0.022, y: y - trunkH - 4, width: h * 0.044, height: trunkH + 4, fill: '#3B2A1E' }, g);
    // silhouette: a cone whose tiers bulge a little
    const halfAt = (t) => (W / 2) * Math.pow(t, 0.92) * (1 + 0.1 * Math.sin(t * Math.PI * 6 + o.seed));
    // a dark core so no sky shows through
    const core = [];
    for (let k = 0; k <= 40; k++) { const t = k / 40; core.push([x - halfAt(t) * 0.8, top + t * (h - trunkH)]); }
    for (let k = 40; k >= 0; k--) { const t = k / 40; core.push([x + halfAt(t) * 0.8, top + t * (h - trunkH)]); }
    el('path', { d: 'M' + core.map(([a, b]) => `${f1(a)} ${f1(b)}`).join('L') + 'Z', fill: TREE[0], style: `filter:blur(${sw * 2}px)` }, g);
    // tufts: little stars of needles all over the cone, poking past its edge
    const flock = [], clumps = [];
    const tufts = Math.round(h * h * 0.03 * (o.density ?? 1) / sw);
    for (let i = 0; i < tufts; i++) {
      const t = 0.015 + Math.pow(r(), 0.8) * 0.985;     // 0 = tip, 1 = bottom
      const half = halfAt(t);
      const u = Math.pow(r(), 0.6) * 1.02;
      const dir = r() < 0.5 ? -1 : 1;
      const cx = x + dir * half * u, cy = top + t * (h - trunkH) + (r() - 0.5) * 4 * sw;
      const L = h * (0.018 + r() * 0.022);
      // lit from the upper left: outer tufts on the left are lightest
      const ci = Math.max(1, Math.min(5, Math.floor(u * 3.4 + r() * 1.6 + (dir < 0 ? 0.6 : -0.6))));
      const k = 4 + Math.floor(r() * 3);
      const base = r() * Math.PI * 2;
      for (let j = 0; j < k; j++) {
        const a = base + (j / k) * Math.PI * 2 + r() * 0.5;
        const ll = L * (0.6 + r() * 0.6);
        const ex = cx + Math.cos(a) * ll, ey = cy + Math.sin(a) * ll * 0.8 + ll * 0.25;
        buckets[ci].push(`M${f1(cx)} ${f1(cy)}L${f1(ex)} ${f1(ey)}`);
        // frost on the upward-facing needles of outer tufts
        if (u > 0.45 && Math.sin(a) < 0.1 && r() < 0.32 * (o.snow ?? 1) * (dir < 0 ? 1.25 : 0.8)) {
          const fx = cx + Math.cos(a) * ll * 0.45, fy = cy + Math.sin(a) * ll * 0.45;
          flock.push(`M${f1(fx)} ${f1(fy)}L${f1(ex)} ${f1(ey)}`);
        }
      }
      if (u > 0.5 && r() < 0.05 * (o.snow ?? 1)) clumps.push([cx, cy - L * 0.3, L * (0.35 + r() * 0.35)]);
    }
    buckets.forEach((d, i) => d.length && el('path', { d: d.join(''), stroke: TREE[i], 'stroke-width': sw * 0.95, 'stroke-linecap': 'round', fill: 'none' }, g));
    el('path', { d: flock.join(''), stroke: '#F4F8FB', 'stroke-width': sw * 0.85, 'stroke-linecap': 'round', fill: 'none', opacity: 0.92 }, g);
    const snow = clumps.map(([cx, cy, rr]) => `M${f1(cx - rr)} ${f1(cy)}a${f1(rr)} ${f1(rr * 0.6)} 0 1 0 ${f1(2 * rr)} 0a${f1(rr)} ${f1(rr * 0.6)} 0 1 0 ${f1(-2 * rr)} 0Z`);
    const dust = [];
    el('path', { d: dust.join(''), fill: '#F3F7FA', opacity: 0.85 }, g);
    el('path', { d: snow.join(''), fill: '#fff' }, g);
    // a cool shade over the right side so the cone reads round
    const id = 'tg' + (++uid);
    el('defs', {}, g).innerHTML = `<linearGradient id="${id}" x1="0" x2="1"><stop offset="0.45" stop-color="#0A1F2A" stop-opacity="0"/><stop offset="1" stop-color="#0A1F2A" stop-opacity="0.35"/></linearGradient>`;
    el('path', { d: `M${x} ${top}L${x + W * 0.46} ${y - trunkH}L${x - W * 0.46} ${y - trunkH}Z`, fill: `url(#${id})`, style: 'mix-blend-mode:multiply' }, g);
  }
  function trees(svg, list) {
    fit(svg);
    const d = defs(svg);
    for (const o of list) {
      const r = rng(o.seed || 1);
      const g = el('g', {}, svg);
      if (o.blur) {
        const id = 'tb' + (++uid);
        d.innerHTML += `<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${o.blur}"/></filter>`;
        g.setAttribute('filter', `url(#${id})`);
      }
      if (o.fade) g.setAttribute('opacity', 1 - o.fade);
      // contact shadow on the snow
      if (o.shadow !== false) el('ellipse', { cx: o.x + o.h * 0.04, cy: o.y, rx: o.h * 0.26, ry: o.h * 0.035, fill: o.shadowColor || '#5B6B80', opacity: 0.35, filter: 'blur(3px)', style: `filter:blur(${o.h / 60}px)` }, g);
      tree(g, o, r);
      if (o.haze) el('rect', { x: o.x - o.h, y: o.y - o.h * 1.1, width: o.h * 2, height: o.h * 1.2, fill: o.haze, opacity: o.hazeAmt ?? 0.3, style: 'mix-blend-mode:screen' }, g);
    }
  }

  /* ---- snow surface ----------------------------------------------------------- */

  /** Fills svg with snow: a soft drift lit from above, fine grain and glints. */
  function ground(svg, o = {}) {
    const [w, h] = fit(svg);
    const r = rng(o.seed || 5);
    const id = 'gr' + (++uid);
    defs(svg).innerHTML += `
      <filter id="${id}l" x="0" y="0" width="100%" height="100%" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="${o.freq || '0.006 0.014'}" numOctaves="4" seed="${o.seed || 5}" result="n"/>
        <feDiffuseLighting in="n" surfaceScale="${o.relief ?? 6}" diffuseConstant="1" lighting-color="#fff">
          <feDistantLight azimuth="${o.azimuth ?? 235}" elevation="${o.elevation ?? 58}"/></feDiffuseLighting>
        <feColorMatrix type="matrix" values="${o.tint || '0.20 0 0 0 0.80  0 0.20 0 0 0.82  0 0 0.18 0 0.86  0 0 0 0 1'}"/>
      </filter>
      <filter id="${id}g" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="1" seed="${(o.seed || 5) + 3}"/>
        <feColorMatrix type="matrix" values="0 0 0 0 0.55  0 0 0 0 0.62  0 0 0 0 0.72  0 0 0 -1.6 1.05"/>
      </filter>
      <filter id="${id}b" x="-100%" y="-100%" width="300%" height="300%"><feGaussianBlur stdDeviation="1.2"/></filter>`;
    el('rect', { width: w, height: h, filter: `url(#${id}l)` }, svg);
    el('rect', { width: w, height: h, filter: `url(#${id}g)`, opacity: o.grain ?? 0.35 }, svg);
    // glints: tiny bright points with a soft halo
    const pts = [], halo = [];
    for (let i = 0; i < (o.glints ?? 220); i++) {
      const x = r() * w, y = Math.pow(r(), o.glintBias ?? 1) * h;
      const s = 0.5 + Math.pow(r(), 4) * 1.4;
      pts.push(dot(x, y, s));
      if (s > 1.2) halo.push(dot(x, y, s * 2.6));
    }
    el('path', { d: halo.join(''), fill: '#fff', opacity: 0.6, filter: `url(#${id}b)` }, svg);
    el('path', { d: pts.join(''), fill: '#fff' }, svg);
  }

  /* ---- candy cane ------------------------------------------------------------------ */

  function spline(pts, step = 1.5) {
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
    let s = 0;
    for (let i = 0; i < out.length; i++) {
      const a = out[Math.max(0, i - 1)], b = out[Math.min(out.length - 1, i + 1)];
      out[i].a = Math.atan2(b.y - a.y, b.x - a.x);
      if (i) s += Math.hypot(out[i].x - out[i - 1].x, out[i].y - out[i - 1].y);
      out[i].s = s;
    }
    return out;
  }

  /**
   * A thick candy cane along pts (Catmull-Rom). Stripes are parallelograms
   * across the tube so they read as a spiral; then cylinder shading, a
   * highlight, and a lumpy snow crust along the top.
   */
  function cane(svg, o) {
    fit(svg);
    const r = rng(o.seed || 3);
    const P = spline(o.pts), W = o.w, total = P[P.length - 1].s;
    const id = 'cn' + (++uid);
    const at = (s) => P.find((q) => q.s >= s) || P[P.length - 1];
    const edge = (p, k) => [p.x - Math.sin(p.a) * W / 2 * k, p.y + Math.cos(p.a) * W / 2 * k];
    const outline = [...P.filter((_, i) => i % 2 === 0).map((p) => edge(p, -1)), ...P.filter((_, i) => i % 2 === 0).reverse().map((p) => edge(p, 1))];
    const body = 'M' + outline.map(([x, y]) => `${f1(x)} ${f1(y)}`).join('L') + 'Z';
    defs(svg).innerHTML += `
      <clipPath id="${id}c"><path d="${body}"/></clipPath>
      <filter id="${id}s" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="${W * 0.06}"/></filter>
      <filter id="${id}h" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="${W * 0.035}"/></filter>
      <filter id="${id}snow" x="-10%" y="-20%" width="120%" height="140%" color-interpolation-filters="sRGB">
        <feTurbulence type="fractalNoise" baseFrequency="${0.5 * 34 / W}" numOctaves="2" seed="${o.seed || 3}" result="n"/>
        <feDisplacementMap in="SourceGraphic" in2="n" scale="${W * 0.18}" xChannelSelector="R" yChannelSelector="G" result="rough"/>
        <feGaussianBlur in="rough" stdDeviation="${W * 0.03}" result="bump"/>
        <feDiffuseLighting in="bump" surfaceScale="${W * 0.08}" diffuseConstant="1.1" lighting-color="#fff" result="d"><feDistantLight azimuth="235" elevation="52"/></feDiffuseLighting>
        <feColorMatrix in="d" type="matrix" values="0.35 0 0 0 0.66  0 0.36 0 0 0.66  0 0 0.32 0 0.70  0 0 0 0 1" result="t"/>
        <feComposite in="t" in2="rough" operator="in"/>
      </filter>
      <filter id="${id}g" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.8" numOctaves="1" seed="2"/>
        <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 -2 1.1"/>
      </filter>`;
    // drop shadow onto the backdrop
    el('path', { d: body, fill: '#000', opacity: o.shadow ?? 0.35, filter: `url(#${id}s)`, transform: `translate(${W * 0.25} ${W * 0.45})` }, svg);
    const g = el('g', { 'clip-path': `url(#${id}c)` }, svg);
    el('path', { d: body, fill: '#F7F1EA' }, g);
    // stripes: a wide red band, then a thin one, repeating
    const pitch = W * 1.35, slant = W * 0.55;
    const band = (s0, wd, color) => {
      const pa = at(s0), pb = at(s0 + wd);
      const a1 = edge(pa, -1.3), b1 = edge(pb, -1.3);
      const pa2 = at(s0 + slant), pb2 = at(s0 + slant + wd);
      const a2 = edge(pa2, 1.3), b2 = edge(pb2, 1.3);
      el('path', { d: `M${f1(a1[0])} ${f1(a1[1])}L${f1(b1[0])} ${f1(b1[1])}L${f1(b2[0])} ${f1(b2[1])}L${f1(a2[0])} ${f1(a2[1])}Z`, fill: color }, g);
    };
    for (let s = -slant; s < total; s += pitch) {
      band(s, W * 0.5, '#C8102E');
      band(s + W * 0.68, W * 0.12, '#D3243B');
      band(s + W * 0.9, W * 0.06, '#D3243B');
    }
    // round it: dark along the lower edge, light along the upper edge
    // light from the upper left: per point, which edge faces it (smoothly)
    const L = o.light || [-0.6, -0.8];
    const lit = (p) => Math.max(-1, Math.min(1, (-Math.sin(p.a) * L[0] + Math.cos(p.a) * L[1]) * 2.5));
    const line = (k) => 'M' + P.filter((_, i) => i % 2 === 0).map((p) => edge(p, k * lit(p))).map(([x, y]) => `${f1(x)} ${f1(y)}`).join('L');
    el('path', { d: line(-1.05), stroke: '#3A0710', 'stroke-width': W * 0.5, fill: 'none', opacity: 0.45, filter: `url(#${id}s)` }, g);
    el('path', { d: line(0.42), stroke: '#fff', 'stroke-width': W * 0.12, fill: 'none', opacity: 0.75, filter: `url(#${id}h)` }, g);
    el('rect', { width: '100%', height: '100%', filter: `url(#${id}g)`, opacity: 0.12 }, g);
    // snow crust along the top of the arc and down the outer side
    const crust = [], specks = [];
    for (let s = total * (o.snowFrom ?? 0.35); s < total * (o.snowTo ?? 0.92); s += W * 0.12) {
      const p = at(s);
      const ny = Math.cos(p.a), nx = -Math.sin(p.a);
      const k = ny < 0 ? 1 : -1;          // the normal that points up
      if (Math.abs(ny) < 0.25) continue;   // vertical stretch: no crust
      const thick = W * (0.18 + 0.14 * Math.abs(ny)) * (0.8 + r() * 0.4);
      const cx = p.x + nx * k * W * 0.38, cy = p.y + ny * k * W * 0.38;
      crust.push(dot(cx, cy, thick));
      if (r() < 0.6) specks.push(dot(p.x + nx * k * W * (0.1 + r() * 0.3) + (r() - 0.5) * W * 0.3, p.y + ny * k * W * (0.1 + r() * 0.3), W * 0.02 + r() * W * 0.03));
    }
    el('path', { d: crust.join(''), fill: '#fff', filter: `url(#${id}snow)` }, svg);
    el('path', { d: specks.join(''), fill: '#fff', opacity: 0.95 }, svg);
    return P;
  }

  /* ---- knitted jumper ------------------------------------------------------------- */

  /**
   * Knit stitches (pairs of tilted loops) in columns; `motif(col, row)` returns
   * a colour key for each stitch. Colours: { key: [light, mid, dark] }.
   */
  function knit(svg, o) {
    const [w, h] = fit(svg);
    const cw = o.cell || 16, ch = cw * 0.9;
    const colors = o.colors || { r: ['#E0303D', '#B4141F', '#6E0710'], w: ['#FFFFFF', '#EDE6DE', '#A99C90'] };
    const id = 'kn' + (++uid);
    let d = '';
    for (const k in colors) {
      const [hi, mid, lo] = colors[k];
      d += `<radialGradient id="${id}${k}" cx="0.5" cy="0.35" r="0.7"><stop offset="0" stop-color="${hi}"/><stop offset="0.55" stop-color="${mid}"/><stop offset="1" stop-color="${lo}"/></radialGradient>
        <g id="${id}${k}s">
          <ellipse cx="${-cw * 0.24}" cy="0" rx="${cw * 0.27}" ry="${ch * 0.62}" transform="rotate(-26 ${-cw * 0.24} 0)" fill="url(#${id}${k})"/>
          <ellipse cx="${cw * 0.24}" cy="0" rx="${cw * 0.27}" ry="${ch * 0.62}" transform="rotate(26 ${cw * 0.24} 0)" fill="url(#${id}${k})"/>
        </g>`;
    }
    defs(svg).innerHTML += d + `
      <filter id="${id}f" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.35" numOctaves="2" seed="4" result="n"/>
        <feDisplacementMap in="SourceGraphic" in2="n" scale="${cw * 0.16}" xChannelSelector="R" yChannelSelector="G"/>
      </filter>
      <filter id="${id}z" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="7"/>
        <feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 0.9  0 0 0 0 0.9  0 0 0 -2.2 1.25"/>
      </filter>`;
    el('rect', { width: w, height: h, fill: colors[o.base || 'r'][2] }, svg);
    const g = el('g', { filter: `url(#${id}f)` }, svg);
    const motif = o.motif || (() => o.base || 'r');
    let html = '';
    for (let row = -1; row * ch < h + ch; row++) {
      for (let col = 0; col * cw < w + cw; col++) {
        const k = motif(col, row) || o.base || 'r';
        html += `<use href="#${id}${k}s" x="${f1(col * cw + cw / 2)}" y="${f1(row * ch + ch / 2)}"/>`;
      }
    }
    g.innerHTML = html;
    el('rect', { width: w, height: h, filter: `url(#${id}z)`, opacity: o.fuzz ?? 0.22 }, svg);
  }

  /* ---- fireworks, confetti, bokeh ---------------------------------------------------- */

  function bursts(svg, list) {
    fit(svg);
    const id = 'fw' + (++uid);
    defs(svg).innerHTML += `
      <filter id="${id}glow" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
      <filter id="${id}soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="22"/></filter>`;
    for (const b of list) {
      const r = rng(b.seed || 1);
      const g = el('g', { opacity: b.opacity ?? 1 }, svg);
      if (b.blur) g.setAttribute('style', `filter:blur(${b.blur}px)`);
      el('circle', { cx: b.x, cy: b.y, r: b.r * 0.9, fill: b.color, opacity: 0.18, filter: `url(#${id}soft)` }, g);
      const n = b.n || 70, lines = [], tips = [];
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + r() * 0.08;
        const R = b.r * (0.72 + r() * 0.28);
        const r0 = R * (0.25 + r() * 0.25);
        const sag = R * 0.08;   // trails droop a little under gravity
        const x0 = b.x + Math.cos(a) * r0, y0 = b.y + Math.sin(a) * r0;
        const x1 = b.x + Math.cos(a) * R, y1 = b.y + Math.sin(a) * R + sag;
        lines.push(`M${f1(x0)} ${f1(y0)}Q${f1((x0 + x1) / 2)} ${f1((y0 + y1) / 2)} ${f1(x1)} ${f1(y1)}`);
        tips.push(dot(x1, y1, 1.2 + r() * 1.6));
        if (r() < 0.5) tips.push(dot(x1 + (r() - 0.5) * 10, y1 + 6 + r() * 16, 0.8 + r()));
      }
      const gid = id + 'l' + (++uid);
      defs(svg).innerHTML += `<radialGradient id="${gid}" gradientUnits="userSpaceOnUse" cx="${b.x}" cy="${b.y}" r="${b.r}">
        <stop offset="0.2" stop-color="${b.color}" stop-opacity="0"/><stop offset="0.75" stop-color="${b.color}" stop-opacity="0.85"/><stop offset="1" stop-color="#FFF6DC"/></radialGradient>`;
      el('path', { d: lines.join(''), stroke: `url(#${gid})`, 'stroke-width': b.w || 1.6, fill: 'none', 'stroke-linecap': 'round', filter: `url(#${id}glow)` }, g);
      el('path', { d: tips.join(''), fill: '#FFF8E6', filter: `url(#${id}glow)` }, g);
      el('circle', { cx: b.x, cy: b.y, r: 3, fill: '#fff', filter: `url(#${id}glow)` }, g);
    }
  }

  const GOLDS = ['#F7E3A1', '#E9C46A', '#C99A3A', '#FFF2C9', '#B8862E'];
  function confetti(svg, o = {}) {
    const [w, h] = fit(svg);
    const r = rng(o.seed || 8);
    const id = 'cf' + (++uid);
    const blurs = [0, 1.5, 5];
    defs(svg).innerHTML += blurs.map((b, i) => `<filter id="${id}${i}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${b}"/></filter>`).join('');
    const layers = blurs.map((_, i) => el('g', i ? { filter: `url(#${id}${i})` } : {}, svg));
    const colors = o.colors || GOLDS;
    for (let i = 0; i < (o.n || 120); i++) {
      const x = r() * w, y = r() * h;
      if (o.avoid && o.avoid(x, y)) continue;
      const depth = r() < 0.65 ? 0 : (r() < 0.6 ? 1 : 2);
      const s = (o.size || 9) * (depth === 2 ? 2.6 : depth === 1 ? 1.4 : 1) * (0.6 + r() * 0.7);
      const c = colors[Math.floor(r() * colors.length)];
      const rot = r() * 360;
      if (r() < (o.streamers ?? 0.15)) {
        // a curled streamer
        const L = s * 6, a = r() * Math.PI * 2;
        let d = `M${f1(x)} ${f1(y)}`, px = x, py = y;
        for (let k = 1; k <= 4; k++) { const nx = px + Math.cos(a) * L / 4, ny = py + Math.sin(a) * L / 4 + (k % 2 ? 1 : -1) * s; d += `Q${f1(px + (nx - px) / 2 + s)} ${f1(py + (ny - py) / 2 - s)} ${f1(nx)} ${f1(ny)}`; px = nx; py = ny; }
        el('path', { d, stroke: c, 'stroke-width': s * 0.35, fill: 'none', 'stroke-linecap': 'round' }, layers[depth]);
      } else if (r() < 0.25) {
        el('circle', { cx: f1(x), cy: f1(y), r: f1(s * 0.35), fill: c }, layers[depth]);
      } else {
        // a foil square seen at an angle: squash it and add a highlight half
        const sq = 0.25 + r() * 0.75;
        const gg = el('g', { transform: `translate(${f1(x)} ${f1(y)}) rotate(${f1(rot)}) scale(1 ${sq.toFixed(2)})` }, layers[depth]);
        el('rect', { x: -s / 2, y: -s / 2, width: s, height: s * 0.7, fill: c }, gg);
        el('rect', { x: -s / 2, y: -s / 2, width: s / 2, height: s * 0.7, fill: '#fff', opacity: 0.25 }, gg);
      }
    }
  }

  function bokeh(svg, o = {}) {
    const [w, h] = fit(svg);
    const r = rng(o.seed || 12);
    const id = 'bk' + (++uid);
    defs(svg).innerHTML += `<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${o.blur ?? 2}"/></filter>`;
    const colors = o.colors || ['#FFD27A', '#FFB45A', '#FFF0C8'];
    const g = el('g', { filter: `url(#${id})` }, svg);
    for (let i = 0; i < (o.n || 40); i++) {
      const x = r() * w, y = (o.y0 ?? 0) * h + r() * ((o.y1 ?? 1) - (o.y0 ?? 0)) * h;
      const rad = (o.min || 8) + Math.pow(r(), 2) * ((o.max || 40) - (o.min || 8));
      const c = colors[Math.floor(r() * colors.length)];
      el('circle', { cx: f1(x), cy: f1(y), r: f1(rad), fill: c, opacity: (0.12 + r() * (o.alpha ?? 0.35)).toFixed(2), stroke: c, 'stroke-opacity': 0.5, 'stroke-width': 1.5 }, g);
    }
  }

  window.Scene = { rng, el, fit, trees, ground, cane, knit, bursts, confetti, bokeh, spline, dot };
})();
