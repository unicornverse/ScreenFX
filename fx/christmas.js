/* Screenick effect module — registers into the runtime in content.js. */
(() => {
  const sfx = window.__screenick;
  if (!sfx || !sfx.kit) return;
  const { rand, clamp, el, listen, loop, canvasLayer, easeOut3, easeIn2, breathe, pageLuminance, blocks } = sfx.kit;

  /* ========================================================================
   * CHRISTMAS: dusk falls on the page, a string of lights drops in across
   *    the top, snow starts, presents tumble into two little piles in the
   *    bottom corners and Santa's sleigh glides across the sky, dropping
   *    more presents as it passes. Click a present and something pops out;
   *    click Santa and he shows off.
   *
   *    The brief is a "look at this!" moment that still leaves the page
   *    usable, so the middle of the screen stays clear: lights at the top,
   *    presents in the bottom corners, the sleigh in the upper third.
   *
   *    DUSK. A cool blue wash plus backdrop brightness/saturation over the
   *    LIVE page. Text stays readable; white snow and glowing bulbs get
   *    something darker than pure white to sit on.
   *
   *    SNOW. One typed-array pool, three depths, a few six-armed crystals,
   *    a slow shared wind. On bright pages every flake has a faint cool rim.
   *
   *    SETTLING. The bottom of the window is a drift: a 1-D heightfield that
   *    rises with time (higher against the window edges) and bumps up where
   *    near flakes land. Solid page elements get thin baked snow caps.
   *
   *    LIGHTS. Catenary spans (y = a cosh(x / a)) drop in on an underdamped
   *    spring, bulbs swing like pendulums, then power on bulb by bulb.
   *
   *    PRESENTS. Square boxes, tall ones, flat ones and round hatboxes, in
   *    striped, dotted, starry, checked or plain paper, each pre-rendered
   *    once (body, lid, bow). They fall, bounce with squash, settle on a
   *    spring and stack on planned spots in two corner piles. Resting
   *    presents hop or rattle now and then (something inside wants out) and
   *    lift and wiggle on hover. A click pops the lid off and one of seven
   *    surprises comes out of the open box, each on springs: a jack-in-the-
   *    box, a wobbling snowman, a candy cane, a gingerbread man who jumps
   *    out and hops off, a burst of little stars, a teddy peeking over the
   *    rim, or a fountain of coins and candies. A shuffled bag keeps the
   *    first seven clicks all different. The opened box fades and its spot
   *    is free for Santa to refill.
   *
   *    SANTA. A warm illustrated sleigh (red body, gold curled runners, a
   *    sack of presents, Santa waving with a white beard and floppy hat)
   *    pulled by Rudolph and two or three pairs of reindeer with antlers,
   *    harness and galloping legs. Each piece follows the lead's path at a
   *    fixed distance along it (a ring buffer of the path), so the team
   *    banks through the curve and through loops like a real train.
   *    A pass takes 6.5-9 s: a gentle dip across the upper third, slowest
   *    in the middle, with a floating bob. Short settings show the first
   *    part of the arc and then the team climbs away in the outro rather
   *    than speeding up. Long settings bring him back the other way.
   *    Passing over a pile he tosses presents from the sack: they tumble,
   *    home in on a free spot and land with the normal present physics.
   *    "Ho ho ho!" pops up in a speech bubble mid-pass. Clicking him makes
   *    him loop-the-loop (odd clicks) or empty the sack (even clicks).
   *    Sprites carry a soft halo so he reads on light and dark pages.
   *
   *    REDUCED MOTION. Few slow flakes, lights fade in and glow steadily,
   *    presents fade in already in place, one slow sleigh glide with no
   *    bob, gallop, drops or loops; surprises rise gently.
   *
   *    TIMING. Intro (lights, first snow, first present) at natural speed,
   *    hold via ctx.fit, then the outro: lights retract up, Santa climbs out
   *    of the sky, snow and drift fade, presents fade, dusk lifts.
   * ====================================================================== */

  const TAU = Math.PI * 2;
  const FALL = 1, REST = 2, POP = 3;

  const mkCanvas = (w, h) => {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
    return c;
  };

  /* Step response of a damped spring (0 -> 1), w in rad/s. zeta < 1 overshoots. */
  const spring = (ms, w, z) => {
    if (ms <= 0) return 0;
    const t = ms / 1000, wd = w * Math.sqrt(1 - z * z);
    return 1 - Math.exp(-z * w * t) * (Math.cos(wd * t) + (z * w / wd) * Math.sin(wd * t));
  };

  /* Mean luminance of the snapshot, else the page background. */
  function meanLum(snap) {
    if (snap) {
      try {
        const c = mkCanvas(16, 9), g = c.getContext('2d', { willReadFrequently: true });
        g.drawImage(snap, 0, 0, 16, 9);
        const d = g.getImageData(0, 0, 16, 9).data;
        let s = 0;
        for (let i = 0; i < d.length; i += 4) s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        return s / (d.length / 4) / 255;
      } catch (err) { /* tainted or odd image: fall through */ }
    }
    return pageLuminance();
  }

  /* ---- sprites (built once) ---------------------------------------------- */

  // Soft round flake. `rim` adds a faint cool edge for bright pages.
  function dotSprite(rim, soft) {
    const S = 32, c = mkCanvas(S, S), g = c.getContext('2d');
    const gr = g.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(soft ? 0.22 : 0.4, 'rgba(255,255,255,0.96)');
    if (rim) {
      gr.addColorStop(soft ? 0.5 : 0.55, 'rgba(226,236,250,0.75)');
      gr.addColorStop(soft ? 0.72 : 0.7, 'rgba(130,156,196,0.16)');
      gr.addColorStop(1, 'rgba(130,156,196,0)');
    } else {
      gr.addColorStop(soft ? 0.6 : 0.62, 'rgba(255,255,255,0.32)');
      gr.addColorStop(1, 'rgba(255,255,255,0)');
    }
    g.fillStyle = gr;
    g.fillRect(0, 0, S, S);
    return c;
  }

  // Six-armed stellar crystal with barbs at 60 degrees.
  function crystalSprite(rim) {
    const S = 64, c = mkCanvas(S, S), g = c.getContext('2d');
    g.translate(32, 32);
    g.lineCap = 'round';
    const arms = () => {
      g.beginPath();
      for (let k = 0; k < 6; k++) {
        const a = k * Math.PI / 3, ca = Math.cos(a), sa = Math.sin(a);
        g.moveTo(0, 0); g.lineTo(ca * 27, sa * 27);
        for (const [d, l] of [[11, 9], [19, 6]]) {
          const px = ca * d, py = sa * d;
          for (const s of [-1, 1]) {
            const b = a + s * Math.PI / 3;
            g.moveTo(px, py); g.lineTo(px + Math.cos(b) * l, py + Math.sin(b) * l);
          }
        }
      }
    };
    arms();
    if (rim) { g.strokeStyle = 'rgba(110,138,182,0.55)'; g.lineWidth = 8.5; g.stroke(); }
    g.strokeStyle = 'rgba(255,255,255,0.97)'; g.lineWidth = 4.6; g.stroke();
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(0, 0, 4.5, 0, TAU); g.fill();
    return c;
  }

  function glowSprite(rgb, a) {
    const S = 64, c = mkCanvas(S, S), g = c.getContext('2d');
    const col = (k) => `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(a * k).toFixed(3)})`;
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, col(1)); gr.addColorStop(0.22, col(0.6)); gr.addColorStop(0.55, col(0.16)); gr.addColorStop(1, col(0));
    g.fillStyle = gr; g.fillRect(0, 0, S, S);
    return c;
  }

  // Four-pointed twinkle with a soft halo.
  function sparkSprite(rgb) {
    const S = 32, c = mkCanvas(S, S), g = c.getContext('2d');
    g.translate(16, 16);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, 13);
    gr.addColorStop(0, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.55)`);
    gr.addColorStop(1, `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0)`);
    g.fillStyle = gr; g.fillRect(-16, -16, 32, 32);
    g.fillStyle = `rgb(${(rgb[0] + 255) >> 1},${(rgb[1] + 255) >> 1},${(rgb[2] + 255) >> 1})`;
    g.beginPath();
    g.moveTo(0, -15); g.quadraticCurveTo(1.4, -1.4, 15, 0); g.quadraticCurveTo(1.4, 1.4, 0, 15);
    g.quadraticCurveTo(-1.4, 1.4, -15, 0); g.quadraticCurveTo(-1.4, -1.4, 0, -15);
    g.fill();
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(0, 0, 2.4, 0, TAU); g.fill();
    return c;
  }

  function starSprite(dpr) {
    const S = 48, c = mkCanvas(S * dpr, S * dpr), g = c.getContext('2d');
    g.scale(dpr, dpr); g.translate(24, 25);
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 8.8 : 21, a = -Math.PI / 2 + i * Math.PI / 5;
      g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.closePath();
    const gr = g.createRadialGradient(-5, -7, 1, 0, 0, 22);
    gr.addColorStop(0, '#fffbe0'); gr.addColorStop(0.4, '#ffd43f'); gr.addColorStop(1, '#e3940f');
    g.fillStyle = gr; g.fill();
    g.lineJoin = 'round'; g.lineWidth = 1.6; g.strokeStyle = '#a7600a'; g.stroke();
    return { c, w: S, h: S };
  }

  function caneSprite(dpr) {
    const Wc = 40, Hc = 64, c = mkCanvas(Wc * dpr, Hc * dpr), g = c.getContext('2d');
    g.scale(dpr, dpr);
    const path = () => { g.beginPath(); g.moveTo(14, 59); g.lineTo(14, 21); g.arc(23, 21, 9, Math.PI, 0); g.lineTo(32, 27); };
    g.lineJoin = 'round';
    path(); g.lineCap = 'round'; g.strokeStyle = '#7a0f1e'; g.lineWidth = 11; g.stroke();
    g.strokeStyle = '#fffaf4'; g.lineWidth = 8.4; g.stroke();
    g.setLineDash([5.2, 5.2]); g.lineCap = 'butt'; g.strokeStyle = '#d8202f'; g.stroke();
    g.setLineDash([]);
    g.translate(-2.2, -0.6); g.lineCap = 'round'; g.strokeStyle = 'rgba(255,255,255,0.55)'; g.lineWidth = 1.8; g.stroke();
    return { c, w: Wc, h: Hc };
  }

  const INK = '#3a1c17';

  /* A sprite drawn in CSS units inside the box (x0, y0, w, h), rendered at
     `scale` device px per unit. `halo` adds a soft outer glow around the
     silhouette so a shape reads on any background. */
  function bake(x0, y0, w, h, scale, draw, halo, blur) {
    const pad = halo ? 8 : 2;
    const c = mkCanvas((w + pad * 2) * scale, (h + pad * 2) * scale), g = c.getContext('2d');
    g.setTransform(scale, 0, 0, scale, (pad - x0) * scale, (pad - y0) * scale);
    g.lineJoin = 'round'; g.lineCap = 'round';
    draw(g);
    let out = c;
    if (halo) {
      out = mkCanvas(c.width, c.height);
      const q = out.getContext('2d');
      q.shadowColor = halo; q.shadowBlur = (blur || 4) * scale;
      q.drawImage(c, 0, 0); q.drawImage(c, 0, 0);
    }
    return { c: out, x: x0 - pad, y: y0 - pad, w: w + pad * 2, h: h + pad * 2 };
  }

  // Stroke every sub-path thick in ink, then fill: overlapping circles read
  // as one outlined blob (the inner seams are covered by the fill).
  function inkFill(g, fill, lw) {
    g.lineWidth = lw || 2.6; g.strokeStyle = INK; g.stroke();
    g.fillStyle = fill; g.fill();
  }

  function star5(g, x, y, r, inner) {
    g.moveTo(x, y - r);
    for (let i = 1; i < 10; i++) {
      const rr = i % 2 ? r * (inner || 0.45) : r, a = -Math.PI / 2 + i * Math.PI / 5;
      g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    g.closePath();
  }

  /* ---- presents ---------------------------------------------------------- */

  const PAPERS = [
    { paper: '#c62835', alt: '#df4a57', mark: '#ffe7a8', ribbons: [['#f3c14b', '#a8791f'], ['#f4efe2', '#b9b19a'], ['#1d7a4c', '#0f4a2c']] },
    { paper: '#1d7a4c', alt: '#2f9a63', mark: '#eaf7e6', ribbons: [['#f4efe2', '#b9b19a'], ['#e23b4a', '#8e1824'], ['#f3c14b', '#a8791f']] },
    { paper: '#2457a8', alt: '#3f74c6', mark: '#ffe08a', ribbons: [['#eef2f7', '#a3b0c2'], ['#f3c14b', '#a8791f'], ['#e23b4a', '#8e1824']] },
    { paper: '#e0a526', alt: '#f2c55c', mark: '#fff3c9', ribbons: [['#b5172b', '#7d0f1d'], ['#1d7a4c', '#0f4a2c']] },
    { paper: '#f3efe6', alt: '#e7d3cf', mark: '#d64550', ribbons: [['#c62835', '#8e1824'], ['#1d7a4c', '#0f4a2c'], ['#2457a8', '#173a72']] },
    { paper: '#6b3fa0', alt: '#8459b9', mark: '#ffe08a', ribbons: [['#f3c14b', '#a8791f'], ['#f4efe2', '#b9b19a']] },
    { paper: '#138482', alt: '#24a39f', mark: '#f6fbf8', ribbons: [['#f4efe2', '#b9b19a'], ['#e23b4a', '#8e1824']] },
    { paper: '#e2588f', alt: '#ef7ba8', mark: '#ffffff', ribbons: [['#ffffff', '#c7a3b5'], ['#f3c14b', '#a8791f']] }
  ];

  // 0 stripes, 1 dots, 2 stars, 3 checks, 4 pinstripes
  function paperPattern(b, w, h, pal, pat) {
    if (pat === 0) {
      b.fillStyle = pal.alt;
      for (let x = -h; x < w + h; x += 13) {
        b.beginPath(); b.moveTo(x, 0); b.lineTo(x + 5.5, 0); b.lineTo(x + 5.5 + h, h); b.lineTo(x + h, h); b.fill();
      }
    } else if (pat === 1) {
      b.fillStyle = pal.mark; b.globalAlpha = 0.8;
      b.beginPath();
      for (let y = 6, r = 0; y < h; y += 10, r++) {
        for (let x = 5 + (r % 2) * 5; x < w; x += 10) { b.moveTo(x + 2.3, y); b.arc(x, y, 2.3, 0, TAU); }
      }
      b.fill(); b.globalAlpha = 1;
    } else if (pat === 2) {
      b.fillStyle = pal.mark; b.globalAlpha = 0.85;
      b.beginPath();
      for (let y = 8, r = 0; y < h + 6; y += 15, r++) {
        for (let x = 7 + (r % 2) * 8; x < w + 6; x += 16) star5(b, x, y, 4.2);
      }
      b.fill(); b.globalAlpha = 1;
    } else if (pat === 3) {
      b.fillStyle = pal.alt; b.globalAlpha = 0.75;
      for (let x = 3; x < w; x += 14) b.fillRect(x, 0, 6, h);
      for (let y = 3; y < h; y += 14) b.fillRect(0, y, w, 6);
      b.globalAlpha = 0.5; b.fillStyle = pal.mark;
      for (let x = 5.5; x < w; x += 14) b.fillRect(x, 0, 1, h);
      b.globalAlpha = 1;
    } else {
      b.fillStyle = pal.mark; b.globalAlpha = 0.32;
      for (let x = 4; x < w; x += 8) b.fillRect(x, 0, 1.6, h);
      b.globalAlpha = 1;
    }
  }

  // kind: 0 box, 1 tall, 2 flat, 3 round hatbox. Body, lid and bow sprites.
  function giftArt(kind, w, h, pal, rib, pat, dpr) {
    const hat = kind === 3;
    const lidH = Math.round(hat ? Math.max(17, h * 0.3) : kind === 2 ? h * 0.34 : kind === 1 ? h * 0.15 : h * 0.22);
    const bodyH = h - lidH + 2;                                    // body tucks under the lid
    const lw = w * (hat ? 1.06 : 1.08), rw = clamp(w * 0.15, 5, 11);
    const ry = hat ? w * 0.1 : 0, ry2 = hat ? Math.min(lw * 0.1, (lidH - 6) / 2) : 0;

    const body = mkCanvas(w * dpr, bodyH * dpr), b = body.getContext('2d');
    b.scale(dpr, dpr);
    const outline = () => {
      b.beginPath();
      if (hat) { b.moveTo(0, 0); b.lineTo(w, 0); b.lineTo(w, bodyH - ry); b.ellipse(w / 2, bodyH - ry, w / 2, ry - 0.6, 0, 0, Math.PI); b.closePath(); }
      else b.rect(0, 0, w, bodyH);
    };
    b.save(); outline(); b.clip();
    b.fillStyle = pal.paper; b.fillRect(0, 0, w, bodyH);
    paperPattern(b, w, bodyH, pal, pat);
    let gr = b.createLinearGradient(0, 0, w, 0);
    if (hat) {                                                      // a cylinder
      gr.addColorStop(0, 'rgba(0,0,0,0.22)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.18)');
      gr.addColorStop(0.62, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.3)');
    } else {                                                        // lit from the left
      gr.addColorStop(0, 'rgba(255,255,255,0.14)'); gr.addColorStop(0.5, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.22)');
    }
    b.fillStyle = gr; b.fillRect(0, 0, w, bodyH);
    b.fillStyle = rib[0];
    b.fillRect(w / 2 - rw / 2, 0, rw, bodyH);
    if (!hat) b.fillRect(0, bodyH * 0.52 - rw / 2, w, rw);
    b.fillStyle = 'rgba(0,0,0,0.16)';
    b.fillRect(w / 2 + rw / 2 - 1.4, 0, 1.4, bodyH);
    if (!hat) b.fillRect(0, bodyH * 0.52 + rw / 2 - 1.4, w, 1.4);
    b.fillStyle = 'rgba(255,255,255,0.35)';
    b.fillRect(w / 2 - rw / 2, 0, 1.2, bodyH);
    gr = b.createLinearGradient(0, 0, 0, 8);                        // the lid's shadow
    gr.addColorStop(0, 'rgba(0,0,0,0.34)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    b.fillStyle = gr; b.fillRect(0, 0, w, 8);
    if (!hat) { b.fillStyle = 'rgba(0,0,0,0.2)'; b.fillRect(0, bodyH - 2, w, 2); }
    b.restore();
    outline(); b.lineWidth = 1; b.strokeStyle = 'rgba(0,0,0,0.28)'; b.stroke();

    const lid = mkCanvas(lw * dpr, lidH * dpr), l = lid.getContext('2d');
    l.scale(dpr, dpr);
    if (hat) {
      l.beginPath();
      l.moveTo(0, ry2); l.lineTo(0, lidH - ry2); l.ellipse(lw / 2, lidH - ry2, lw / 2, ry2 - 0.5, 0, Math.PI, 0, true);
      l.lineTo(lw, ry2); l.ellipse(lw / 2, ry2, lw / 2, ry2 - 0.5, 0, 0, Math.PI, true);
      l.closePath();
      l.fillStyle = pal.paper; l.fill();
      l.save(); l.clip();
      gr = l.createLinearGradient(0, 0, lw, 0);
      gr.addColorStop(0, 'rgba(0,0,0,0.2)'); gr.addColorStop(0.3, 'rgba(255,255,255,0.2)'); gr.addColorStop(1, 'rgba(0,0,0,0.3)');
      l.fillStyle = gr; l.fillRect(0, 0, lw, lidH);
      l.fillStyle = rib[0]; l.fillRect(lw / 2 - rw / 2, 0, rw, lidH);
      l.restore();
      l.beginPath(); l.ellipse(lw / 2, ry2, lw / 2, ry2 - 0.5, 0, 0, TAU);      // the round top
      l.fillStyle = pal.alt; l.fill();
      l.fillStyle = 'rgba(255,255,255,0.22)'; l.fill();
      l.save(); l.clip(); l.fillStyle = rib[0]; l.fillRect(lw / 2 - rw / 2, 0, rw, ry2 * 2); l.restore();
      l.lineWidth = 1; l.strokeStyle = 'rgba(0,0,0,0.28)'; l.stroke();
    } else {
      l.fillStyle = pal.paper;
      l.beginPath(); l.roundRect(0, 0, lw, lidH, 2.5); l.fill();
      gr = l.createLinearGradient(0, 0, 0, lidH);
      gr.addColorStop(0, 'rgba(255,255,255,0.28)'); gr.addColorStop(0.45, 'rgba(255,255,255,0.04)'); gr.addColorStop(1, 'rgba(0,0,0,0.22)');
      l.fillStyle = gr; l.fill();
      l.fillStyle = rib[0]; l.fillRect(lw / 2 - rw / 2, 0, rw, lidH);
      l.fillStyle = 'rgba(0,0,0,0.14)'; l.fillRect(lw / 2 + rw / 2 - 1.4, 0, 1.4, lidH);
      l.lineWidth = 1; l.strokeStyle = 'rgba(0,0,0,0.25)'; l.strokeRect(0.5, 0.5, lw - 1, lidH - 1);
    }

    // Bow: two loops, a knot, two notched tails. Anchor = (BW/2, BH*0.72).
    const BW = kind === 2 ? Math.min(w * 0.56, 50) : kind === 1 ? w * 0.95 : w * (hat ? 0.66 : 0.72), BH = BW * 0.61;
    const bow = mkCanvas(BW * dpr, BH * dpr), o = bow.getContext('2d');
    o.scale(dpr, dpr);
    const cx = BW / 2, ky = BH * 0.66, kr = Math.max(3, rw * 0.5);
    o.fillStyle = rib[0]; o.strokeStyle = rib[1]; o.lineWidth = 1; o.lineJoin = 'round';
    for (const s of [-1, 1]) {                                   // tails
      o.beginPath();
      o.moveTo(cx + s * kr * 0.3, ky);
      o.lineTo(cx + s * BW * 0.3, BH - 1);
      o.lineTo(cx + s * BW * 0.21, BH - 4.5);
      o.lineTo(cx + s * BW * 0.15, BH - 1);
      o.closePath(); o.fill(); o.stroke();
    }
    for (const s of [-1, 1]) {                                   // loops
      o.beginPath();
      o.ellipse(cx + s * BW * 0.24, ky - BH * 0.26, BW * 0.24, BH * 0.25, s * -0.42, 0, TAU);
      o.fill(); o.stroke();
      o.fillStyle = 'rgba(0,0,0,0.2)';
      o.beginPath(); o.ellipse(cx + s * BW * 0.22, ky - BH * 0.25, BW * 0.1, BH * 0.09, s * -0.42, 0, TAU); o.fill();
      o.fillStyle = rib[0];
    }
    o.beginPath(); o.arc(cx, ky - 1, kr, 0, TAU); o.fill(); o.stroke();
    o.fillStyle = 'rgba(255,255,255,0.4)';
    o.beginPath(); o.arc(cx - kr * 0.3, ky - 1 - kr * 0.35, kr * 0.35, 0, TAU); o.fill();

    return { kind, body, lid, bow, w, h, lw, lidH, bodyH, BW, BH, hat, ry, ry2, pal };
  }

  /* ---- surprises (anchor noted per sprite) ------------------------------- */

  // Jack-in-the-box head. Anchor (0,0) = the neck, where the spring meets the ruff.
  function drawJack(g) {
    const RUFF = ['#ffffff', '#e23b4a', '#ffffff', '#ffd23f', '#ffffff', '#3d8bff', '#ffffff'];
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < 7; i++) {
        const x = -15 + i * 5, y = -2 + Math.abs(x) * 0.1;
        g.beginPath(); g.arc(x, y, 4.4, 0, TAU);
        if (pass === 0) { g.lineWidth = 2.4; g.strokeStyle = INK; g.stroke(); } else { g.fillStyle = RUFF[i]; g.fill(); }
      }
    }
    g.beginPath(); g.arc(0, -16, 12.5, 0, TAU); inkFill(g, '#ffe0c2', 2.4);
    g.beginPath(); g.moveTo(-11, -25); g.lineTo(11, -25); g.lineTo(4, -50); g.closePath(); inkFill(g, '#7b3fc4', 2.4);
    g.save(); g.clip(); g.fillStyle = '#ffd23f'; g.fillRect(-12, -36, 24, 4); g.fillRect(-12, -45, 24, 3); g.restore();
    g.beginPath(); g.arc(4, -50, 4.2, 0, TAU); inkFill(g, '#ffd23f', 2);
    g.fillStyle = 'rgba(240,96,110,0.5)';
    g.beginPath(); g.arc(-7, -12, 3, 0, TAU); g.arc(7, -12, 3, 0, TAU); g.fill();
    g.beginPath(); g.arc(0, -14.5, 3.8, 0, TAU); inkFill(g, '#ea2a34', 1.6);
    g.fillStyle = 'rgba(255,255,255,0.7)'; g.beginPath(); g.arc(-1.2, -15.8, 1.1, 0, TAU); g.fill();
    g.fillStyle = INK; g.beginPath(); g.arc(-4.6, -20, 1.7, 0, TAU); g.arc(4.6, -20, 1.7, 0, TAU); g.fill();
    g.beginPath(); g.arc(0, -12.5, 6.4, 0.2 * Math.PI, 0.8 * Math.PI); g.lineWidth = 1.6; g.strokeStyle = INK; g.stroke();
  }

  // Mini snowman. Anchor (0,0) = bottom centre.
  function drawSnowman(g) {
    g.beginPath();                                                  // stick arms
    g.moveTo(-8, -31); g.lineTo(-20, -39); g.moveTo(-16, -36.5); g.lineTo(-17.5, -42);
    g.moveTo(8, -31); g.lineTo(20, -38); g.moveTo(16, -35.5); g.lineTo(19, -41);
    g.lineWidth = 3.4; g.strokeStyle = INK; g.stroke(); g.lineWidth = 1.8; g.strokeStyle = '#7a4a24'; g.stroke();
    g.beginPath(); g.arc(0, -12, 12, 0, TAU); g.moveTo(9, -30); g.arc(0, -30, 9, 0, TAU); g.moveTo(7, -44); g.arc(0, -44, 7.2, 0, TAU);
    g.lineWidth = 2.6; g.strokeStyle = '#4d6188'; g.stroke();
    const gr = g.createLinearGradient(-12, -52, 12, 0);
    gr.addColorStop(0, '#ffffff'); gr.addColorStop(1, '#d6e2f1');
    g.fillStyle = gr; g.fill();
    g.beginPath(); g.ellipse(0, -37.5, 8, 2.8, 0, 0, TAU); g.moveTo(3, -37); g.lineTo(7.5, -28); g.lineTo(3.5, -27.5); g.lineTo(1, -36);
    inkFill(g, '#e23b4a', 1.6);
    g.beginPath(); g.rect(-9.5, -52, 19, 2.8); g.rect(-6, -63, 12, 11.5); inkFill(g, '#24242c', 1.6);
    g.fillStyle = '#e23b4a'; g.fillRect(-6, -55, 12, 2.4);
    g.beginPath(); g.moveTo(1.5, -45.5); g.lineTo(11.5, -43.6); g.lineTo(1.5, -42); g.closePath(); inkFill(g, '#f28c28', 1.2);
    g.fillStyle = '#24242c';
    g.beginPath(); g.arc(-2.8, -47, 1.25, 0, TAU); g.arc(2.6, -47.2, 1.25, 0, TAU);
    g.arc(0, -31, 1.3, 0, TAU); g.arc(0, -26.5, 1.3, 0, TAU); g.arc(0, -15, 1.4, 0, TAU); g.fill();
  }

  // Gingerbread man. Anchor (0,0) = between the feet.
  function drawGinger(g) {
    const C = '#c0732f';
    g.beginPath();
    g.moveTo(-6, -26); g.lineTo(-15, -31); g.moveTo(6, -26); g.lineTo(15, -31);
    g.moveTo(-4, -13); g.lineTo(-8, -3); g.moveTo(4, -13); g.lineTo(8, -3);
    g.lineWidth = 10; g.strokeStyle = INK; g.stroke(); g.lineWidth = 7.4; g.strokeStyle = C; g.stroke();
    g.beginPath(); g.arc(0, -36, 8.5, 0, TAU); g.moveTo(8.5, -20); g.ellipse(0, -20, 8.5, 10, 0, 0, TAU);
    inkFill(g, C, 2.6);
    g.beginPath();                                                  // icing
    g.moveTo(-13.4, -33.6); g.lineTo(-12, -30.8); g.lineTo(-13.8, -28.6);
    g.moveTo(13.4, -33.6); g.lineTo(12, -30.8); g.lineTo(13.8, -28.6);
    g.moveTo(-9.8, -6.4); g.lineTo(-7, -5.6); g.lineTo(-5.2, -7.2);
    g.moveTo(9.8, -6.4); g.lineTo(7, -5.6); g.lineTo(5.2, -7.2);
    g.moveTo(-3.6, -33.2); g.quadraticCurveTo(0, -30.4, 3.6, -33.2);
    g.lineWidth = 1.5; g.strokeStyle = '#fff8ee'; g.stroke();
    g.fillStyle = '#3a1a0a';
    g.beginPath(); g.arc(-3, -38.2, 1.4, 0, TAU); g.arc(3, -38.2, 1.4, 0, TAU); g.fill();
    g.fillStyle = 'rgba(240,110,110,0.55)';
    g.beginPath(); g.arc(-5.4, -34.2, 1.6, 0, TAU); g.arc(5.4, -34.2, 1.6, 0, TAU); g.fill();
    g.beginPath(); g.arc(0, -23, 2.2, 0, TAU); inkFill(g, '#e23b4a', 1);
    g.beginPath(); g.arc(0, -16.6, 2.2, 0, TAU); inkFill(g, '#2fbf71', 1);
  }

  // Teddy peeking over the rim. Anchor (0,0) = the rim line, centred.
  function drawTeddy(g) {
    const C = '#b47a45';
    g.beginPath(); g.ellipse(0, 4, 14, 12, 0, 0, TAU); inkFill(g, C, 2.4);
    g.beginPath(); g.arc(-11, -31, 6, 0, TAU); g.moveTo(17, -31); g.arc(11, -31, 6, 0, TAU); g.moveTo(13, -21); g.arc(0, -21, 13, 0, TAU);
    inkFill(g, C, 2.6);
    g.fillStyle = '#e7b98d';
    g.beginPath(); g.arc(-11, -31, 3.2, 0, TAU); g.arc(11, -31, 3.2, 0, TAU); g.fill();
    g.beginPath(); g.ellipse(0, -15.5, 6.6, 5, 0, 0, TAU); g.fillStyle = '#efd3ac'; g.fill();
    g.beginPath(); g.ellipse(0, -18, 2.8, 2, 0, 0, TAU); g.fillStyle = '#3a2216'; g.fill();
    g.beginPath(); g.moveTo(0, -16); g.lineTo(0, -13.6); g.moveTo(-2.6, -12.8); g.quadraticCurveTo(0, -11.4, 2.6, -12.8);
    g.lineWidth = 1.1; g.strokeStyle = '#3a2216'; g.stroke();
    g.fillStyle = '#2a1a10';
    g.beginPath(); g.arc(-5, -24, 2, 0, TAU); g.arc(5, -24, 2, 0, TAU); g.fill();
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(-4.4, -24.7, 0.7, 0, TAU); g.arc(5.6, -24.7, 0.7, 0, TAU); g.fill();
    g.fillStyle = 'rgba(240,110,110,0.45)';
    g.beginPath(); g.arc(-8.4, -17.5, 2.2, 0, TAU); g.arc(8.4, -17.5, 2.2, 0, TAU); g.fill();
    g.beginPath(); g.moveTo(0, -6); g.lineTo(-7, -10); g.lineTo(-7, -2); g.closePath();
    g.moveTo(0, -6); g.lineTo(7, -10); g.lineTo(7, -2); g.closePath(); inkFill(g, '#e23b4a', 1.6);
    g.beginPath(); g.arc(0, -6, 2.2, 0, TAU); inkFill(g, '#c41d2c', 1.2);
  }
  function drawPaws(g) {
    g.beginPath(); g.ellipse(-10, 0, 5.4, 4.2, 0, 0, TAU); g.moveTo(15.4, 0); g.ellipse(10, 0, 5.4, 4.2, 0, 0, TAU);
    inkFill(g, '#b47a45', 2.2);
    g.fillStyle = '#e7b98d';
    g.beginPath(); g.ellipse(-10, 0.8, 2.6, 2, 0, 0, TAU); g.ellipse(10, 0.8, 2.6, 2, 0, 0, TAU); g.fill();
  }

  function drawCoin(g) {
    g.beginPath(); g.arc(0, 0, 8, 0, TAU);
    const gr = g.createRadialGradient(-3, -3, 1, 0, 0, 9);
    gr.addColorStop(0, '#fff4b8'); gr.addColorStop(0.5, '#ffcf3a'); gr.addColorStop(1, '#d08a0c');
    g.fillStyle = gr; g.fill(); g.lineWidth = 1.4; g.strokeStyle = '#8a5806'; g.stroke();
    g.beginPath(); g.arc(0, 0, 5.2, 0, TAU); g.lineWidth = 1; g.strokeStyle = 'rgba(138,88,6,0.55)'; g.stroke();
    g.beginPath(); star5(g, 0, 0.3, 3.4); g.fillStyle = 'rgba(160,100,8,0.55)'; g.fill();
  }
  function drawCandy(col) {
    return (g) => {
      g.beginPath();
      g.moveTo(-5, 0); g.lineTo(-12, -5); g.lineTo(-11, 0); g.lineTo(-12, 5); g.closePath();
      g.moveTo(5, 0); g.lineTo(12, -5); g.lineTo(11, 0); g.lineTo(12, 5); g.closePath();
      inkFill(g, col, 1.6);
      g.beginPath(); g.ellipse(0, 0, 6.5, 5, 0, 0, TAU); inkFill(g, col, 1.8);
      g.save(); g.clip();
      g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 1.8;
      g.beginPath(); for (let x = -8; x <= 8; x += 4.5) { g.moveTo(x - 3, 6); g.lineTo(x + 3, -6); } g.stroke();
      g.restore();
    };
  }

  /* ---- Santa's team (local units, facing +x, y down) --------------------- */

  // Sleigh with Santa and the sack. Origin = middle of the sleigh's floor.
  function drawSleigh(g) {
    // runners and struts (behind the body)
    g.beginPath();
    g.moveTo(-38, 8); g.lineTo(-40, 24); g.moveTo(26, 8); g.lineTo(28, 24);
    g.moveTo(-66, 16); g.quadraticCurveTo(-67, 24, -56, 24); g.lineTo(44, 24);
    g.bezierCurveTo(62, 24, 72, 12, 67, 3); g.bezierCurveTo(63, -3, 54, 2, 58, 8);
    g.lineWidth = 6.6; g.strokeStyle = INK; g.stroke();
    g.lineWidth = 3.8; g.strokeStyle = '#f2c14e'; g.stroke();
    g.lineWidth = 1.2; g.strokeStyle = 'rgba(255,250,220,0.8)'; g.stroke();

    // presents peeking out of the sack
    const box = (x, y, w, h, a, col, rib) => {
      g.save(); g.translate(x, y); g.rotate(a);
      g.beginPath(); g.rect(-w / 2, -h, w, h); inkFill(g, col, 2.2);
      g.fillStyle = rib; g.fillRect(-1.6, -h, 3.2, h); g.fillRect(-w / 2, -h * 0.55, w, 3);
      g.beginPath(); g.ellipse(-3, -h - 2, 3.4, 2.2, -0.4, 0, TAU); g.ellipse(3, -h - 2, 3.4, 2.2, 0.4, 0, TAU);
      g.fillStyle = rib; g.fill(); g.lineWidth = 1; g.strokeStyle = INK; g.stroke();
      g.restore();
    };
    box(-55, -50, 14, 15, -0.32, '#2fa060', '#f3c14b');
    box(-42, -52, 13, 21, 0.06, '#3d74d8', '#ffffff');
    box(-30, -50, 14, 13, 0.34, '#f2b630', '#d42a2a');
    // the sack
    g.beginPath();
    g.moveTo(-62, -2);
    g.bezierCurveTo(-72, -22, -66, -44, -58, -52);
    g.quadraticCurveTo(-42, -46, -24, -54);
    g.bezierCurveTo(-16, -40, -16, -18, -22, -2);
    g.closePath();
    inkFill(g, '#9a5b2c', 2.8);
    g.save(); g.clip();
    const sg = g.createLinearGradient(-68, 0, -18, 0);
    sg.addColorStop(0, 'rgba(0,0,0,0.25)'); sg.addColorStop(0.45, 'rgba(255,220,170,0.16)'); sg.addColorStop(1, 'rgba(0,0,0,0.2)');
    g.fillStyle = sg; g.fillRect(-75, -60, 60, 62);
    g.restore();
    g.beginPath(); g.moveTo(-50, -38); g.quadraticCurveTo(-46, -30, -48, -20); g.moveTo(-34, -40); g.quadraticCurveTo(-30, -30, -32, -22);
    g.lineWidth = 1.2; g.strokeStyle = 'rgba(58,28,23,0.5)'; g.stroke();

    // Santa's far arm on the reins
    g.beginPath(); g.moveTo(12, -36); g.quadraticCurveTo(20, -30, 26, -24);
    g.lineWidth = 9.4; g.strokeStyle = INK; g.stroke(); g.lineWidth = 6.6; g.strokeStyle = '#b81f2a'; g.stroke();
    g.beginPath(); g.arc(27, -23, 4.4, 0, TAU); inkFill(g, '#1f6d3a', 2);
    // body
    g.beginPath(); g.ellipse(3, -26, 17, 20, 0.12, 0, TAU);
    inkFill(g, '#d8282f', 2.8);
    g.save(); g.clip();
    const bg2 = g.createLinearGradient(-14, -40, 20, -6);
    bg2.addColorStop(0, 'rgba(255,255,255,0.18)'); bg2.addColorStop(1, 'rgba(0,0,0,0.25)');
    g.fillStyle = bg2; g.fillRect(-16, -48, 40, 44);
    g.fillStyle = '#fbfaf5'; g.fillRect(13, -46, 6, 40);             // coat front trim
    g.fillStyle = '#2a2224'; g.fillRect(-16, -17, 40, 6);           // belt
    g.restore();
    g.beginPath(); g.rect(11, -18.5, 9, 9); g.lineWidth = 2.4; g.strokeStyle = '#f2c14e'; g.stroke();
    // head group, drawn a little big for a friendlier look
    g.save(); g.translate(6, -40); g.scale(1.2, 1.2); g.translate(-6, 40);
    // beard
    g.beginPath();
    g.arc(7, -40, 10, 0, TAU); g.moveTo(9, -42); g.arc(1, -42, 8, 0, TAU); g.moveTo(21, -42); g.arc(14, -42, 7, 0, TAU);
    g.moveTo(15, -33); g.arc(8, -33, 7, 0, TAU);
    inkFill(g, '#fbfbf6', 2.6);
    // face
    g.beginPath(); g.arc(7, -53, 9.6, 0, TAU); inkFill(g, '#ffd6b5', 2.4);
    g.fillStyle = 'rgba(240,100,100,0.5)'; g.beginPath(); g.arc(13.4, -49.5, 3.2, 0, TAU); g.fill();
    // moustache, nose, eye, brow
    g.beginPath(); g.ellipse(11.5, -46.5, 5.4, 2.7, -0.15, 0, TAU); g.moveTo(9, -46.5); g.ellipse(4.6, -46.8, 4.6, 2.5, 0.25, 0, TAU);
    inkFill(g, '#fbfbf6', 2);
    g.beginPath(); g.arc(14.4, -51.2, 3, 0, TAU); inkFill(g, '#f39a86', 1.6);
    g.beginPath(); g.arc(10.4, -55.6, 2.3, 1.15 * Math.PI, 1.9 * Math.PI); g.lineWidth = 1.6; g.strokeStyle = INK; g.stroke();
    g.beginPath(); g.ellipse(10, -59.4, 3.4, 1.5, -0.1, 0, TAU); g.fillStyle = '#fbfbf6'; g.fill();
    // hat flopping back, brim and pompom
    g.beginPath();
    g.moveTo(-3, -60);
    g.bezierCurveTo(-4, -76, -14, -84, -24, -78);
    g.lineTo(-21, -74);
    g.bezierCurveTo(-10, -78, 6, -78, 17, -61);
    g.closePath();
    inkFill(g, '#d8282f', 2.6);
    g.beginPath(); g.roundRect(-6, -66, 26, 8.5, 4.2); inkFill(g, '#fbfbf6', 2.4);
    g.beginPath(); g.arc(-23.5, -77.5, 5.2, 0, TAU); inkFill(g, '#fbfbf6', 2.4);
    g.restore();

    // sleigh body, in front of Santa's lap
    g.beginPath();
    g.moveTo(-58, 10);
    g.lineTo(34, 10);
    g.bezierCurveTo(50, 10, 57, 0, 57, -10);
    g.bezierCurveTo(57, -20, 66, -25, 69, -18);
    g.bezierCurveTo(71, -12, 64, -9, 63, -14);
    g.bezierCurveTo(57, -3, 46, -6, 34, -6);
    g.lineTo(-30, -6);
    g.bezierCurveTo(-44, -6, -50, -20, -52, -32);
    g.bezierCurveTo(-54, -44, -67, -47, -70, -39);
    g.bezierCurveTo(-72, -31, -63, -29, -63, -35);
    g.bezierCurveTo(-66, -14, -63, 2, -58, 10);
    g.closePath();
    inkFill(g, '#c81d2c', 3);
    g.save(); g.clip();
    const sb = g.createLinearGradient(0, -40, 0, 12);
    sb.addColorStop(0, 'rgba(255,255,255,0.2)'); sb.addColorStop(0.5, 'rgba(255,255,255,0)'); sb.addColorStop(1, 'rgba(60,0,10,0.35)');
    g.fillStyle = sb; g.fillRect(-75, -50, 150, 64);
    g.restore();
    // gold trim along the top edge and a scroll on the side
    g.beginPath();
    g.moveTo(-62, -36); g.bezierCurveTo(-60, -20, -50, -2, -30, -2); g.lineTo(34, -2); g.bezierCurveTo(48, -2, 56, -6, 60, -14);
    g.lineWidth = 2.4; g.strokeStyle = '#f2c14e'; g.stroke();
    g.beginPath();
    g.moveTo(-40, 5); g.bezierCurveTo(-26, -2, -14, 8, 0, 3); g.bezierCurveTo(12, -1, 22, 7, 34, 3);
    g.moveTo(-6, 3.5); g.arc(-8, 3, 2.2, 0, TAU);
    g.lineWidth = 1.6; g.strokeStyle = '#f7d77a'; g.stroke();
    g.beginPath(); g.arc(-62, -36, 2.6, 0, TAU); g.arc(66, -17, 2.2, 0, TAU); g.fillStyle = '#f2c14e'; g.fill();
  }

  // One reindeer. Origin = middle of the body. Collar at (13,-4), nose at (36,-16.5).
  function drawDeer(g) {
    g.beginPath(); g.ellipse(-19, -5, 5, 3.2, -0.5, 0, TAU); inkFill(g, '#fbf7ee', 2.2);   // tail
    g.beginPath();                                                    // antlers
    g.moveTo(20, -24); g.quadraticCurveTo(17, -34, 10, -38); g.moveTo(16.4, -31); g.lineTo(21, -37.5); g.moveTo(13, -35.8); g.lineTo(12.4, -41.5);
    g.moveTo(24, -25); g.quadraticCurveTo(26, -35, 22, -41); g.moveTo(25.4, -31.5); g.lineTo(30.5, -36);
    g.lineWidth = 4.6; g.strokeStyle = INK; g.stroke(); g.lineWidth = 2.6; g.strokeStyle = '#dcb47c'; g.stroke();
    g.beginPath();
    g.ellipse(0, 0, 18, 8.6, 0, 0, TAU);
    g.moveTo(8, -6); g.lineTo(17, -21); g.lineTo(25, -17); g.lineTo(16, 0); g.closePath();
    g.moveTo(32, -19); g.ellipse(24, -19.5, 8, 6, 0.35, 0, TAU);
    g.moveTo(36.5, -16); g.ellipse(31, -16, 5.6, 4.2, 0.15, 0, TAU);
    g.moveTo(22.5, -24); g.ellipse(18, -24.5, 4.8, 2.2, -0.7, 0, TAU);
    inkFill(g, '#a86a3a', 2.6);
    g.beginPath(); g.ellipse(1, 4, 12, 3.4, 0, 0, TAU); g.fillStyle = '#e3c49a'; g.fill();
    g.beginPath(); g.ellipse(31, -15.6, 4.8, 3.4, 0.15, 0, TAU); g.fillStyle = '#c99668'; g.fill();
    g.beginPath(); g.ellipse(18, -24.5, 2.6, 1, -0.7, 0, TAU); g.fillStyle = '#e7b59a'; g.fill();
    g.fillStyle = 'rgba(255,255,255,0.18)'; g.beginPath(); g.ellipse(-2, -4, 12, 3, -0.05, 0, TAU); g.fill();
    g.beginPath(); g.arc(36, -16.5, 2.2, 0, TAU); g.fillStyle = '#2a160c'; g.fill();
    g.beginPath(); g.arc(24.6, -21.6, 1.6, 0, TAU); g.fillStyle = '#1c0f08'; g.fill();
    g.beginPath(); g.arc(25.1, -22.2, 0.55, 0, TAU); g.fillStyle = '#fff'; g.fill();
    // harness: chest strap with a bell, belly band
    g.beginPath(); g.moveTo(11, -9); g.quadraticCurveTo(15.5, -2, 12, 6); g.moveTo(-3, -8.6); g.lineTo(-3, 8.6);
    g.lineWidth = 5; g.strokeStyle = INK; g.stroke(); g.lineWidth = 3.2; g.strokeStyle = '#d42a2a'; g.stroke();
    g.beginPath(); g.arc(15, -1.5, 2.8, 0, TAU); g.moveTo(-0.6, -8.6); g.arc(-3, -8.6, 2.2, 0, TAU); inkFill(g, '#f2c14e', 1.4);
  }

  // Rounded speech bubble with a tail toward the speaker (left or right).
  function bubbleSprite(dpr, text, tailRight) {
    const font = '800 21px "Trebuchet MS","Segoe UI",system-ui,sans-serif';
    const m = mkCanvas(4, 4).getContext('2d');
    m.font = font;
    const tw = Math.ceil(m.measureText(text).width);
    const bw = tw + 32, bh = 40, tail = 14, P = 5;
    const w = bw + P * 2, h = bh + tail + P * 2;
    const c = mkCanvas(w * dpr, h * dpr), g = c.getContext('2d');
    g.scale(dpr, dpr);
    g.lineJoin = 'round';
    const tipX = tailRight ? P + bw - 10 : P + 10, tipY = P + bh + tail;
    const baseX = tailRight ? P + bw - 26 : P + 26;
    g.beginPath();
    g.roundRect(P, P, bw, bh, bh / 2);
    g.moveTo(baseX - 8, P + bh - 4); g.lineTo(tipX, tipY); g.lineTo(baseX + 8, P + bh - 4); g.closePath();
    g.lineWidth = 4.4; g.strokeStyle = '#7a1620'; g.stroke();
    g.fillStyle = '#ffffff'; g.fill();
    g.fillStyle = '#d61f30';
    g.font = font; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, P + bw / 2, P + bh / 2 + 1);
    return { c, w, h, tipX, tipY };
  }

  /* ---- page ledges ------------------------------------------------------- */

  /* Visible top edges of solid page elements, where snow could really sit.
     A trimmed take on confetti's shelves(): only things that look solid. */
  function ledges(W, H) {
    const out = [];
    const SOLID = { img: 1, video: 1, canvas: 1, picture: 1, svg: 1, button: 1, input: 1, textarea: 1, select: 1, table: 1, pre: 1, figure: 1, blockquote: 1 };
    let base = [];
    try { base = blocks({ max: 200, minSize: 44 }); } catch (err) { base = []; }
    for (let i = 0; i < base.length && out.length < 28; i++) {
      const b = base[i];
      if (!SOLID[b.tag] || b.h < 14 || b.y < 76 || b.y > H - 90) continue;   // clear of the lights and the drift
      let x0 = Math.max(0, b.x), x1 = Math.min(W, b.x + b.w);
      if (x1 - x0 < 44) continue;
      // the top edge must be the thing itself, not something covering it
      let ok = 0, node = null;
      for (let k = 1; k <= 3; k++) {
        const hit = document.elementFromPoint(x0 + (x1 - x0) * k / 4, b.y + 2);
        const n = hit && hit.closest ? hit.closest(b.tag) : null;
        if (n && !n.closest('#__screenick_root') && Math.abs(n.getBoundingClientRect().top - b.y) < 2) { ok++; node = n; }
      }
      if (ok < 2) continue;
      if (out.some((q) => Math.abs(q.y - b.y) < 3 && x0 < q.x1 && x1 > q.x0)) continue;
      const rad = Math.min(14, parseFloat(getComputedStyle(node).borderTopLeftRadius) || 0);
      x0 += rad * 0.7; x1 -= rad * 0.7;
      out.push({ x0, x1, y: b.y });
    }
    return out;
  }


  /* ======================================================================== */

  function christmas(stage, css, ctx) {
    const W = window.innerWidth, H = window.innerHeight;
    const reduced = ctx.reduced;
    const f = ctx.fit(1800, 1300, 500);
    const OUT_AT = f.intro + f.hold, OUT = f.outro;
    const total = OUT_AT + OUT;
    const k = f.k;                                    // < 1 when the intro is compressed

    const lum = meanLum(ctx.snapshot);
    const light = lum > 0.5;
    const ADD = light ? 'source-over' : 'lighter';    // additive glow only shows on dark pages
    const HALO = light ? 'rgba(255,255,255,0.95)' : 'rgba(255,236,212,0.6)';

    /* ---- dusk -------------------------------------------------------------- */
    const a0 = light ? 0.22 : 0.18, a1 = light ? 0.12 : 0.08, a2 = light ? 0.07 : 0.04;
    const dusk = el('div', 'sfx-xm-dusk',
      'position:absolute;inset:0;' +
      `background:linear-gradient(180deg,rgba(22,46,132,${a0}) 0%,rgba(30,56,138,${a1}) 48%,rgba(40,64,140,${a2}) 100%);` +
      '-webkit-backdrop-filter:brightness(.93) saturate(.9);backdrop-filter:brightness(.93) saturate(.9);');
    stage.appendChild(dusk);
    breathe(dusk, total, Math.round(900 * k), Math.round(OUT * 0.9));

    /* ---- layers: baked page caps under one live canvas --------------------- */
    const capL = canvasLayer(stage, 'sfx-xm-caps');
    const front = canvasLayer(stage, 'sfx-xm-live');
    const dpr = front.dpr;
    const lg = capL.g, g = front.g;

    const DOT = dotSprite(light, false), DOT_SOFT = dotSprite(light, true), CRYS = crystalSprite(light);
    const SPARK_GOLD = sparkSprite([255, 204, 80]), SPARK_WHITE = sparkSprite([200, 225, 255]);
    const STAR = starSprite(dpr), CANE = caneSprite(dpr);
    const gs = clamp(W / 1300, 0.78, 1.15);            // present / toy scale
    const TS = dpr * 1.25 * gs;                       // toy sprite resolution
    const JACK = bake(-22, -56, 44, 61, TS, drawJack, HALO, 3);
    const SNOWMAN = bake(-23, -65, 46, 66, TS, drawSnowman, HALO, 3);
    const GINGER = bake(-21, -46, 42, 48, TS, drawGinger, HALO, 3);
    const TEDDY = bake(-20, -39, 40, 56, TS, drawTeddy, HALO, 3);
    const PAWS = bake(-17, -6, 34, 12, TS, drawPaws, null);
    const COIN = bake(-9, -9, 18, 18, dpr * 1.2, drawCoin, null);
    const CANDY = ['#e23b4a', '#2fbf71', '#7b4fd8'].map((c) => bake(-13, -6, 26, 12, dpr * 1.2, drawCandy(c), null));

    /* ---- drift along the bottom ------------------------------------------- */
    const BIN = 4, nD = Math.ceil(W / BIN) + 2;
    const maxD = clamp(H * 0.065, 26, 64);
    const TAU_D = clamp(OUT_AT * 0.5, 1400, 10000);
    const dProf = new Float32Array(nD), dDep = new Float32Array(nD), hD = new Float32Array(nD);
    {
      const p1 = rand(0, TAU), p2 = rand(0, TAU);
      for (let i = 0; i < nD; i++) {
        const x = i * BIN;
        dProf[i] = 0.62 + 0.14 * Math.sin(x * 0.011 + p1) + 0.08 * Math.sin(x * 0.029 + p2) +
          0.42 * Math.exp(-x / 110) + 0.42 * Math.exp(-(W - x) / 110);  // drifts bank up against the walls
      }
    }
    const depCap = maxD * 0.35;
    const depositDrift = (bi, r) => {
      const a = r * 0.45;
      if (dDep[bi] < depCap) dDep[bi] += a;
      if (bi > 0) dDep[bi - 1] += a * 0.5;
      if (bi < nD - 1) dDep[bi + 1] += a * 0.5;
    };
    const driftGrad = g.createLinearGradient(0, H - maxD * 1.7, 0, H);
    driftGrad.addColorStop(0, '#ffffff'); driftGrad.addColorStop(0.55, '#f3f7fc'); driftGrad.addColorStop(1, '#d9e4f2');
    const rimCol = light ? 'rgba(96,124,170,0.5)' : 'rgba(170,196,236,0.55)';
    const GLINTS = 14, glI = new Int32Array(GLINTS), glP = new Float32Array(GLINTS);
    for (let i = 0; i < GLINTS; i++) { glI[i] = (Math.random() * nD) | 0; glP[i] = rand(0, TAU); }

    /* ---- snow caps on page ledges ------------------------------------------ */
    let L = [];
    try { L = ledges(W, H); } catch (err) { L = []; }
    const LBIN = 3, LCOL = 40;
    const lcols = [];
    for (let c = 0; c <= Math.ceil(W / LCOL); c++) lcols.push([]);
    L.forEach((q) => {
      q.n = Math.max(2, Math.ceil((q.x1 - q.x0) / LBIN) + 1);
      q.cap = clamp((q.x1 - q.x0) * 0.03, 3.5, 8);
      q.prof = new Float32Array(q.n); q.dep = new Float32Array(q.n);
      const T = 4, seed = rand(0, TAU);
      for (let i = 0; i < q.n; i++) {
        const e = Math.min(i, q.n - 1 - i) / T;
        q.prof[i] = (e >= 1 ? 1 : e * e * (3 - 2 * e)) * (0.86 + 0.14 * Math.sin(i * 0.55 + seed));
      }
      for (let c = Math.max(0, Math.floor(q.x0 / LCOL)); c <= Math.min(lcols.length - 1, Math.floor(q.x1 / LCOL)); c++) lcols[c].push(q);
    });
    const TAU_L = clamp(OUT_AT * 0.45, 1200, 9000);
    let lvL = 0, sdy = 0, capsDirty = true, lastCaps = -1e9, capsOp = 1;
    const sy0 = window.scrollY;
    if (L.length) {
      listen(window, 'scroll', () => {
        sdy = sy0 - window.scrollY;
        capL.cv.style.transform = 'translate3d(0,' + sdy + 'px,0)';
      }, { passive: true });
    }
    const drawCaps = () => {
      lg.setTransform(1, 0, 0, 1, 0, 0);
      lg.clearRect(0, 0, capL.cv.width, capL.cv.height);
      lg.setTransform(dpr, 0, 0, dpr, 0, 0);
      lg.fillStyle = '#fbfdff';
      lg.shadowColor = light ? 'rgba(24,44,84,0.36)' : 'rgba(0,0,0,0.4)';
      lg.shadowBlur = 3; lg.shadowOffsetY = 1;
      lg.beginPath();
      for (let j = 0; j < L.length; j++) {
        const q = L[j];
        lg.moveTo(q.x0, q.y + 0.5);
        for (let i = 0; i < q.n; i++) lg.lineTo(Math.min(q.x1, q.x0 + i * LBIN), q.y - (q.cap * lvL * q.prof[i] + q.dep[i]));
        lg.lineTo(q.x1, q.y + 0.5);
        lg.closePath();
      }
      lg.fill();
    };

    /* ---- snowflakes -------------------------------------------------------- */
    const N = reduced ? 36 : Math.round(clamp(W * H / 1e6 * 150, 110, 240));
    const NEAR0 = 0.38;                                // below: far layer, drawn behind everything
    const Fbx = new Float32Array(N), Fx = new Float32Array(N), Fy = new Float32Array(N), Fz = new Float32Array(N);
    const Fr = new Float32Array(N), Fvy = new Float32Array(N), FA = new Float32Array(N), Fw = new Float32Array(N);
    const Fph = new Float32Array(N), Frot = new Float32Array(N), Fvr = new Float32Array(N), Fpass = new Float32Array(N);
    const Fcr = new Uint8Array(N);
    for (let i = 0; i < N; i++) {
      const z = Math.pow(Math.random(), 1.25);
      Fz[i] = z;
      Fr[i] = 0.7 + 3.3 * Math.pow(z, 1.4) + rand(0, 0.4);
      Fvy[i] = (reduced ? 10 + 14 * z : 24 + 74 * z) * rand(0.85, 1.15);
      FA[i] = reduced ? rand(1, 4) : (5 + 22 * z) * rand(0.6, 1);
      Fw[i] = rand(0.45, 1.25) * (reduced ? 0.5 : 1);
      Fph[i] = rand(0, TAU);
      Fcr[i] = z > 0.45 && Math.random() < 0.15 ? 1 : 0;
      Frot[i] = rand(0, TAU); Fvr[i] = reduced ? 0 : rand(-0.9, 0.9);
      Fbx[i] = rand(-30, W + 30);
      Fy[i] = rand(-H * 0.6, H);
      Fpass[i] = Math.random();
    }
    const respawn = (i) => { Fy[i] = -rand(8, 60); Fbx[i] = rand(-30, W + 30); Fpass[i] = Math.random(); };

    /* ---- lights ------------------------------------------------------------ */
    const nS = clamp(Math.round(W / 430), 2, 5);
    const spanW = (W + 60) / nS;
    const BS = clamp(W / 1400, 0.95, 1.2);            // bulb scale
    const spans = [];
    const catA = (Ls, S) => {                         // a with a (cosh(L / 2a) - 1) = S
      let lo = Ls * 0.02, hi = Ls * 200;
      for (let it = 0; it < 60; it++) {
        const m = (lo + hi) / 2;
        if (m * (Math.cosh(Ls / (2 * m)) - 1) > S) lo = m; else hi = m;
      }
      return (lo + hi) / 2;
    };
    let ay = -9;
    for (let s = 0; s < nS; s++) {
      const y1 = s === nS - 1 ? -9 : rand(-4, 5);
      const sag = clamp(spanW * rand(0.12, 0.16), 30, 78);
      const a = catA(spanW, sag);
      spans.push({ x0: -30 + s * spanW, y0: ay, y1, L: spanW, sag, a, ch: Math.cosh(spanW / (2 * a)),
        delay: (reduced ? 0 : 140 + s * 110) * k, yOff: 0, sagNow: sag, drop: 0 });
      ay = y1;
    }
    const shape = (sp, u) => (sp.ch - Math.cosh((u - 0.5) * sp.L / sp.a)) / (sp.ch - 1);
    const BULB = [
      { lit: '#ff4b3e', dim: '#6e1a16', glow: glowSprite([255, 70, 52], 0.62) },
      { lit: '#3cf27c', dim: '#165a30', glow: glowSprite([60, 240, 120], 0.55) },
      { lit: '#ffd04a', dim: '#735412', glow: glowSprite([255, 200, 70], 0.6) },
      { lit: '#4c9dff', dim: '#183a72', glow: glowSprite([70, 150, 255], 0.62) }
    ];
    const bulbs = [];
    spans.forEach((sp) => {
      const m = Math.max(3, Math.round(sp.L / (50 * BS)));
      for (let j = 0; j < m; j++) {
        const i = bulbs.length;
        bulbs.push({ sp, u: (j + 0.5) / m, c: BULB[i % 4], i, tw: rand(0.6, 1.8), tp: rand(0, TAU), x: 0, y: 0, th: 0, v: 0 });
      }
    });
    const lastDrop = spans[nS - 1].delay;
    const POWER_AT = reduced ? 0 : lastDrop + 620 * k;
    const BL = 15 * BS, BR = 5 * BS;                  // bulb length, radius

    /* ---- presents ---------------------------------------------------------- */
    const GG = 2400;                                  // px/s^2
    const MAXG = 16;
    const KINDS = [0, 0, 0, 1, 1, 2, 2, 3, 3];
    let palI = (Math.random() * PAPERS.length) | 0;
    const makeArt = (stack) => {
      let kind = KINDS[(Math.random() * KINDS.length) | 0];
      if (stack && kind === 1) kind = 0;
      let w, h;
      if (kind === 0) { w = rand(52, 74); h = w * rand(0.76, 1.0); }
      else if (kind === 1) { w = rand(40, 50); h = w * rand(1.45, 1.7); }
      else if (kind === 2) { w = rand(72, 90); h = w * rand(0.4, 0.5); }
      else { w = rand(54, 66); h = w * rand(0.82, 0.95); }
      if (stack) { w *= 0.86; h *= 0.86; }
      palI = (palI + 1 + ((Math.random() * 3) | 0)) % PAPERS.length;
      const pal = PAPERS[palI];
      return giftArt(kind, w * gs, h * gs, pal, pal.ribbons[(Math.random() * pal.ribbons.length) | 0], (Math.random() * 5) | 0, dpr);
    };
    const mkGift = (art, x, at, spot) => ({
      at, state: 0, art, w: art.w, h: art.h, x, tx: x, home: false, grav: GG, y: -art.h - rand(30, 90),
      vx: 0, vy: rand(40, 140), th: rand(-0.45, 0.45), thV: rand(-2.4, 2.4), thT: 0, wa: 0, wigT: -1e9,
      q: 0, qv: 0, lift: 0, liftV: 0, alpha: 0, bounces: 0, under: null, covered: false,
      landT: 0, cap: 0, nextHop: 0, popT: 0, lx: 0, ly: 0, lvx: 0, lvy: 0, lth: 0, lw: 0,
      sk: 0, gbx: 0, gby: 0, gbvx: 0, gbvy: 0, gbq: 0, gbqv: 0, gbHop: 0, gbDir: 1, spot
    });

    // Two piles in the bottom corners, six planned spots each: two side by
    // side on the snow, one across them, one beside on the inside, one
    // across those, one beside on the outside (when there is room).
    const cxs = [Math.max(W * 0.11, 104), Math.min(W * 0.89, W - 104)];
    const ref = 64 * gs;
    const OFFS = [[-0.5, null], [0.5, null], [0, [0, 1]], [1.55, null], [1.03, [1, 3]], [-1.55, null]];
    const piles = [[], []];
    for (let side = 0; side < 2; side++) {
      const inn = side === 0 ? 1 : -1;
      for (let s = 0; s < OFFS.length; s++) {
        const x = cxs[side] + inn * OFFS[s][0] * ref;
        piles[side].push(x < 36 * gs || x > W - 36 * gs ? null : { x, below: OFFS[s][1], gf: null, side });
      }
    }
    const ORDER = [0, 1, 3, 2, 5, 4];
    const freeSpot = (side) => {
      const P = piles[side];
      for (let n = 0; n < ORDER.length; n++) {
        const s = P[ORDER[n]];
        if (!s || s.gf) continue;
        if (s.below) {
          const a = P[s.below[0]], b = P[s.below[1]];
          if (!a || !b || !a.gf || !b.gf) continue;
        }
        return s;
      }
      return null;
    };

    const gifts = [];
    {
      let nG = reduced ? 3 : clamp(Math.round(W / 240), 4, 8);
      const first = 950 * k, last = OUT_AT - 900;
      const avail = Math.max(0, last - first);
      nG = Math.max(1, Math.min(nG, 1 + Math.floor(avail / 480)));
      const spacing = nG > 1 ? Math.min(2000, avail / (nG - 1)) : 0;
      for (let i = 0; i < nG; i++) {
        const spot = piles[i % 2][(i / 2) | 0];
        if (!spot) continue;
        const art = makeArt(!!spot.below);
        const x = clamp(spot.x + rand(-4, 4), art.w / 2 + 4, W - art.w / 2 - 4);
        const gf = mkGift(art, x, first + i * spacing, spot);
        spot.gf = gf;
        gifts.push(gf);
      }
    }
    // presents Santa will drop, wrapped ahead of time so a drop costs nothing
    const spare = [];
    if (!reduced) for (let i = 0; i < 7; i++) spare.push(makeArt(i >= 5));

    const driftTopUnder = (x, half) => {
      const b0 = clamp(((x - half) / BIN) | 0, 0, nD - 1), b1 = clamp(((x + half) / BIN) | 0, 0, nD - 1);
      let m = 0;
      for (let b = b0; b <= b1; b++) if (hD[b] > m) m = hD[b];
      return H - m;
    };
    // where gf's bottom would rest: the drift, or the top of a present under it
    const support = (gf, prevY) => {
      let s = driftTopUnder(gf.x, gf.w * 0.3);
      gf.under = null;
      for (let j = 0; j < gifts.length; j++) {
        const o = gifts[j];
        if (o === gf || o.state !== REST) continue;
        if (Math.abs(o.x - gf.x) > o.w * 0.5 + gf.w * 0.3) continue;
        const top = o.y - o.h;
        if (top < prevY - 2) continue;                // it is beside us, not below
        if (top < s) { s = top; gf.under = o; }
      }
      return s;
    };

    /* ---- particles --------------------------------------------------------
       kinds: 0 sparkle, 1 confetti, 2 sleigh stardust, 3 mini star,
              4 coin, 5 candy (Pc = colour)                                   */
    const PMAX = 900;
    const Px = new Float32Array(PMAX), Py = new Float32Array(PMAX), Pvx = new Float32Array(PMAX), Pvy = new Float32Array(PMAX);
    const Pa = new Float32Array(PMAX), Pl = new Float32Array(PMAX), Pr = new Float32Array(PMAX), Pvr = new Float32Array(PMAX);
    const Ps = new Float32Array(PMAX), Pk = new Uint8Array(PMAX), Pc = new Uint8Array(PMAX);
    let pn = 0;
    const CONF = ['#e23b4a', '#2fbf71', '#ffd23f', '#3d8bff', '#ffffff', '#f07ad0', '#ff9f1c'];
    const emit = (kind, x, y, vx, vy, life, size, c) => {
      if (pn >= PMAX) return;
      const i = pn++;
      Px[i] = x; Py[i] = y; Pvx[i] = vx; Pvy[i] = vy; Pa[i] = 0; Pl[i] = life; Ps[i] = size; Pk[i] = kind; Pc[i] = c;
      Pr[i] = Math.random() * TAU;
      Pvr[i] = kind === 1 ? rand(-14, 14) : kind === 3 ? rand(-7, 7) : kind === 4 ? rand(8, 16) : kind === 5 ? rand(-9, 9) : 0;
    };
    const shower = (x, y, n, spread, up) => {        // coins and candies
      for (let i = 0; i < n; i++) {
        const coin = Math.random() < 0.55;
        emit(coin ? 4 : 5, x + rand(-6, 6), y, rand(-spread, spread), -rand(up * 0.6, up), rand(2200, 3000), coin ? rand(13, 17) : rand(20, 25), (Math.random() * 3) | 0);
      }
    };

    /* ---- pop: lid off, and a surprise --------------------------------------
       0 jack-in-the-box, 1 snowman, 2 candy cane, 3 gingerbread man,
       4 star burst, 5 teddy, 6 coins and candies                            */
    const SURP = reduced ? 2600 : 3300;
    const bag = [0, 1, 2, 3, 4, 5, 6];
    let bagI = bag.length;
    const nextSurprise = () => {
      if (bagI >= bag.length) {
        for (let i = bag.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0, x = bag[i]; bag[i] = bag[j]; bag[j] = x; }
        bagI = 0;
      }
      return bag[bagI++];
    };

    function pop(gf, t) {
      gf.state = POP; gf.popT = t;
      ctx.sound('gift-pop', { pan: clamp((gf.x / W) * 2 - 1, -1, 1) * 0.7 });
      const A = gf.art;
      gf.lx = gf.x; gf.ly = gf.y - gf.lift - gf.h + A.lidH * 0.5; gf.lth = gf.th;
      gf.lvx = reduced ? 0 : rand(-170, 170); gf.lvy = reduced ? 0 : -rand(560, 760); gf.lw = reduced ? 0 : rand(-8, 8);
      gf.qv += reduced ? 0 : 3.4;
      gf.sk = nextSurprise();
      const cx = gf.x, cy = gf.y - gf.lift - A.bodyH;
      if (!reduced) {
        for (let i = 0; i < 52; i++) {
          const a = -Math.PI / 2 + rand(-0.95, 0.95), sp = rand(260, 700);
          emit(1, cx + rand(-gf.w * 0.3, gf.w * 0.3), cy, Math.cos(a) * sp, Math.sin(a) * sp, rand(1300, 2100), rand(5, 9), (Math.random() * CONF.length) | 0);
        }
      }
      for (let i = 0; i < (reduced ? 8 : 22); i++) {
        const a = rand(0, TAU), sp = reduced ? rand(8, 30) : rand(80, 340);
        emit(0, cx, cy, Math.cos(a) * sp, Math.sin(a) * sp - (reduced ? 0 : 60), rand(700, 1300), rand(10, 20), Math.random() < 0.6 ? 0 : 1);
      }
      if (gf.sk === 3) {                                       // gingerbread: jumps out toward the middle
        gf.gbDir = gf.x < W / 2 ? 1 : -1;
        gf.gbHop = 0; gf.gbq = 0; gf.gbqv = 0;
        if (reduced) {
          gf.gbx = cx + gf.gbDir * (gf.w * 0.5 + 22 * gs); gf.gby = driftTopUnder(gf.gbx, 6) + 3;
          gf.gbvx = 0; gf.gbvy = 0; gf.gbHop = 9;
        } else {
          gf.gbx = cx; gf.gby = cy + 8; gf.gbvx = gf.gbDir * rand(120, 165); gf.gbvy = -rand(600, 680);
        }
      } else if (gf.sk === 4) {                                // star burst
        const n = reduced ? 5 : 18;
        for (let i = 0; i < n; i++) {
          const a = -Math.PI / 2 + rand(-1.3, 1.3), sp = reduced ? rand(20, 50) : rand(220, 520);
          emit(3, cx, cy, Math.cos(a) * sp, Math.sin(a) * sp, rand(1500, 2300), rand(12, 20), 0);
        }
      } else if (gf.sk === 6) {                                // coins and candies
        shower(cx, cy, reduced ? 6 : 26, reduced ? 40 : 210, reduced ? 120 : 820);
      }
    }

    /* ---- Santa ------------------------------------------------------------- */
    const sc = clamp(W / 1260, 0.68, 1.15);
    const NP = W >= 1000 ? 3 : 2;                     // pairs behind Rudolph
    const NE = NP + 2;                                // Rudolph, the pairs, the sleigh
    const SL = NE - 1;
    const ED = new Float32Array(NE);                  // distance behind the lead, along the path
    for (let e = 1; e <= NP; e++) ED[e] = e * 60 * sc;
    ED[SL] = (NP * 60 + 100) * sc;
    const trainLen = ED[SL] + 110 * sc;
    const EX = new Float32Array(NE), EY = new Float32Array(NE), EC = new Float32Array(NE), ES = new Float32Array(NE);
    const SLEIGH = bake(-74, -92, 148, 122, sc * dpr, drawSleigh, HALO, 4);
    const DEER = bake(-26, -44, 66, 54, sc * dpr, drawDeer, HALO, 3);
    const DEER_FAR = bake(-26, -44, 66, 54, sc * dpr, (q) => {
      drawDeer(q);
      q.globalCompositeOperation = 'source-atop'; q.fillStyle = 'rgba(40,18,30,0.26)'; q.fillRect(-30, -50, 80, 70);
    }, HALO, 3);
    const BUB_R = bubbleSprite(dpr, 'Ho ho ho!', false), BUB_L = bubbleSprite(dpr, 'Ho ho ho!', true);
    const NOSE = glowSprite([255, 40, 30], 0.95);
    const sDir = Math.random() < 0.5 ? 1 : -1;
    const span = W + 80 * sc + trainLen;
    const CROSS = reduced ? 14000 : clamp(span / 0.19, 7000, 9800);
    const passes = [];
    {
      let t0 = reduced ? 600 : total < 4500 ? 320 : 1200;
      for (let p = 0; p < (reduced ? 1 : 4); p++) {
        if (p > 0 && t0 + CROSS * 0.55 > OUT_AT) break;
        const dir = p % 2 ? -sDir : sDir;
        const yA = H * rand(0.2, 0.25), yB = H * rand(0.16, 0.2);
        passes.push({ t0, dir, x0: dir > 0 ? -40 * sc : W + 40 * sc, yA, yB, dip: H * rand(0.08, 0.11),
          off: -1, done: false, bubble: false, d0: 0, d1: 0, lastDrop: -1e9 });
        t0 += CROSS + 2400;
      }
    }
    // sound: sleigh bells for each pass, travelling the way the sleigh does
    for (const P of passes) {
      const len = Math.min(CROSS, total - P.t0);
      if (len > 600) ctx.sound('sleigh-bells', { delay: P.t0, duration: len, panFrom: -0.9 * P.dir, panTo: 0.9 * P.dir });
    }
    // path history of the lead, so every piece of the team follows it
    const HN = 1024, hx = new Float32Array(HN), hy = new Float32Array(HN), hs = new Float32Array(HN);
    let hHead = 0, hCount = 0, cDir = 1, SX = 0, SY = 0, TX = 0, TY = 0, LX = 0, LY = 0;
    const hPush = (x, y) => {
      if (!hCount) { hHead = 0; hx[0] = x; hy[0] = y; hs[0] = 0; hCount = 1; return; }
      const dx = x - hx[hHead], dy = y - hy[hHead], d = Math.sqrt(dx * dx + dy * dy);
      if (d < 0.5) return;
      const s = hs[hHead] + d;
      hHead = (hHead + 1) % HN; hx[hHead] = x; hy[hHead] = y; hs[hHead] = s;
      if (hCount < HN) hCount++;
    };
    const hSample = (d) => {                          // the point d px back along the path -> SX, SY
      const target = hs[hHead] - d;
      let j = hHead;
      for (let n = 1; n < hCount; n++) {
        const q = (j - 1 + HN) % HN;
        if (hs[q] <= target) {
          const fr = (target - hs[q]) / Math.max(1e-4, hs[j] - hs[q]);
          SX = hx[q] + (hx[j] - hx[q]) * fr; SY = hy[q] + (hy[j] - hy[q]) * fr;
          return;
        }
        j = q;
      }
      let ux = -cDir, uy = 0;                         // older than the record: extend straight back
      if (hCount > 1) {
        const q = (j + 1) % HN, dx = hx[j] - hx[q], dy = hy[j] - hy[q], l = Math.sqrt(dx * dx + dy * dy) || 1;
        ux = dx / l; uy = dy / l;
      }
      const back = hs[j] - target;
      SX = hx[j] + ux * back; SY = hy[j] + uy * back;
    };
    // local point of element e -> screen TX, TY
    const toScr = (e, lx, ly) => {
      const c = EC[e], s = ES[e];
      TX = EX[e] + cDir * sc * (c * lx - s * ly); TY = EY[e] + sc * (s * lx + c * ly);
    };
    const setT = (e, ox, oy) => {
      const c = EC[e], s = ES[e], a = cDir * sc * c, b = sc * s, cc = -cDir * sc * s, d = sc * c;
      g.setTransform(dpr * a, dpr * b, dpr * cc, dpr * d, dpr * (EX[e] + a * ox + cc * oy), dpr * (EY[e] + b * ox + d * oy));
    };
    const LOOP_MS = 1800;
    let loopT0 = -1, curPass = null, santaOn = false, santaClicks = 0, lastReact = -1e9;
    let bubT0 = -1e9, trailAcc = 0, slVx = 0, slPX = 0;
    const leadAt = (P, t) => {
      const u = (t - P.t0) / CROSS;
      const s = u < 1 ? u + 0.27 * Math.sin(TAU * u) / TAU : u;     // slowest mid-screen
      LX = P.x0 + P.dir * s * span;
      LY = P.yA + (P.yB - P.yA) * u + P.dip * Math.sin(Math.PI * clamp(u, 0, 1)) + (reduced ? 0 : 7 * Math.sin(t * 0.0031));
      if (loopT0 >= 0) {
        const m = clamp((t - loopT0) / LOOP_MS, 0, 1), th = TAU * (0.5 - 0.5 * Math.cos(Math.PI * m)), R = 64 * sc;
        LX += P.dir * R * Math.sin(th); LY -= R * (1 - Math.cos(th));
      }
      if (P.off >= 0 && t > P.off) {                   // climb out of the sky
        const e = (t - P.off) / 1000;
        LX += P.dir * (160 * e + 300 * e * e); LY -= 150 * e + 620 * e * e;
      }
    };
    const legs = (ph, col) => {
      g.beginPath();
      for (let n = 0; n < 4; n++) {
        const fr = n < 2, p = ph + (n & 1) * 0.8 + (fr ? 0 : Math.PI), sw = Math.sin(p);
        const hx0 = fr ? 10 : -12, hy0 = 4;
        const a1 = fr ? 0.95 + 0.45 * sw : -0.85 + 0.4 * sw;
        const a2 = fr ? a1 - 1.95 + 0.35 * sw : a1 - 0.55 + 0.3 * sw;
        const kx = hx0 + Math.sin(a1) * 8.5, ky = hy0 + Math.cos(a1) * 8.5;
        g.moveTo(hx0, hy0); g.lineTo(kx, ky); g.lineTo(kx + Math.sin(a2) * 8.5, ky + Math.cos(a2) * 8.5);
      }
      g.lineWidth = 4.8; g.strokeStyle = INK; g.stroke();
      g.lineWidth = 2.8; g.strokeStyle = col; g.stroke();
    };
    const waveArm = (t) => {
      const w = reduced ? 0 : Math.sin(t * 0.0095);
      const a1 = -2.1 + 0.12 * w, a2 = -1.75 + 0.55 * Math.sin(t * 0.0095 + 0.7) * (reduced ? 0 : 1);
      const ex = -6 + Math.cos(a1) * 12, ey = -35 + Math.sin(a1) * 12;
      const hx1 = ex + Math.cos(a2) * 11, hy1 = ey + Math.sin(a2) * 11;
      g.beginPath(); g.moveTo(-6, -35); g.lineTo(ex, ey); g.lineTo(hx1, hy1);
      g.lineWidth = 9.4; g.strokeStyle = INK; g.stroke();
      g.lineWidth = 6.6; g.strokeStyle = '#d8282f'; g.stroke();
      g.beginPath(); g.arc(ex + Math.cos(a2) * 8, ey + Math.sin(a2) * 8, 3.9, 0, TAU);
      g.lineWidth = 2.2; g.strokeStyle = INK; g.stroke(); g.fillStyle = '#fbfbf6'; g.fill();
      g.beginPath(); g.arc(hx1, hy1, 4.8, 0, TAU); g.moveTo(hx1 + 6.6, hy1 + 1.5); g.ellipse(hx1 + 4.6, hy1 + 1.5, 2.2, 1.6, 0.5, 0, TAU);
      g.lineWidth = 2.2; g.strokeStyle = INK; g.stroke(); g.fillStyle = '#1f6d3a'; g.fill();
    };
    // toss a present out of the sack toward a free spot
    const toss = (spot, t, vx, vy) => {
      if (gifts.length >= MAXG) return false;
      let art = null;
      for (let i = 0; i < spare.length; i++) {
        if (!spot.below || spare[i].kind !== 1) { art = spare[i]; spare.splice(i, 1); break; }
      }
      if (!art) art = makeArt(!!spot.below);
      toScr(SL, -42, -56);
      const gf = mkGift(art, TX, t, spot);
      gf.state = FALL; gf.y = TY + art.h * 0.5; gf.vx = vx; gf.vy = vy;
      gf.home = true; gf.tx = clamp(spot.x + rand(-3, 3), art.w / 2 + 4, W - art.w / 2 - 4); gf.grav = 1500;
      gf.th = rand(-0.3, 0.3); gf.thV = rand(5, 8) * (Math.random() < 0.5 ? -1 : 1);
      spot.gf = gf;
      gifts.push(gf);
      for (let i = 0; i < 10; i++) emit(0, TX + rand(-8, 8), TY + rand(-8, 8), rand(-60, 60), rand(-80, 20), rand(500, 900), rand(9, 15), i & 1);
      return true;
    };
    const hitSanta = (px, py) => {
      if (!santaOn) return false;
      for (let e = 0; e < NE; e++) {
        if (e === SL) toScr(e, -4, -30); else toScr(e, 8, -8);
        const r = (e === SL ? 70 : 32) * sc, dx = px - TX, dy = py - TY;
        if (dx * dx + dy * dy < r * r) return true;
      }
      return false;
    };
    const santaReact = (t) => {
      if (t - lastReact < 700) return;
      lastReact = t;
      santaClicks++;
      bubT0 = t;
      toScr(SL, -4, -30);
      for (let i = 0; i < (reduced ? 6 : 26); i++) {
        const a = rand(0, TAU), sp = reduced ? rand(10, 30) : rand(120, 380);
        emit(0, TX, TY, Math.cos(a) * sp, Math.sin(a) * sp, rand(700, 1300), rand(10, 18), i & 1);
      }
      if (reduced || !curPass) return;
      if (santaClicks % 2 === 1 && loopT0 < 0 && curPass.off < 0) {
        loopT0 = t;
        const s = freeSpot(EX[SL] < W / 2 ? 0 : 1) || freeSpot(EX[SL] < W / 2 ? 1 : 0);
        if (s) toss(s, t, slVx * 0.4, -260);
      } else {
        let n = 0;
        for (let i = 0; i < 4; i++) {
          const s = freeSpot(i & 1);
          if (s && toss(s, t, rand(-160, 160), -rand(260, 420))) n++;
        }
        toScr(SL, -42, -56);
        shower(TX, TY, n ? 10 : 26, 240, 420);
      }
    };

    /* ---- pointer: hover lift, click to pop ---------------------------------- */
    let mx = -1e4, my = -1e4, tNow = 0, swallowUntil = 0;
    const hitGift = (px, py) => {
      for (let j = gifts.length - 1; j >= 0; j--) {
        const gf = gifts[j];
        if ((gf.state !== FALL && gf.state !== REST) || gf.alpha < 0.4) continue;
        const dx = px - gf.x, dy = py - (gf.y - gf.lift);
        const c = Math.cos(gf.th), s = Math.sin(gf.th);
        const lx = dx * c + dy * s, ly = -dx * s + dy * c;
        if (Math.abs(lx) <= gf.art.lw * 0.5 + 6 && ly <= 6 && ly >= -(gf.h + gf.art.BH * 0.5) - 6) return gf;
      }
      return null;
    };
    listen(window, 'pointermove', (e) => { mx = e.clientX; my = e.clientY; }, { passive: true, capture: true });
    // The stage is pointer-events:none, so the page keeps every click by
    // default. Only a pointerdown that lands on a present or on Santa is
    // taken, and the mouse/click events that follow it are swallowed so the
    // page underneath never sees half a click.
    const swallow = (e) => {
      if (performance.now() < swallowUntil) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); }
    };
    ['mousedown', 'mouseup', 'click', 'pointerup', 'dblclick', 'auxclick', 'contextmenu'].forEach((type) => listen(window, type, swallow, { capture: true }));
    listen(window, 'pointerdown', (e) => {
      if (e.button !== 0 || tNow >= total - 200) return;
      const gf = hitGift(e.clientX, e.clientY);
      const santa = !gf && hitSanta(e.clientX, e.clientY);
      if (!gf && !santa) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      swallowUntil = performance.now() + 650;
      if (gf) pop(gf, tNow); else santaReact(tNow);
    }, { capture: true });

    /* ---- the frame ---------------------------------------------------------- */
    loop((dt, t) => {
      if (t > total) return false;
      tNow = t;
      const dS = dt / 1000, tS = t / 1000;
      const kOut = clamp((t - OUT_AT) / OUT, 0, 1);
      const fo = 1 - kOut * kOut * (3 - 2 * kOut);
      const snowA = clamp(t / 700, 0, 1) * fo;
      const growing = t < OUT_AT;

      /* drift heights */
      const lv = maxD * (1 - Math.exp(-t / TAU_D)) * (1 - 0.35 * easeIn2(kOut));
      for (let i = 0; i < nD; i++) hD[i] = lv * dProf[i] + dDep[i];
      for (let i = 0; i < nD - 1; i++) {                   // slump toward the angle of repose
        const d = dDep[i] - dDep[i + 1];
        if (d > 1.4) { const m = (d - 1.4) * 0.25; dDep[i] -= m; dDep[i + 1] += m; }
        else if (d < -1.4) { const m = (-d - 1.4) * 0.25; dDep[i] += m; dDep[i + 1] -= m; }
      }
      lvL = 1 - Math.exp(-t / TAU_L);

      g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, front.cv.width, front.cv.height);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);

      /* snow: move, settle, and draw the far layer now */
      const wind = reduced ? 3 * Math.sin(t * 0.00021) : 12 * Math.sin(t * 0.00021) + 5 * Math.sin(t * 0.00063 + 1.3);
      for (let i = 0; i < N; i++) {
        const z = Fz[i], py = Fy[i];
        Fbx[i] += wind * (0.35 + z) * dS;
        Fy[i] += Fvy[i] * dS;
        const x = Fbx[i] + FA[i] * Math.sin(Fph[i] + tS * Fw[i]);
        Fx[i] = x;
        Frot[i] += Fvr[i] * dS;
        let gone = Fy[i] > H + 12 || x < -50 || x > W + 50;
        if (!gone && z >= NEAR0) {
          const bi = clamp((x / BIN) | 0, 0, nD - 1);
          if (Fy[i] > H - hD[bi]) {
            if (z > 0.6 && growing) depositDrift(bi, Fr[i]);
            gone = true;
          } else if (L.length && growing && Fpass[i] < 0.6) {
            const col = lcols[clamp((x / LCOL) | 0, 0, lcols.length - 1)];
            for (let j = 0; j < col.length; j++) {
              const q = col[j];
              if (x < q.x0 || x > q.x1) continue;
              const li = clamp(((x - q.x0) / LBIN) | 0, 0, q.n - 1);
              const top = q.y + sdy - (q.cap * lvL * q.prof[li] + q.dep[li]);
              if (py <= top && Fy[i] > top) {
                if (q.dep[li] < q.cap * 0.6) {
                  const a = Fr[i] * 0.22;
                  q.dep[li] += a * q.prof[li];
                  if (li > 0) q.dep[li - 1] += a * 0.5 * q.prof[li - 1];
                  if (li < q.n - 1) q.dep[li + 1] += a * 0.5 * q.prof[li + 1];
                  capsDirty = true;
                }
                gone = true;
                break;
              }
            }
          }
        }
        if (gone) { respawn(i); continue; }
        if (z < NEAR0 && snowA > 0) {
          const d = Fr[i] * 4;
          g.globalAlpha = (0.42 + 0.5 * z) * snowA;
          g.drawImage(DOT, x - d / 2, Fy[i] - d / 2, d, d);
        }
      }
      g.globalAlpha = 1;

      /* caps on the page: rebaked a few times a second while they grow */
      if (L.length) {
        if ((growing && t - lastCaps > 110) || (capsDirty && t - lastCaps > 110)) {
          drawCaps(); lastCaps = t; capsDirty = false;
        }
        if (fo !== capsOp) { capL.cv.style.opacity = fo; capsOp = fo; }
      }

      /* Santa: behind everything but the far snow */
      let P = null;
      for (let p = 0; p < passes.length; p++) if (!passes[p].done && t >= passes[p].t0) { P = passes[p]; break; }
      santaOn = false;
      if (P) {
        if (P !== curPass) { curPass = P; hCount = 0; loopT0 = -1; cDir = P.dir; }
        if (P.off < 0 && t >= OUT_AT && !reduced) P.off = t;
        if (loopT0 >= 0 && t - loopT0 > LOOP_MS) loopT0 = -1;
        leadAt(P, t); hPush(LX, LY);
        let anyOn = false;
        for (let e = 0; e < NE; e++) {
          hSample(ED[e]); const ax = SX, ay2 = SY;
          hSample(ED[e] + 6);
          EX[e] = ax; EY[e] = ay2;
          const ang = Math.atan2(ay2 - SY, (ax - SX) * cDir);
          EC[e] = Math.cos(ang); ES[e] = Math.sin(ang);
          if (ax > -150 * sc && ax < W + 150 * sc && ay2 > -130 * sc && ay2 < H + 60) anyOn = true;
        }
        const u = (t - P.t0) / CROSS;
        if (!anyOn && (u > 0.5 || P.off >= 0)) { P.done = true; curPass = null; }
        else {
          santaOn = true;
          slVx = dS > 0 ? (EX[SL] - slPX) / dS : 0; slPX = EX[SL];
          const sa = reduced ? fo : 1 - clamp((t - total + 260) / 260, 0, 1);
          const ph = reduced ? 1.2 : t * 0.0115;
          g.globalAlpha = sa;
          // far reindeer of each pair, a step up and back, a shade darker
          for (let e = NP; e >= 1; e--) {
            const b = reduced ? 0 : 1.6 * Math.sin(ph * 2 + e * 1.3 + 1);
            setT(e, 5, -8 + b);
            legs(ph + e * 0.9 + 0.5, '#6a4224');
            g.drawImage(DEER_FAR.c, DEER_FAR.x, DEER_FAR.y, DEER_FAR.w, DEER_FAR.h);
          }
          // the sleigh, Santa and his waving arm
          setT(SL, 0, 0);
          g.drawImage(SLEIGH.c, SLEIGH.x, SLEIGH.y, SLEIGH.w, SLEIGH.h);
          waveArm(t);
          // reins: Santa's hand and the sleigh's nose to every collar
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.beginPath();
          toScr(SL, 27, -23); g.moveTo(TX, TY);
          for (let e = NP; e >= 0; e--) { toScr(e, 13, -4); g.lineTo(TX, TY); }
          toScr(SL, 64, -14); g.moveTo(TX, TY);
          for (let e = NP; e >= 1; e--) { toScr(e, 18, -12); g.lineTo(TX, TY); }
          toScr(0, 13, -4); g.lineTo(TX, TY);
          if (!light) { g.lineWidth = 3.4 * sc; g.strokeStyle = 'rgba(255,236,212,0.35)'; g.stroke(); }
          g.lineWidth = 1.5 * sc; g.strokeStyle = '#5a2216'; g.stroke();
          // near reindeer and Rudolph up front
          for (let e = NP; e >= 0; e--) {
            const b = reduced ? 0 : 1.6 * Math.sin(ph * 2 + e * 1.3);
            setT(e, 0, b);
            legs(ph + e * 0.9, '#8a5530');
            g.drawImage(DEER.c, DEER.x, DEER.y, DEER.w, DEER.h);
          }
          // Rudolph's nose, pulsing
          const nb = reduced ? 0 : 1.6 * Math.sin(ph * 2);
          setT(0, 0, nb);
          const pulse = 0.75 + 0.25 * Math.sin(t * 0.0068);
          g.globalCompositeOperation = ADD;
          g.globalAlpha = sa * (0.55 + 0.45 * pulse);
          const ns = 22 + 16 * pulse;
          g.drawImage(NOSE, 36.4 - ns / 2, -16.5 - ns / 2, ns, ns);
          g.globalCompositeOperation = 'source-over';
          g.globalAlpha = sa;
          g.fillStyle = '#ff2a1f';
          g.beginPath(); g.arc(36.4, -16.5, 2.9, 0, TAU); g.fill();
          g.fillStyle = 'rgba(255,255,255,0.75)';
          g.beginPath(); g.arc(35.6, -17.4, 0.9, 0, TAU); g.fill();
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.globalAlpha = 1;

          if (!reduced) {
            // stardust off the runners
            trailAcc += dS * 70;
            toScr(SL, -64, 22);
            while (trailAcc >= 1) {
              trailAcc--;
              emit(2, TX + rand(-5, 5), TY + rand(-5, 5), -cDir * rand(10, 50), rand(-10, 25), rand(900, 1700), rand(7, 14), Math.random() < 0.7 ? 0 : 1);
            }
            // presents for the piles he flies over
            toScr(SL, -42, -56);
            if (growing && P.off < 0 && t - OUT_AT < -500 && t - P.lastDrop > 700 && TX > 0 && TX < W) {
              for (let side = 0; side < 2; side++) {
                const n = side ? P.d1 : P.d0;
                if (n >= 2 || Math.abs(TX - (cxs[side] - cDir * 70)) > 170) continue;
                const s = freeSpot(side);
                if (s && toss(s, t, slVx * 0.45, -rand(120, 200))) {
                  P.lastDrop = t;
                  if (side) P.d1++; else P.d0++;
                } else if (side) P.d1 = 2; else P.d0 = 2;
                break;
              }
            }
          }
          // "Ho ho ho!" once he is well into the sky
          if (!P.bubble && EX[SL] > W * 0.2 && EX[SL] < W * 0.8 && P.off < 0) { P.bubble = true; bubT0 = t; }
        }
      }

      /* presents: physics */
      for (let j = 0; j < gifts.length; j++) gifts[j].covered = false;
      let hover = null;
      if (mx > -1e3) hover = hitGift(mx, my);
      for (let j = 0; j < gifts.length; j++) {
        const gf = gifts[j];
        if (!gf.state) {
          if (t < gf.at) continue;
          if (reduced) {
            gf.th = 0; gf.state = REST; gf.landT = t;
            gf.y = support(gf, 1e5);
          } else gf.state = FALL;
        }
        if (gf.state === FALL) {
          const py = gf.y;
          gf.vy += gf.grav * dS; gf.y += gf.vy * dS; gf.th += gf.thV * dS;
          if (gf.home) {                                     // steer toward its spot, come down upright
            gf.vx += (28 * (gf.tx - gf.x) - 10 * gf.vx) * dS;
            if (gf.vy > 0) {
              const tg = Math.round(gf.th / TAU) * TAU;
              gf.thV += (-34 * (gf.th - tg) - 3.2 * gf.thV) * dS;
            }
          }
          gf.x += gf.vx * dS;
          gf.alpha = Math.min(1, gf.alpha + dS * 8);
          const sup = support(gf, py);
          if (gf.y >= sup) {
            const impact = gf.vy;
            gf.y = sup;
            gf.qv += impact * 0.0022;
            if (impact > 320 && gf.bounces < 2) {
              gf.vy = -impact * 0.26; gf.bounces++;
              gf.thV = -gf.thV * 0.4 + rand(-1.2, 1.2);
            } else {
              gf.vy = 0; gf.vx = 0; gf.state = REST; gf.landT = t;
              gf.th -= Math.round(gf.th / TAU) * TAU;
              gf.thT = gf.under ? rand(-0.03, 0.03) : rand(-0.06, 0.06);
              gf.nextHop = t + rand(1800, 4200);
            }
          }
        } else if (gf.state === REST) {
          gf.alpha = reduced ? clamp((t - gf.landT) / 600, 0, 1) : 1;
          const sup = support(gf, gf.y);
          if (sup > gf.y + 1.5) { gf.state = FALL; gf.vy = 0; gf.bounces = 1; }
          else if (gf.under) gf.y = sup;
          else gf.y = Math.min(gf.y, sup + gf.h * 0.28);   // the drift may bury it, but only so far
          const ta = -90 * (gf.th - gf.thT) - 9 * gf.thV;   // tilt settles on a spring
          gf.thV += ta * dS; gf.th += gf.thV * dS;
          if (gf.under) gf.under.covered = true;
          if (growing) gf.cap = Math.min(4.5, gf.cap + dS * 1.3);
          if (!reduced && t > gf.nextHop && growing) {       // "open me": a hop or a rattle
            if (Math.random() < 0.4) { gf.liftV += 95; gf.thV += rand(-1.6, 1.6); }
            else gf.wigT = t;
            gf.nextHop = t + rand(2200, 5200);
          }
        } else if (gf.state === POP) {
          gf.lvy += 1900 * dS; gf.lx += gf.lvx * dS; gf.ly += gf.lvy * dS; gf.lth += gf.lw * dS;
          if (gf.sk === 3 && gf.gbHop < 9) {                 // the gingerbread man's hops
            gf.gbvy += 1700 * dS; gf.gbx += gf.gbvx * dS; gf.gby += gf.gbvy * dS;
            if (gf.gbx < 16 || gf.gbx > W - 16) { gf.gbvx = -gf.gbvx; gf.gbx = clamp(gf.gbx, 16, W - 16); }
            const ground = driftTopUnder(gf.gbx, 6) + 3;
            if (gf.gbvy > 0 && gf.gby >= ground) {
              gf.gby = ground;
              gf.gbqv += gf.gbvy * 0.0026;
              if (gf.gbHop < 2) { gf.gbvy = gf.gbHop ? -260 : -360; gf.gbvx *= 0.8; gf.gbHop++; }
              else { gf.gbvy = 0; gf.gbvx = 0; gf.gbHop = 9; }
            }
          }
          if (gf.sk === 3) {
            const qa = -480 * gf.gbq - 16 * gf.gbqv;
            gf.gbqv += qa * dS; gf.gbq += gf.gbqv * dS;
            if (gf.gbHop >= 9) gf.gby = driftTopUnder(gf.gbx, 6) + 3;
          } else if (gf.sk === 6 && !reduced && t - gf.popT < 650 && Math.random() < dt * 0.04) {
            shower(gf.x, gf.y - gf.art.bodyH, 1, 160, 700);
          }
        }
        // squash and lift springs
        const qa = -520 * gf.q - 20 * gf.qv;
        gf.qv += qa * dS; gf.q += gf.qv * dS;
        const target = hover === gf && !reduced ? 5 : 0;
        const la = -320 * (gf.lift - target) - 15 * gf.liftV;
        gf.liftV += la * dS; gf.lift += gf.liftV * dS;
        if (gf.lift < 0 && gf.state === REST) { gf.lift = 0; gf.liftV = Math.max(0, gf.liftV); }
        let wa = 0;
        const wm = t - gf.wigT;
        if (wm < 700) wa = 0.11 * Math.sin(wm * 0.05) * (1 - wm / 700);
        if (hover === gf && !reduced) wa += 0.05 * Math.sin(t * 0.017);
        gf.wa = wa;
      }
      // opened boxes leave, freeing their spot for Santa
      for (let j = gifts.length - 1; j >= 0; j--) {
        const gf = gifts[j];
        if (gf.state === POP && t - gf.popT > SURP) {
          if (gf.spot && gf.spot.gf === gf) gf.spot.gf = null;
          gifts.splice(j, 1);
        }
      }

      /* presents: draw. Opened ones go in a second pass, so what comes out
         of them is never hidden behind the rest of the pile. */
      g.globalAlpha = 1;
      for (let jj = 0; jj < gifts.length * 2; jj++) {
        const gf = gifts[jj % gifts.length];
        if (!gf.state || (gf.state === POP) !== (jj >= gifts.length)) continue;
        const A = gf.art;
        const a = gf.alpha * fo * (gf.state === POP ? 1 - clamp((t - gf.popT - (SURP - 520)) / 520, 0, 1) : 1);
        const sx = 1 + gf.q * 0.8, sy = 1 - gf.q;
        const th = gf.th + gf.wa, c = Math.cos(th), s = Math.sin(th);
        if (a <= 0.003) continue;
        g.globalAlpha = a;
        if (gf.state !== POP) {
          g.setTransform(dpr * c * sx, dpr * s * sx, -dpr * s * sy, dpr * c * sy, dpr * gf.x, dpr * (gf.y - gf.lift));
          g.drawImage(A.body, -gf.w / 2, -A.bodyH, gf.w, A.bodyH);
          g.drawImage(A.lid, -A.lw / 2, -gf.h, A.lw, A.lidH);
          if (gf.cap > 0.4 && !gf.covered) {
            g.fillStyle = '#fbfdff';
            g.beginPath(); g.roundRect(-A.lw / 2 + 0.5, -gf.h - gf.cap + A.ry2, A.lw - 1, gf.cap + 1.5, gf.cap * 0.9); g.fill();
          }
          g.drawImage(A.bow, -A.BW / 2, -gf.h + A.ry2 - A.BH * 0.72, A.BW, A.BH);
          continue;
        }
        const m = t - gf.popT;
        // the open box's far rim, then whatever is inside, then the front
        g.setTransform(dpr * c * sx, dpr * s * sx, -dpr * s * sy, dpr * c * sy, dpr * gf.x, dpr * (gf.y - gf.lift));
        g.fillStyle = A.pal.paper;
        g.beginPath();
        if (A.hat) g.ellipse(0, -A.bodyH + 1, gf.w / 2, A.ry, 0, 0, TAU);
        else g.rect(-gf.w / 2 + 1, -A.bodyH - 5, gf.w - 2, 8);
        g.fill();
        g.fillStyle = 'rgba(25,10,12,0.55)'; g.fill();
        g.save();                                            // nothing shows below the box
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.beginPath(); g.rect(gf.x - 160, -2000, 320, gf.y - gf.lift - 1 + 2000); g.clip();
        drawToy(gf, m, a, false);
        g.restore();
        g.setTransform(dpr * c * sx, dpr * s * sx, -dpr * s * sy, dpr * c * sy, dpr * gf.x, dpr * (gf.y - gf.lift));
        g.globalAlpha = a;
        g.drawImage(A.body, -gf.w / 2, -A.bodyH, gf.w, A.bodyH);
        drawToy(gf, m, a, true);
        // the lid, flying off
        const la = (reduced ? 1 - clamp(m / 400, 0, 1) : 1 - clamp((m - 650) / 350, 0, 1)) * fo;
        if (la > 0.003 && gf.ly < H + 80) {
          const lc = Math.cos(gf.lth), ls = Math.sin(gf.lth);
          g.globalAlpha = la;
          g.setTransform(dpr * lc, dpr * ls, -dpr * ls, dpr * lc, dpr * gf.lx, dpr * gf.ly);
          g.drawImage(A.lid, -A.lw / 2, -A.lidH / 2, A.lw, A.lidH);
          g.drawImage(A.bow, -A.BW / 2, -A.lidH / 2 + A.ry2 - A.BH * 0.72, A.BW, A.BH);
        }
        // a quick ring of light where it popped
        if (m < 420 && !reduced) {
          const rk = m / 420;
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.globalAlpha = (1 - rk) * 0.7 * fo;
          g.strokeStyle = '#fff6d8'; g.lineWidth = 3 * (1 - rk) + 0.5;
          g.beginPath(); g.arc(gf.x, gf.y - A.bodyH, 12 + 70 * easeOut3(rk), 0, TAU); g.stroke();
        }
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.globalAlpha = 1;

      /* the drift (drawn over the presents, so they sit IN the snow) */
      if (lv > 0.2 && snowA > 0) {
        g.globalAlpha = fo;
        g.beginPath();
        g.moveTo(0, H - hD[0]);
        for (let i = 1; i < nD; i++) g.lineTo(i * BIN, H - hD[i]);
        g.translate(0, -1);
        g.strokeStyle = rimCol; g.lineWidth = 3; g.stroke();
        g.translate(0, 1);
        g.lineTo(W + 4, H + 4); g.lineTo(-4, H + 4); g.closePath();
        g.fillStyle = driftGrad; g.fill();
        for (let i = 0; i < GLINTS; i++) {
          const tw = Math.sin(tS * (reduced ? 0.6 : 1.7) + glP[i]);
          if (tw <= 0.35) continue;
          const b = glI[i], a = Math.pow((tw - 0.35) / 0.65, 3) * fo * clamp(hD[b] / 10, 0, 1);
          g.globalAlpha = a;
          g.drawImage(SPARK_WHITE, b * BIN - 5, H - hD[b] + 2, 10, 10);
        }
        g.globalAlpha = 1;
      }

      /* near snow: dots, then crystals */
      if (snowA > 0) {
        for (let i = 0; i < N; i++) {
          const z = Fz[i];
          if (z < NEAR0 || Fcr[i]) continue;
          const d = Fr[i] * 4;
          g.globalAlpha = (0.5 + 0.48 * z) * snowA;
          g.drawImage(z > 0.75 ? DOT_SOFT : DOT, Fx[i] - d / 2, Fy[i] - d / 2, d, d);
        }
        for (let i = 0; i < N; i++) {
          if (!Fcr[i] || Fz[i] < NEAR0) continue;
          const sz = 6 + 9 * Fz[i], c = Math.cos(Frot[i]) * sz, s = Math.sin(Frot[i]) * sz;
          g.globalAlpha = (0.6 + 0.4 * Fz[i]) * snowA;
          g.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, dpr * Fx[i], dpr * Fy[i]);
          g.drawImage(CRYS, -0.5, -0.5, 1, 1);
        }
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.globalAlpha = 1;
      }

      /* particles */
      for (let i = 0; i < pn; i++) {
        Pa[i] += dt;
        if (Pa[i] >= Pl[i] || Py[i] > H + 30) {
          const e = --pn;                                    // swap-remove
          Px[i] = Px[e]; Py[i] = Py[e]; Pvx[i] = Pvx[e]; Pvy[i] = Pvy[e]; Pa[i] = Pa[e]; Pl[i] = Pl[e];
          Pr[i] = Pr[e]; Pvr[i] = Pvr[e]; Ps[i] = Ps[e]; Pk[i] = Pk[e]; Pc[i] = Pc[e];
          i--; continue;
        }
        const kind = Pk[i];
        if (kind === 1) {                                    // paper: thrown up, then flutters down
          const dr = Math.exp(-2.2 * dS);
          Pvx[i] *= dr; Pvy[i] = Pvy[i] * dr + 900 * dS;
          if (Pvy[i] > 150) Pvy[i] = 150;
          Px[i] += (Pvx[i] + 40 * Math.sin(Pa[i] * 0.006 + i)) * dS;
          Pr[i] += Pvr[i] * dS;
        } else if (kind >= 4) {                              // coins and candies: thrown, bounce once, rest
          Pvy[i] += 1500 * dS;
          Px[i] += Pvx[i] * dS;
          const gy = H - hD[clamp((Px[i] / BIN) | 0, 0, nD - 1)] + 2;
          if (Py[i] + Pvy[i] * dS > gy && Pvy[i] > 0) {
            Py[i] = gy;
            if (Pvy[i] > 160) { Pvy[i] *= -0.32; Pvx[i] *= 0.55; Pvr[i] *= 0.5; }
            else { Pvy[i] = 0; Pvx[i] = 0; Pvr[i] = 0; }
            continue;
          }
          Pr[i] += Pvr[i] * dS;
        } else {
          const dr = Math.exp((kind === 0 ? -3.5 : kind === 3 ? -1.4 : -1.2) * dS);
          Pvx[i] *= dr; Pvy[i] = Pvy[i] * dr + (kind === 0 ? 70 : kind === 3 ? 380 : 20) * dS;
          Px[i] += Pvx[i] * dS;
          if (kind === 3) Pr[i] += Pvr[i] * dS;
        }
        Py[i] += Pvy[i] * dS;
      }
      if (pn) {
        g.globalCompositeOperation = ADD;
        for (let i = 0; i < pn; i++) {
          const kind = Pk[i];
          if (kind === 1 || kind > 3) continue;
          const life = Pa[i] / Pl[i], sz = (kind === 3 ? 2.4 : 1) * Ps[i] * (1 - 0.4 * life);
          g.globalAlpha = (1 - life) * (kind === 3 ? 0.5 : 0.62 + 0.38 * Math.sin(Pa[i] * 0.03 + i * 1.7)) * fo;
          g.drawImage(kind === 3 || !Pc[i] ? SPARK_GOLD : SPARK_WHITE, Px[i] - sz / 2, Py[i] - sz / 2, sz, sz);
        }
        g.globalCompositeOperation = 'source-over';
        for (let i = 0; i < pn; i++) {
          const kind = Pk[i];
          if (kind !== 1 && kind < 3) continue;
          const life = Pa[i] / Pl[i];
          const c = Math.cos(Pr[i]), s = Math.sin(Pr[i]);
          g.globalAlpha = clamp((1 - life) * 3, 0, 1) * fo;
          if (kind === 1) {
            const fl = Math.cos(Pa[i] * 0.011 + i);          // flip: paper turning over
            g.fillStyle = CONF[Pc[i]];
            g.setTransform(dpr * c, dpr * s, -dpr * s * fl, dpr * c * fl, dpr * Px[i], dpr * Py[i]);
            g.fillRect(-Ps[i] / 2, -Ps[i] * 0.3, Ps[i], Ps[i] * 0.6);
          } else if (kind === 3) {
            const z = Ps[i] / STAR.w;
            g.setTransform(dpr * c * z, dpr * s * z, -dpr * s * z, dpr * c * z, dpr * Px[i], dpr * Py[i]);
            g.drawImage(STAR.c, -STAR.w / 2, -STAR.h / 2, STAR.w, STAR.h);
          } else if (kind === 4) {
            const z = Ps[i] / 18, fl = Math.max(0.18, Math.abs(Math.cos(Pr[i])));
            g.setTransform(dpr * z * fl, 0, 0, dpr * z, dpr * Px[i], dpr * (Py[i] - Ps[i] * 0.45));
            g.drawImage(COIN.c, COIN.x, COIN.y, COIN.w, COIN.h);
          } else {
            const S = CANDY[Pc[i]], z = Ps[i] / 26;
            g.setTransform(dpr * c * z, dpr * s * z, -dpr * s * z, dpr * c * z, dpr * Px[i], dpr * (Py[i] - Ps[i] * 0.2));
            g.drawImage(S.c, S.x, S.y, S.w, S.h);
          }
        }
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.globalAlpha = 1;
      }

      /* lights */
      for (let s = 0; s < nS; s++) {
        const sp = spans[s];
        const lift = sp.sag + 70;
        if (reduced) sp.yOff = 0;
        else {
          const kr = clamp((t - OUT_AT - (nS - 1 - s) * 60) / (OUT * 0.75), 0, 1);
          sp.yOff = -lift * (1 - spring(t - sp.delay, 13, 0.38)) - lift * easeIn2(kr);
        }
        sp.sagNow = sp.sag * (reduced ? 1 : 1 + 0.025 * Math.sin(tS * 1.1 + s * 1.7));
      }
      const lightA = reduced ? clamp(t / 600, 0, 1) * fo : 1;
      const mixM = 0.5 + 0.5 * Math.sin(tS * 0.42);
      for (let j = 0; j < bulbs.length; j++) {
        const b = bulbs[j], sp = b.sp;
        b.x = sp.x0 + b.u * sp.L;
        b.y = sp.y0 + (sp.y1 - sp.y0) * b.u + sp.sagNow * shape(sp, b.u) + sp.yOff;
        if (reduced) { b.th = 0; b.v = 0.9; continue; }
        const tau = (t - sp.delay) / 1000;
        b.th = (tau > 0 ? 0.42 * Math.exp(-1.5 * tau) * Math.sin(7 * tau + b.i * 0.35) : 0) + 0.045 * Math.sin(tS * 1.3 + b.i * 0.6);
        let ch = 0.5 + 0.5 * Math.sin(b.i * 0.95 - tS * 3.1);
        ch *= ch;
        const tw = 0.5 + 0.5 * Math.sin(tS * b.tw * 2.4 + b.tp);
        const on = easeOut3((t - POWER_AT - b.i * 18) / 220);
        b.v = (0.42 + 0.58 * (ch * (1 - mixM) + tw * mixM)) * on * (1 - kOut);
      }
      const yc = BL * 0.55 + 4;                              // bulb centre below the wire
      g.globalCompositeOperation = ADD;
      for (let j = 0; j < bulbs.length; j++) {
        const b = bulbs[j];
        if (b.v < 0.02) continue;
        const cx = b.x - Math.sin(b.th) * yc, cy = b.y + Math.cos(b.th) * yc;
        const gsz = 78 * BS * (0.75 + 0.35 * b.v);
        g.globalAlpha = b.v * lightA * 0.95;
        g.drawImage(b.c.glow, cx - gsz / 2, cy - gsz / 2, gsz, gsz);
      }
      g.globalCompositeOperation = 'source-over';
      g.globalAlpha = lightA;
      g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath();
      for (let s = 0; s < nS; s++) {
        const sp = spans[s];
        for (let q = 0; q <= 24; q++) {
          const u = q / 24, x = sp.x0 + u * sp.L, y = sp.y0 + (sp.y1 - sp.y0) * u + sp.sagNow * shape(sp, u) + sp.yOff;
          if (q === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
      }
      g.strokeStyle = 'rgba(16,34,22,0.92)'; g.lineWidth = 2.2; g.stroke();
      g.translate(0, -0.7);
      g.strokeStyle = 'rgba(255,255,255,0.16)'; g.lineWidth = 0.8; g.stroke();
      g.translate(0, 0.7);
      for (let j = 0; j < bulbs.length; j++) {
        const b = bulbs[j];
        const c = Math.cos(b.th), s = Math.sin(b.th);
        g.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, dpr * b.x, dpr * b.y);
        g.globalAlpha = lightA;
        g.fillStyle = '#1c3a26';
        g.fillRect(-2.7 * BS, -1, 5.4 * BS, 5.5);
        g.fillStyle = b.c.dim;
        g.beginPath(); g.ellipse(0, yc, BR, BL * 0.55, 0, 0, TAU); g.fill();
        if (b.v > 0.01) {
          g.globalAlpha = b.v * lightA;
          g.fillStyle = b.c.lit; g.fill();
          g.globalAlpha = b.v * lightA * 0.75;
          g.fillStyle = '#fffbea';
          g.beginPath(); g.ellipse(-BR * 0.25, yc - BL * 0.12, BR * 0.34, BL * 0.2, 0, 0, TAU); g.fill();
        }
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.globalAlpha = 1;

      /* "Ho ho ho!" over everything, following Santa's hat */
      const bm = t - bubT0;
      if (santaOn && bm < 1900) {
        const B = cDir > 0 ? BUB_R : BUB_L;
        toScr(SL, -2, -84);
        let tipX = TX + cDir * 10, tipY = TY - 4;
        const shift = clamp(tipX - B.tipX, 4, W - B.w - 4) - (tipX - B.tipX);
        tipX += shift;
        tipY = Math.max(tipY, B.tipY + 4);
        const sp = reduced ? 1 : Math.max(0, spring(bm, 15, 0.42));
        const wob = reduced ? 0 : 0.08 * Math.sin(bm * 0.02) * Math.exp(-bm / 600);
        const ba = clamp(bm / 120, 0, 1) * (1 - clamp((bm - 1550) / 350, 0, 1)) * fo;
        if (ba > 0.01 && sp > 0.01) {
          const c = Math.cos(wob) * sp, s = Math.sin(wob) * sp;
          g.globalAlpha = ba;
          g.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, dpr * tipX, dpr * tipY);
          g.drawImage(B.c, -B.tipX, -B.tipY, B.w, B.h);
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.globalAlpha = 1;
        }
      }
    });

    /* One surprise, drawn in world space at the box's rim. `inFront` is the
       pass after the box's front face (paws on the rim, the gingerbread man). */
    function drawToy(gf, m, a, inFront) {
      const A = gf.art, bx = gf.x, by = gf.y - gf.lift - A.bodyH;
      const fade = a;
      const sk = gf.sk;
      if (inFront) {
        if (sk === 5) {
          const pa = clamp((m - 380) / 220, 0, 1);
          if (pa <= 0) return;
          const bob = reduced ? 0 : 1.5 * Math.sin(m * 0.009);
          g.globalAlpha = fade * pa;
          g.setTransform(dpr * gs, 0, 0, dpr * gs, dpr * bx, dpr * (by + 1 - 3 * (1 - pa) + bob * 0.4));
          g.drawImage(PAWS.c, PAWS.x, PAWS.y, PAWS.w, PAWS.h);
        } else if (sk === 3) {
          const q = gf.gbq, standing = gf.gbHop >= 9;
          const rot = standing ? (reduced ? 0 : 0.14 * Math.sin(m * 0.012)) : clamp(gf.gbvx * 0.0016, -0.35, 0.35);
          const sy = gs * (1 - q), sx = gs * (1 + q * 0.8) * gf.gbDir;
          const c = Math.cos(rot), s = Math.sin(rot);
          g.globalAlpha = fade * (reduced ? clamp(m / 500, 0, 1) : 1);
          g.setTransform(dpr * c * sx, dpr * s * sx, -dpr * s * sy, dpr * c * sy, dpr * gf.gbx, dpr * gf.gby);
          g.drawImage(GINGER.c, GINGER.x, GINGER.y, GINGER.w, GINGER.h);
        }
        return;
      }
      // soft gold glow behind whatever comes out
      if (sk !== 6 && sk !== 3) {
        const gk = clamp(m / 300, 0, 1) * (1 - clamp((m - 1400) / 900, 0, 1));
        if (gk > 0.01) {
          g.setTransform(dpr, 0, 0, dpr, 0, 0);
          g.globalCompositeOperation = ADD;
          g.globalAlpha = fade * gk * 0.6;
          const hs = 110 * gs;
          g.drawImage(SPARK_GOLD, bx - hs / 2, by - 34 * gs - hs / 2, hs, hs);
          g.globalCompositeOperation = 'source-over';
        }
      }
      g.globalAlpha = fade;
      if (sk === 0) {                                          // jack-in-the-box
        const E = (reduced ? easeOut3(m / 700) : Math.max(0, spring(m - 60, 12, 0.24))) * 50 * gs;
        const wob = reduced ? 0 : 0.36 * Math.sin(m * 0.011) * Math.exp(-m / 1600);
        const lean = Math.sin(wob) * E * 0.6;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        g.beginPath();
        const n = 10, base = by + 12;
        for (let i = 0; i <= n; i++) {
          const fr = i / n, x = bx + lean * fr * fr + (i === 0 || i === n ? 0 : (i & 1 ? 7 : -7) * gs), y = base - fr * (E + 12);
          if (i === 0) g.moveTo(x, y); else g.lineTo(x, y);
        }
        g.lineWidth = 4.2 * gs; g.strokeStyle = INK; g.stroke();
        g.lineWidth = 2.4 * gs; g.strokeStyle = '#d9dde4'; g.stroke();
        const sq = reduced ? 1 : 1 + 0.12 * Math.sin(m * 0.03) * Math.exp(-m / 500);
        const r = wob * 1.2, c = Math.cos(r), s = Math.sin(r);
        g.setTransform(dpr * c * gs / sq, dpr * s * gs / sq, -dpr * s * gs * sq, dpr * c * gs * sq, dpr * (bx + lean), dpr * (base - E - 12));
        g.drawImage(JACK.c, JACK.x, JACK.y, JACK.w, JACK.h);
      } else if (sk === 1) {                                   // snowman
        const rise = reduced ? easeOut3(m / 900) : Math.max(0, spring(m, 10, 0.4));
        const rot = reduced ? 0 : 0.26 * Math.sin(m * 0.011) * Math.exp(-m / 1300);
        const st = reduced ? 1 : 1 + 0.16 * Math.sin(m * 0.024) * Math.exp(-m / 500);
        const c = Math.cos(rot), s = Math.sin(rot), sx = gs * (2 - st), sy = gs * st;
        g.setTransform(dpr * c * sx, dpr * s * sx, -dpr * s * sy, dpr * c * sy, dpr * bx, dpr * (by + 44 * gs - rise * 40 * gs));
        g.drawImage(SNOWMAN.c, SNOWMAN.x, SNOWMAN.y, SNOWMAN.w, SNOWMAN.h);
      } else if (sk === 2 || sk === 4) {                       // candy cane / big star
        const S = sk === 2 ? CANE : STAR;
        const sc2 = reduced ? easeOut3(m / 400) : Math.max(0, spring(m, 15, 0.42));
        const rise = reduced ? 10 : easeOut3(m / 1100) * 62 * gs;
        const rot = reduced ? 0 : sk === 4 ? m * 0.0016 : 0.24 * Math.sin(m * 0.004);
        const y = by - rise + (reduced ? 0 : 3 * Math.sin(m * 0.004));
        const c = Math.cos(rot) * sc2 * gs, s = Math.sin(rot) * sc2 * gs;
        g.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, dpr * bx, dpr * y);
        g.drawImage(S.c, -S.w / 2, -S.h / 2, S.w, S.h);
        if (!reduced && m < SURP - 600 && Math.random() < 0.3) {
          const a2 = rand(0, TAU), r2 = rand(14, 30);
          emit(0, bx + Math.cos(a2) * r2, y + Math.sin(a2) * r2, 0, -12, rand(500, 900), rand(8, 13), Math.random() < 0.5 ? 0 : 1);
        }
      } else if (sk === 5) {                                   // teddy peeking
        const rise = easeOut3(m / (reduced ? 1000 : 650)) * 34 * gs;
        const peek = reduced ? 0 : 0.22 * Math.sin(m * 0.0042 - 1.2) * clamp((m - 500) / 400, 0, 1);
        const bob = reduced ? 0 : 1.5 * Math.sin(m * 0.009);
        const c = Math.cos(peek) * gs, s = Math.sin(peek) * gs;
        g.setTransform(dpr * c, dpr * s, -dpr * s, dpr * c, dpr * bx, dpr * (by + 34 * gs - rise + bob));
        g.drawImage(TEDDY.c, TEDDY.x, TEDDY.y, TEDDY.w, TEDDY.h);
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    return total;
  }

  sfx.register('christmas', christmas);
})();
