/* Screenick effect module — registers into the runtime in content.js. */
(() => {
  const sfx = window.__screenick;
  if (!sfx || !sfx.kit) return;
  // eslint-disable-next-line no-unused-vars
  const { R, SPRING, SPRING_MS, rand, rint, pick, clamp, svgFrom, el, div, later, listen, loop, canvasLayer, envelope, easeOut3, easeIn2, shake, breathe, pageLuminance, gl, lockScroll, blocks } = sfx.kit;

  /* ========================================================================
   * 8. BUG INVASION — an infestation that builds. A few ladybirds, ground
   *    beetles and a column of ants arrive first; over the run they are
   *    joined by silverfish, cockroaches slipping out from under cards,
   *    spiders lowering themselves on silk, house flies and finally a
   *    centipede. They explore THE PAGE: run along the edges of cards,
   *    images and text blocks, sit on pictures, hide under cards, bolt from
   *    the pointer. Click one and it is squashed. At the end they scurry off.
   *
   *    ESCALATION. The population follows a curve from a handful to a cap
   *    that scales with the viewport. The ramp is laid over the run's own
   *    length: a 3 s run starts at about a third of a smaller cap and fills
   *    within a second and a half; a 30 s run starts with a couple of dozen
   *    and builds to the full cap by the end. Species unlock in order
   *    (small crawlers, then fast and big ones, flyers, the centipede last),
   *    each with its own cap so no one kind swamps the screen.
   *
   *    LOCOMOTION. Alternating tripod gait for insects (front+hind leg of
   *    one side swing with the middle leg of the other), alternating
   *    tetrapod for the spider (L1 R2 L3 R4 together). Feet are real
   *    footholds: a stance foot is pinned to the page while the body moves
   *    over it, a swing foot is lifted and placed half a stride ahead.
   *    Stride length grows with speed and the duty factor falls from 0.65
   *    to 0.5 as they speed up (Ting, Blickhan & Full 1994; Weihmann et al.
   *    2017). Each leg is a two-segment IK chain. The centipede is a
   *    follow-the-leader chain of segments with a metachronal wave running
   *    tail-ward through its legs, left and right in antiphase.
   *
   *    BEHAVIOUR. Intermittent locomotion (stop-and-go), a correlated random
   *    walk, thigmotaxis (wall following), antennae sweeping in antiphase
   *    with the occasional flick. Ants keep a pheromone trail. Cockroaches
   *    dart and freeze, hug edges, startle at a larger distance and run
   *    much faster. Spiders pause long and then dash. Flies make straight
   *    flights broken by abrupt turns, land, walk a little and groom.
   *
   *    LIGHT. One light from the upper left: soft contact shadows offset
   *    away from it, glossy highlights placed in world space.
   * ====================================================================== */

  const TAU = Math.PI * 2;

  /* The page as rectangles bugs can follow, sit on and hide under. */
  function layout(W, H) {
    const rects = [];
    const seen = new Set();
    const push = (x, y, w, h, kind) => {
      if (w < 30 || h < 14) return;
      if (w > W * 0.94 && h > H * 0.7) return;
      const key = Math.round(x / 3) + ':' + Math.round(y / 3) + ':' + Math.round(w / 3);
      if (seen.has(key)) return;
      seen.add(key);
      rects.push({ x, y, w, h, kind });
    };
    let base = [];
    try { base = blocks({ max: 200, minSize: 30 }); } catch (err) { base = []; }
    const IMG = { img: 1, video: 1, picture: 1, canvas: 1, figure: 1, svg: 1 };
    const CTRL = { button: 1, input: 1, textarea: 1, select: 1 };
    base.forEach((b) => push(b.x, b.y, b.w, b.h, IMG[b.tag] ? 'img' : CTRL[b.tag] ? 'ctrl' : 'text'));
    // Styled boxes (cards, bars) — the blocks scan does not list plain divs.
    const cand = document.body ? document.body.querySelectorAll('div,section,article,aside,header,nav,footer,main,li,a,form') : [];
    let visited = 0;
    for (let i = 0; i < cand.length && visited < 1400 && rects.length < 170; i++) {
      const n = cand[i];
      const r = n.getBoundingClientRect();
      if (r.width < 60 || r.height < 30 || r.bottom < 0 || r.top > H || r.right < 0 || r.left > W) continue;
      visited++;
      const cs = getComputedStyle(n);
      if (cs.visibility === 'hidden' || +cs.opacity < 0.3) continue;
      const m = /rgba?\(([^)]+)\)/.exec(cs.backgroundColor);
      const a = m ? (m[1].split(',')[3] === undefined ? 1 : parseFloat(m[1].split(',')[3])) : 0;
      const styled = a > 0.3 || (parseFloat(cs.borderTopWidth) > 0.4 && parseFloat(cs.borderLeftWidth) > 0.4) ||
        (cs.boxShadow && cs.boxShadow !== 'none') || cs.backgroundImage !== 'none';
      if (styled) push(r.left, r.top, r.width, r.height, 'box');
    }
    return rects;
  }

  /* Perimeter geometry for a rect grown by `o` px (o < 0 = inside). */
  const per = (r, o) => {
    const x = r.x - o, y = r.y - o, w = Math.max(2, r.w + 2 * o), h = Math.max(2, r.h + 2 * o);
    return { x, y, w, h, P: 2 * (w + h) };
  };
  const perPoint = (q, s) => {
    s = ((s % q.P) + q.P) % q.P;
    if (s < q.w) return [q.x + s, q.y];
    s -= q.w;
    if (s < q.h) return [q.x + q.w, q.y + s];
    s -= q.h;
    if (s < q.w) return [q.x + q.w - s, q.y + q.h];
    s -= q.w;
    return [q.x, q.y + q.h - s];
  };
  const perProject = (q, px, py) => {
    // nearest point on the boundary, as perimeter length
    const cx = clamp(px, q.x, q.x + q.w), cy = clamp(py, q.y, q.y + q.h);
    const inside = px > q.x && px < q.x + q.w && py > q.y && py < q.y + q.h;
    let side, d;
    if (inside) {
      const dl = px - q.x, dr = q.x + q.w - px, dt = py - q.y, db = q.y + q.h - py;
      d = Math.min(dl, dr, dt, db);
      side = d === dt ? 0 : d === dr ? 1 : d === db ? 2 : 3;
    } else {
      side = cy <= q.y + 0.01 ? 0 : cx >= q.x + q.w - 0.01 ? 1 : cy >= q.y + q.h - 0.01 ? 2 : 3;
      d = Math.hypot(px - cx, py - cy);
    }
    let s;
    if (side === 0) s = cx - q.x;
    else if (side === 1) s = q.w + (cy - q.y);
    else if (side === 2) s = q.w + q.h + (q.x + q.w - cx);
    else s = 2 * q.w + q.h + (q.y + q.h - cy);
    return { s, d, inside };
  };

  /* Soft shadow sprite: an ellipse with a gaussian-ish falloff. */
  function shadowSprite() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(0,0,0,0.55)');
    grd.addColorStop(0.45, 'rgba(0,0,0,0.38)');
    grd.addColorStop(0.75, 'rgba(0,0,0,0.12)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    return c;
  }

  /* Species. Lengths in px at ~2.7 px/mm (a 7 mm ladybird is ~19 px);
     speeds in body lengths/s scaled from field numbers (ladybird ~2 BL/s,
     carabid 4-10, ant 3-5, American cockroach up to ~50 — capped here so
     it still reads as running, not teleporting). Legs per side: hip [x,y],
     neutral foot [x,y]; femur and tibia lengths (number, or one per leg),
     all in body lengths. */
  const SPECIES = {
    lady: {
      L: [17, 21], cruise: [1.6, 2.3], sprint: 4.2, turn: 5, thig: 0.35, flyFlee: 0.75, flyRand: 0.06,
      hips: [[0.2, 0.1], [0.06, 0.13], [-0.08, 0.13]],
      feet: [[0.42, 0.42], [0.06, 0.52], [-0.32, 0.46]], fem: 0.24, tib: 0.26, legW: 0.07,
      shadow: [1.0, 0.86], stride: [0.42, 0.75], legCol: '#140C0C', antenna: 'club', body: 'lady', ownWings: true,
      hemo: [236, 168, 36],
      init(b) {
        b.spots = [[0.16, 0, 0.075], [0.02, -0.2, 0.07], [0.02, 0.2, 0.07], [-0.2, -0.13, 0.075],
          [-0.2, 0.13, 0.075], [-0.04, -0.3, 0.045], [-0.04, 0.3, 0.045]];
      }
    },
    beetle: {
      L: [26, 34], cruise: [2.6, 4], sprint: 9, turn: 6.5, thig: 0.85, flyFlee: 0.18, flyRand: 0.004, pauseRate: 0.35,
      hips: [[0.2, 0.07], [0.04, 0.09], [-0.1, 0.09]],
      feet: [[0.5, 0.38], [0.04, 0.5], [-0.46, 0.4]], fem: 0.3, tib: 0.34, legW: 0.055,
      shadow: [1.0, 0.5], stride: [0.55, 1.0], legCol: '#0D0B0E', antenna: 'curve', body: 'beetle', ownWings: true,
      hemo: [146, 150, 54],
      init(b) { b.hue = pick([[52, 40, 30], [30, 52, 40], [36, 36, 62], [58, 34, 54]]); }
    },
    ant: {
      L: [10, 13], cruise: [4.4, 5.6], sprint: 9, turn: 8, thig: 0.6,
      hips: [[0.16, 0.04], [0.08, 0.05], [0.0, 0.05]],
      feet: [[0.46, 0.42], [0.06, 0.55], [-0.38, 0.48]], fem: 0.34, tib: 0.4, legW: 0.07,
      shadow: [0.95, 0.36], stride: [0.5, 0.9], legCol: '#1A1210', antenna: 'elbow', body: 'ant', hitPad: 7,
      hemo: [196, 188, 150],
      init(b) { b.red = Math.random() < 0.5; if (b.red) b.legCol = '#4A1E10'; }
    },
    /* Silverfish: carrot-shaped, scaled silver, three tail filaments. Runs
       in quick wriggling bursts, freezes, prefers to be under things. */
    silverfish: {
      L: [20, 26], cruise: [2.8, 4.2], sprint: 12, turn: 11, thig: 0.8, pauseRate: 0.75, pauseDur: [200, 900],
      hideRate: 0.2, fear: 1.3, sway: 0.2, entry: 'under',
      hips: [[0.24, 0.06], [0.1, 0.08], [-0.04, 0.08]],
      feet: [[0.4, 0.3], [0.1, 0.34], [-0.2, 0.32]], fem: 0.16, tib: 0.19, legW: 0.05,
      shadow: [1.0, 0.4], stride: [0.4, 0.75], legCol: '#6A6B72', antenna: 'whip',
      ant: { x: 0.44, y: 0.03, len: 0.7, spread: 0.38, curve: 0.3, w: 0.018 }, body: 'silver',
      hemo: [205, 205, 192]
    },
    /* Cockroach: American (big, reddish, pale-rimmed pronotum) or German
       (small, tan, two dark bars). Dart-and-freeze, strong wall huggers,
       startle early and run very fast; they come out from under things. */
    roach: {
      L: [32, 42], cruise: [2.6, 4.2], sprint: 15, turn: 13, thig: 0.95, flyFlee: 0.04, pauseRate: 0.9, pauseDur: [180, 1100],
      hideRate: 0.22, fear: 1.5, entry: 'under',
      hips: [[0.2, 0.08], [0.04, 0.1], [-0.1, 0.1]],
      feet: [[0.5, 0.4], [0.06, 0.56], [-0.48, 0.5]], fem: 0.3, tib: 0.4, legW: 0.045,
      shadow: [1.0, 0.5], stride: [0.55, 1.05], legCol: '#3A1C0C', antenna: 'whip',
      ant: { x: 0.44, y: 0.04, len: 1.1, spread: 0.22, curve: 0.35, w: 0.016 }, body: 'roach',
      hemo: [226, 214, 170],
      init(b) { b.german = Math.random() < 0.35; if (b.german) { b.L *= 0.6; b.legCol = '#5A3A1C'; } }
    },
    /* House spider: eight legs, cephalothorax + abdomen with a pale folium.
       Long still pauses and sudden dashes. Most arrive on a dragline. */
    spider: {
      L: [15, 21], cruise: [1.6, 2.8], sprint: 9, turn: 9, thig: 0.55, pauseRate: 0.7, pauseDur: [700, 2600],
      fear: 1.1, reach: 1.75, sense: 1.3, entry: 'drop', hit: 0.75,
      hips: [[0.32, 0.07], [0.27, 0.1], [0.2, 0.1], [0.14, 0.08]],
      feet: [[0.95, 0.58], [0.4, 0.98], [-0.22, 0.95], [-0.78, 0.62]],
      fem: [0.55, 0.5, 0.48, 0.55], tib: [0.62, 0.55, 0.56, 0.62], legW: 0.06,
      shadow: [1.1, 0.8], stride: [0.5, 0.85], legCol: '#3A2C22', antenna: 'palp', body: 'spider',
      hemo: [214, 204, 156]
    },
    /* House fly: grey striped thorax, big red-brown eyes, wings in a V.
       Flies straight with abrupt turns, lands, walks a little, grooms. */
    fly: {
      L: [14, 18], cruise: [1.4, 2.6], sprint: 5, turn: 9, thig: 0.2, pauseRate: 0.9, pauseDur: [500, 1800],
      fear: 0.5, flyer: true, groom: true, noHide: true, entry: 'air',
      hips: [[0.16, 0.05], [0.08, 0.07], [0.0, 0.07]],
      feet: [[0.4, 0.34], [0.08, 0.44], [-0.28, 0.38]], fem: 0.22, tib: 0.27, legW: 0.065,
      shadow: [1.0, 0.62], stride: [0.4, 0.75], legCol: '#16120F', antenna: 'short', body: 'fly', ownWings: true,
      air: { v: [240, 380], alt: [45, 110], t: [1400, 3800], land: [1500, 4500], jit: 900, turn: 14 },
      hemo: [196, 178, 140]
    },
    /* Centipede (Lithobius-like): flat chestnut segments, one pair of legs
       each, long antennae and long trailing last legs. */
    centipede: {
      L: [62, 84], cruise: [1.4, 2.0], sprint: 4.4, turn: 5, thig: 0.85, pauseRate: 0.3, pauseDur: [300, 1200],
      fear: 1.2, noHide: true, body: 'centi', legCol: '#C08A3E',
      chain: { n: 16, w: 0.042, leg: 0.11, legW: 0.011, wave: 0.62, stride: 0.22 },
      shadow: [1, 0.3], hemo: [200, 186, 120]
    }
  };
  const DEF = {
    flyFlee: 0, flyRand: 0, pauseRate: 0.5, pauseDur: [300, 1400], hideRate: 0.05, fear: 1, sway: 0.07,
    reach: 1.05, sense: 1, hit: 1, hitPad: 4, entry: 'edge'
  };
  Object.keys(SPECIES).forEach((k) => { SPECIES[k] = Object.assign({}, DEF, SPECIES[k]); });

  /* Arrival order and share of the cap: [kind, unlock (0..1 of the ramp),
     weight, max share]. Crawlers first; flyers and the big ones later. */
  const ROSTER = [
    ['ant', 0, 5, 0.38], ['lady', 0, 1.4, 0.12], ['beetle', 0.03, 1, 0.1],
    ['silverfish', 0.12, 0.9, 0.07], ['roach', 0.22, 1.5, 0.14], ['spider', 0.34, 0.8, 0.05],
    ['fly', 0.46, 1.1, 0.08], ['centipede', 0.62, 0.5, 0.025]
  ];

  function bugs(stage, css, ctx) {
    const W = window.innerWidth, H = window.innerHeight;
    const total = ctx.duration;
    const reduced = ctx.reduced;
    const f = ctx.fit(1400, 1300, 300);
    const OUT_AT = f.intro + f.hold, OUT = f.outro;
    const { g, dpr } = canvasLayer(stage);
    ctx.sound('skitter', { duration: total, fadeIn: f.intro, fadeOut: OUT, density: reduced ? 0.5 : 1 });
    const SH = shadowSprite();
    const dark = pageLuminance() < 0.5;
    // Light from the upper left: shadows fall down and to the right.
    const LDX = 0.55, LDY = 0.85;

    let rects = [];
    try { rects = layout(W, H); } catch (err) { rects = []; }
    const imgs = rects.filter((r) => r.kind === 'img' && r.w > 50 && r.h > 40);
    const hides = rects.filter((r) => (r.kind === 'box' || r.kind === 'img') && r.w >= 90 && r.h >= 50 &&
      r.x > -20 && r.y > -20 && r.x + r.w < W + 20 && r.y + r.h < H + 20);

    // Spatial hash of rects by 80px cells (padded) for edge sensing.
    const CELL = 80, GW = Math.ceil(W / CELL) + 1, GH = Math.ceil(H / CELL) + 1;
    const grid = Array.from({ length: GW * GH }, () => []);
    rects.forEach((r, i) => {
      const x0 = clamp(Math.floor((r.x - 30) / CELL), 0, GW - 1), x1 = clamp(Math.floor((r.x + r.w + 30) / CELL), 0, GW - 1);
      const y0 = clamp(Math.floor((r.y - 30) / CELL), 0, GH - 1), y1 = clamp(Math.floor((r.y + r.h + 30) / CELL), 0, GH - 1);
      for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) grid[gy * GW + gx].push(i);
    });
    const near = (x, y) => {
      const gx = clamp(Math.floor(x / CELL), 0, GW - 1), gy = clamp(Math.floor(y / CELL), 0, GH - 1);
      return grid[gy * GW + gx];
    };

    /* ---- escalation --------------------------------------------------------
       The ramp runs over the hold, so it always ends before the exodus. */
    const SPAN = Math.max(700, OUT_AT - 250);
    const CAP = Math.round(clamp((W * H) / 12500, 45, 130) * (reduced ? 0.45 : 1));
    const longness = clamp((SPAN - 1200) / 20000, 0, 1);           // 0 at 3 s, 1 by ~25 s
    const N_END = Math.round(CAP * (0.55 + 0.45 * longness));
    const N_START = Math.max(6, Math.round(N_END * (0.34 - 0.2 * longness)));
    const targetPop = (t) => N_START + (N_END - N_START) * Math.pow(clamp(t / SPAN, 0, 1), 1.25);
    const roster = ROSTER.filter(([k]) => !(reduced && SPECIES[k].flyer))
      .map(([k, at, w, share]) => ({ k, at, w, max: Math.max(1, Math.round(share * CAP)), seen: false }));

    /* ---- bugs -------------------------------------------------------------- */
    const list = [];
    const dead = [];
    const mkBug = (kind, opts) => {
      const sp = SPECIES[kind];
      const b = {
        kind, sp, L: rand(sp.L[0], sp.L[1]), x: -1e4, y: -1e4, a: 0, v: 0, z: 0, vx: 0, vy: 0,
        phase: rand(0, 1), turnN: 0, mode: 'explore', pause: 0, wakeAt: 0,
        edge: null, hide: null, fly: null, air: null, drop: null, thread: null, seg: null,
        flee: 0, dead: false, gone: false, hidden: false, alpha: 1,
        antPh: rand(0, TAU), sway: 0, flick: 0, flickSide: 1, flickDir: 1,
        landUntil: 0, groomUntil: 0, feet: [], legCol: null, ...opts
      };
      if (sp.init) sp.init(b);
      b.cruise = rand(sp.cruise[0], sp.cruise[1]) * b.L * (reduced ? 0.65 : 1);
      b.sprint = sp.sprint * b.L * (reduced ? 0.6 : 1);
      // the size that matters for sensing edges and threats
      b.S = sp.chain ? sp.chain.w * b.L * 4 : b.L * sp.sense;
      list.push(b);
      return b;
    };
    // Lay out feet / segments once position and heading are known.
    const settle = (b) => {
      const sp = b.sp, L = b.L, c = Math.cos(b.a), s = Math.sin(b.a);
      if (sp.chain) {
        b.segL = L / sp.chain.n;
        b.seg = [];
        for (let i = 0; i < sp.chain.n; i++) b.seg.push({ x: b.x - c * i * b.segL, y: b.y - s * i * b.segL });
        return;
      }
      const n = sp.hips.length;
      b.feet = [];
      for (let i = 0; i < n * 2; i++) {
        const side = i < n ? -1 : 1, nf = sp.feet[i % n];
        const lx = nf[0] * L, ly = side * nf[1] * L;
        b.feet.push({ x: b.x + lx * c - ly * s, y: b.y + lx * s + ly * c, sx: 0, sy: 0, swing: false, lift: 0 });
      }
    };

    /* ---- the ant trail: along element edges, off-screen at both ends ------ */
    const trail = [];
    (() => {
      const cands = rects.filter((r) => (r.kind === 'box' || r.kind === 'img') && r.w > 140 && r.h > 50 &&
        r.y > 40 && r.y + r.h < H - 30 && r.x > 10 && r.x + r.w < W - 10);
      const r = cands.length ? pick(cands) : null;
      const o = 5;
      const pts = [];
      if (r) {
        const left = r.x + r.w / 2 > W / 2;    // come in from the nearer side
        if (left) {
          pts.push([-40, r.y - o + rand(-30, 30)], [r.x - o, r.y - o], [r.x + r.w + o, r.y - o],
            [r.x + r.w + o, r.y + r.h + o], [r.x + r.w + o + rand(20, 80), H + 40]);
        } else {
          pts.push([W + 40, r.y - o + rand(-30, 30)], [r.x + r.w + o, r.y - o], [r.x - o, r.y - o],
            [r.x - o, r.y + r.h + o], [r.x - o - rand(20, 80), H + 40]);
        }
      } else {
        const y0 = rand(H * 0.3, H * 0.7);
        for (let i = 0; i <= 8; i++) pts.push([-40 + (W + 80) * i / 8, y0 + Math.sin(i * 0.9) * H * 0.08]);
      }
      // Resample to ~6px with a little meander where the trail is in open page.
      let acc = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
        const len = Math.hypot(x1 - x0, y1 - y0), n = Math.max(1, Math.ceil(len / 6));
        const open = !r || i === 0 || i === pts.length - 2;
        const nx = -(y1 - y0) / (len || 1), ny = (x1 - x0) / (len || 1);
        for (let k = 0; k < n; k++) {
          const t = k / n, m = open ? Math.sin(t * Math.PI) * Math.sin(t * 7 + i) * 10 : 0;
          const x = x0 + (x1 - x0) * t + nx * m, y = y0 + (y1 - y0) * t + ny * m;
          if (trail.length) acc += Math.hypot(x - trail[trail.length - 1].x, y - trail[trail.length - 1].y);
          trail.push({ x, y, s: acc });
        }
      }
      const last = pts[pts.length - 1];
      acc += Math.hypot(last[0] - trail[trail.length - 1].x, last[1] - trail[trail.length - 1].y);
      trail.push({ x: last[0], y: last[1], s: acc });
    })();
    const TRAIL_LEN = trail[trail.length - 1].s;
    const trailAt = (s) => {
      s = clamp(s, 0, TRAIL_LEN);
      let lo = 0, hi = trail.length - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (trail[m].s <= s) lo = m; else hi = m; }
      const p = trail[lo], q = trail[hi], k = (s - p.s) / Math.max(0.001, q.s - p.s);
      return [p.x + (q.x - p.x) * k, p.y + (q.y - p.y) * k, Math.atan2(q.y - p.y, q.x - p.x)];
    };

    /* ---- arrivals ------------------------------------------------------------ */
    // Ants queue up off-screen at either end of the trail and file in.
    const antQ = [0, 0];
    function spawnAnt() {
      const dir = Math.random() < 0.6 ? 1 : -1, j = dir > 0 ? 0 : 1;
      const back = antQ[j] + rand(0, 30);
      antQ[j] += rand(11, 19);       // a column is dense: 1-1.5 body lengths apart
      const s0 = dir > 0 ? -back - 10 : TRAIL_LEN + back + 10;
      const [x, y, a] = trailAt(s0);
      const b = mkBug('ant', { mode: 'trail', ts: s0, tdir: dir, lane: dir * 2.2,
        crumb: dir < 0 && Math.random() < 0.35, met: 0 });
      b.x = x; b.y = y; b.a = dir > 0 ? a : a + Math.PI;
      settle(b);
      return b;
    }
    // Walk in from the nearest screen edge toward somewhere inside.
    function enterFromEdge(b) {
      const edge = rint(0, 3), off = 24 + b.L * (b.seg || b.sp.chain ? 0.15 : 0.6);
      const x = edge === 1 ? W + off : edge === 3 ? -off : rand(40, W - 40);
      const y = edge === 0 ? -off : edge === 2 ? H + off : rand(40, H - 40);
      const inn = rand(90, 220);
      b.x = x; b.y = y; b.mode = 'enter';
      b.goX = clamp(edge === 1 ? W - inn : edge === 3 ? inn : x + rand(-160, 160), 60, W - 60);
      b.goY = clamp(edge === 0 ? inn : edge === 2 ? H - inn : y + rand(-160, 160), 60, H - 60);
      b.a = Math.atan2(b.goY - y, b.goX - x);
      settle(b);
    }
    // Already under a card: it will come out along one of its edges.
    function enterFromUnder(b, t) {
      const r = pick(hides);
      b.x = r.x + r.w / 2; b.y = r.y + r.h / 2; b.a = rand(0, TAU);
      b.mode = 'hide'; b.hidden = true;
      b.hide = { r, stage: 'under', until: t + rand(80, 900) };
      settle(b);
    }
    // Lowered from the top of the screen on a dragline.
    function enterOnSilk(b) {
      b.x = rand(40, W - 40); b.y = -b.L * 1.5; b.a = Math.PI / 2; b.z = 10;
      b.drop = { ax: b.x, st: 'down', ty: rand(H * 0.18, H * 0.66), vy: 0, t: 0,
        hang: rand(700, 2200), land: Math.random() < 0.65 };
      settle(b);
    }
    function enterByAir(b) {
      const edge = rint(0, 3);
      b.x = edge === 1 ? W + 40 : edge === 3 ? -40 : rand(40, W - 40);
      b.y = edge === 0 ? -40 : edge === 2 ? H + 40 : rand(40, H - 40);
      b.a = Math.atan2(H / 2 - b.y + rand(-H * 0.3, H * 0.3), W / 2 - b.x + rand(-W * 0.3, W * 0.3));
      settle(b);
      liftOff(b, b.a);
      b.z = b.air.zT;
    }
    function spawn(kind, t, initial) {
      let b;
      if (kind === 'ant') b = spawnAnt();
      else {
        b = mkBug(kind);
        let entry = b.sp.entry;
        if (entry === 'under' && (!hides.length || Math.random() < 0.3)) entry = 'edge';
        if (entry === 'drop' && Math.random() < 0.15) entry = 'edge';
        if (entry === 'air' && reduced) entry = 'edge';
        if (entry === 'under') enterFromUnder(b, t);
        else if (entry === 'drop') enterOnSilk(b);
        else if (entry === 'air') enterByAir(b);
        else enterFromEdge(b);
      }
      b.wakeAt = initial && kind !== 'ant' ? rand(0, Math.min(f.intro * 0.85, SPAN * 0.5)) : t;
      return b;
    }

    const counts = {};
    let spawnAcc = 0, started = false;
    function escalate(t, dt) {
      if (t >= SPAN) return;
      const initial = !started;
      started = true;
      const p = clamp(t / SPAN, 0, 1);
      for (const k in counts) counts[k] = 0;
      let alive = 0;
      for (const b of list) if (!b.dead && !b.gone) { counts[b.kind] = (counts[b.kind] || 0) + 1; alive++; }
      const open = roster.filter((r) => r.at <= p && (counts[r.k] || 0) < r.max);
      if (!open.length) return;
      // a species announces itself: the first of each kind arrives on unlock
      for (const r of open) if (!r.seen) { r.seen = true; if (!initial) { spawn(r.k, t, false); alive++; counts[r.k] = 1; } }
      let deficit = Math.round(targetPop(t)) - alive;
      if (deficit <= 0) return;
      // trickle in rather than pop: at most a few per frame after the start
      spawnAcc = initial ? deficit : Math.min(deficit, spawnAcc + dt / 1000 * Math.max(8, N_END / (SPAN / 1000) * 2));
      while (spawnAcc >= 1 && deficit > 0) {
        let sum = 0;
        for (const r of open) if ((counts[r.k] || 0) < r.max) sum += r.w * (p - r.at < 0.1 ? 2.5 : 1);
        if (sum <= 0) break;
        let pickW = Math.random() * sum, ch = null;
        for (const r of open) {
          if ((counts[r.k] || 0) >= r.max) continue;
          pickW -= r.w * (p - r.at < 0.1 ? 2.5 : 1);
          if (pickW <= 0) { ch = r; break; }
        }
        if (!ch) break;
        spawn(ch.k, t, initial);
        counts[ch.k] = (counts[ch.k] || 0) + 1;
        spawnAcc--; deficit--;
      }
    }

    /* ---- pointer & squashing ------------------------------------------------ */
    let mx = -1e4, my = -1e4, mvx = 0, mvy = 0, mt = 0;
    listen(window, 'pointermove', (e) => {
      const now = performance.now(), dtm = Math.max(8, now - mt);
      mvx = (e.clientX - mx) / dtm * 1000; mvy = (e.clientY - my) / dtm * 1000;
      mx = e.clientX; my = e.clientY; mt = now;
    }, { passive: true, capture: true });

    const splats = [];
    let swallowUntil = 0;
    const swallow = (e) => {
      if (performance.now() < swallowUntil) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); }
    };
    ['mousedown', 'mouseup', 'click', 'pointerup', 'dblclick', 'auxclick', 'contextmenu'].forEach((t) => listen(window, t, swallow, { capture: true }));

    // distance from a click to the drawn bug
    const hitDist = (b, px, py) => {
      if (b.seg) {
        let m = 1e9;
        for (const p of b.seg) m = Math.min(m, Math.hypot(px - p.x, py - p.y));
        return m;
      }
      return Math.hypot(px - b.x, py - (b.y - b.z * 0.15));
    };
    const hitR = (b) => (b.seg ? b.sp.chain.w * b.L + 7
      : Math.max(9, b.L * 0.55 * b.sp.hit + b.sp.hitPad + (b.air ? 6 : 0)));

    listen(window, 'pointerdown', (e) => {
      let hit = null, best = 1e9;
      for (const b of list) {
        if (b.dead || b.gone || b.hidden || tNow < b.wakeAt) continue;
        if (b.z > 6 && !b.air && !b.drop) continue;   // a beetle mid-flight is out of reach
        const d = hitDist(b, e.clientX, e.clientY);
        if (d < hitR(b) && d < best) { hit = b; best = d; }
      }
      if (!hit) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      swallowUntil = performance.now() + 700;
      squash(hit, e.clientX, e.clientY);
    }, { capture: true });

    function squash(b, px, py) {
      ctx.sound('squish', { pan: clamp((px / W) * 2 - 1, -1, 1) * 0.6 });
      b.dead = true;
      b.deadAt = tNow;
      b.v = 0;
      // swatted in the air: it ends up on the page where it was seen, legs
      // out of the air and under it
      const wasUp = b.z > 0 || !!b.air;
      if (b.z > 0) { b.y -= b.z * 0.15; b.z = 0; }
      if (wasUp && !b.seg) { b.resetFeet = true; stepLegs(b, 0, 0); }
      b.air = null; b.fly = null; b.mode = 'dead'; b.groomUntil = 0;
      if (b.drop) { b.thread = { ax: b.drop.ax, x: b.x, y: b.y, t0: tNow }; b.drop = null; }
      let sx = b.x, sy = b.y, size = b.L;
      if (b.seg) {
        // crushed where it was hit; the rest of the body kinks
        let bi = 0, bd = 1e9;
        b.seg.forEach((p, i) => { const d = Math.hypot(px - p.x, py - p.y); if (d < bd) { bd = d; bi = i; } });
        sx = b.seg[bi].x; sy = b.seg[bi].y; size = b.sp.chain.w * b.L * 7;
        b.seg.forEach((p, i) => { const k = Math.max(0, 1 - Math.abs(i - bi) / 4); p.x += rand(-1.5, 1.5) * k; p.y += rand(-1.5, 1.5) * k; });
      } else {
        // Splay the legs: the body is crushed flat, so every leg is pushed out.
        b.feet.forEach((ft) => {
          const dx = ft.x - b.x, dy = ft.y - b.y, k = rand(1.15, 1.45);
          ft.x = b.x + dx * k + rand(-2, 2); ft.y = b.y + dy * k + rand(-2, 2);
          ft.tw = rand(0, 6.28); ft.lift = 0;
        });
      }
      // Haemolymph: drops thrown radially, smaller drops faster (v ~ r^-1/2),
      // stopped within ~60 ms by drag/wetting on the glass.
      const n = Math.round(10 + size * 0.5);
      const drops = [];
      const scale = size / 24;
      const bias = Math.atan2(sy - py, sx - px) || rand(0, 6.28);
      for (let i = 0; i < n; i++) {
        const r = scale * Math.pow(Math.random(), 1.8) * 2.6 + 0.5;
        const ang = Math.random() < 0.4 ? bias + rand(-0.8, 0.8) : rand(0, 6.28);
        const v = rand(140, 380) * scale / Math.sqrt(r / scale + 0.2);
        drops.push({ a: ang, r, reach: v * 0.06, tau: 0.06 });
      }
      splats.push({ b, x: sx, y: sy, t0: tNow, col: b.sp.hemo, drops, smear: rand(0, 6.28), size });
      // Everyone nearby startles.
      for (const o of list) {
        if (o.dead || o.gone || o === b) continue;
        const d = Math.hypot(o.x - sx, o.y - sy);
        if (d < 260) startle(o, sx, sy, 0.5 + (260 - d) / 260);
      }
      // A long run can pile up bodies: the oldest are cleared away.
      dead.push(b);
      if (dead.length > 60) {
        const old = dead.shift();
        old.gone = true;
        const i = splats.findIndex((sp) => sp.b === old);
        if (i >= 0) splats.splice(i, 1);
      }
    }

    const startle = (b, fx, fy, k) => {
      if (b.fly || b.mode === 'leave' || b.hidden || b.drop || b.air) return;
      if (b.sp.flyer && !reduced) { liftOff(b, Math.atan2(b.y - fy, b.x - fx)); return; }
      if (Math.random() < b.sp.flyFlee * k && !reduced) { takeOff(b, Math.atan2(b.y - fy, b.x - fx)); return; }
      b.mode = 'flee'; b.flee = rand(500, 1100); b.pause = 0;
      b.fleeA = Math.atan2(b.y - fy, b.x - fx) + rand(-0.5, 0.5);
      if (b.kind === 'ant') b.trailLeft = true;
    };

    function takeOff(b, dirA, target) {
      const d = target ? Math.hypot(target[0] - b.x, target[1] - b.y) : rand(160, 380);
      const a = target ? Math.atan2(target[1] - b.y, target[0] - b.x) : dirA + rand(-0.6, 0.6);
      let tx = b.x + Math.cos(a) * d, ty = b.y + Math.sin(a) * d;
      if (!target) { tx = clamp(tx, 30, W - 30); ty = clamp(ty, 30, H - 30); }
      b.fly = { t: 0, prep: 200, dur: clamp(d / 420, 0.45, 1.3) * 1000, land: 180, x0: b.x, y0: b.y, tx, ty,
        zmax: clamp(d * 0.22, 26, 90), open: 0, away: !!target };
      b.mode = 'fly';
    }

    /* ---- flies: free flight ------------------------------------------------- */
    function liftOff(b, dirA) {
      const P = b.sp.air;
      const hd = dirA !== undefined ? dirA + rand(-0.5, 0.5) : b.a + rand(-1, 1);
      b.air = { t: 0, dur: rand(P.t[0], P.t[1]), hd, next: 0, zT: rand(P.alt[0], P.alt[1]),
        vmax: rand(P.v[0], P.v[1]), landing: null, leave: false };
      b.vx = Math.cos(hd) * b.air.vmax * 0.6; b.vy = Math.sin(hd) * b.air.vmax * 0.6;
      b.mode = 'air'; b.pause = 0; b.hidden = false; b.hide = null; b.edge = null; b.groomUntil = 0;
    }
    const landingSpot = () => {
      if (rects.length && Math.random() < 0.7) {
        const r = pick(rects);
        return [clamp(rand(r.x + 8, r.x + r.w - 8), 30, W - 30), clamp(rand(r.y + 6, r.y + r.h - 6), 30, H - 30)];
      }
      return [rand(40, W - 40), rand(40, H - 40)];
    };
    function airStep(b, dt, t) {
      const A = b.air, P = b.sp.air, s = dt / 1000;
      A.t += dt;
      let tx, ty, arrive = false;
      if (A.leave) { tx = A.ex; ty = A.ey; }
      else if (A.landing) { tx = A.landing[0]; ty = A.landing[1]; arrive = true; }
      else {
        // straight runs broken by abrupt saccadic turns
        if (t > A.next) { A.hd += rand(-2.4, 2.4); A.next = t + rand(110, 420); }
        const m = 70;
        if (b.x < m || b.x > W - m || b.y < m || b.y > H - m) A.hd = Math.atan2(H / 2 - b.y, W / 2 - b.x) + rand(-0.6, 0.6);
        tx = b.x + Math.cos(A.hd) * 200; ty = b.y + Math.sin(A.hd) * 200;
      }
      const dx = tx - b.x, dy = ty - b.y, dist = Math.hypot(dx, dy) || 1;
      let vm = A.vmax;
      if (arrive) vm = Math.min(vm, dist * 3 + 20);
      if (A.leave) vm = Math.max(vm, 320);
      const k = Math.min(1, s * P.turn * 0.5);
      b.vx += (dx / dist * vm - b.vx) * k + rand(-1, 1) * P.jit * s;
      b.vy += (dy / dist * vm - b.vy) * k + rand(-1, 1) * P.jit * s;
      // a hand swiping at it: veer away (a still pointer is just scenery)
      const dp = Math.hypot(b.x - mx, b.y - (my + b.z * 0.15));
      const swipe = performance.now() - mt < 90 && Math.hypot(mvx, mvy) > 600;
      if (dp < 80 && swipe && !A.leave) { b.vx += (b.x - mx) / dp * 1400 * s; b.vy += (b.y - my) / dp * 1400 * s; }
      b.x += b.vx * s; b.y += b.vy * s;
      if (Math.hypot(b.vx, b.vy) > 5) b.a += wrap(Math.atan2(b.vy, b.vx) - b.a) * Math.min(1, s * P.turn);
      const down = A.landing && dist < 18;
      const zT = down ? 0 : A.zT + Math.sin(t * 0.004 + b.antPh) * 8;
      b.z += (zT - b.z) * Math.min(1, s * (down ? 6 : 2.5));
      if (!A.leave && !A.landing && A.t > A.dur && t < OUT_AT - 800) A.landing = landingSpot();
      if (down && b.z < 1.5) {
        b.air = null; b.z = 0; b.vx = b.vy = 0; b.v = 0; b.mode = 'explore'; b.resetFeet = true;
        b.landUntil = t + rand(P.land[0], P.land[1]);
        b.pause = rand(300, 900);
        if (b.sp.groom && Math.random() < 0.7) b.groomUntil = t + b.pause;
      }
    }

    /* ---- spiders: on the dragline ----------------------------------------- */
    function dropStep(b, dt, t) {
      const D = b.drop, s = dt / 1000;
      D.t += dt;
      if (D.st === 'down') {
        b.y += (reduced ? 70 : 130) * s;
        if (b.y >= D.ty) { D.st = 'hang'; D.vy = reduced ? 20 : 60; D.t = 0; }
      } else if (D.st === 'hang') {
        // silk is springy: a bounce or two at the bottom, then still
        D.vy += (-(b.y - D.ty) * 40 - D.vy * 4) * s;
        b.y += D.vy * s;
        if (D.t > D.hang) {
          if (D.land && !leaving) {
            b.thread = { ax: D.ax, x: b.x, y: b.y, t0: t };
            b.drop = null; b.z = 0; b.mode = 'explore'; b.pause = rand(400, 1200); b.resetFeet = true;
            return;
          }
          D.st = 'up';
        }
      } else {
        b.y -= (leaving ? 260 : 90) * s;
        if (b.y < -b.L * 2) b.gone = true;
      }
      // a slow pendulum and a slow twist on the line
      b.x = D.ax + Math.sin(t * 0.0017 + b.antPh) * 5 * clamp((b.y + 20) / 200, 0, 1);
      b.a = Math.PI / 2 + Math.sin(t * 0.0011 + b.antPh) * 0.25;
      b.v = 0; b.resetFeet = true;
      stepLegs(b, dt, 0);
    }

    /* ---- steering ------------------------------------------------------------ */
    const wrap = (d) => { while (d > Math.PI) d -= Math.PI * 2; while (d < -Math.PI) d += Math.PI * 2; return d; };
    const insideRect = (r, x, y, m = 0) => x > r.x - m && x < r.x + r.w + m && y > r.y - m && y < r.y + r.h + m;

    function think(b, dt, t) {
      const s = dt / 1000, sp = b.sp, S = b.S;
      let want = b.a, speed = b.cruise;

      if (b.mode === 'leave') {
        want = Math.atan2(b.ey - b.y, b.ex - b.x);
        const dist = Math.hypot(b.ex - b.x, b.ey - b.y);
        speed = Math.max(b.sprint * 0.8, dist / Math.max(0.15, (total - t) / 1000 - 0.1));
        return [want, speed];
      }

      // pointer: a looming, close or fast-approaching threat triggers escape
      const dp = Math.hypot(b.x - mx, b.y - my);
      const appr = dp > 1 ? -((b.x - mx) * mvx + (b.y - my) * mvy) / dp : 0;
      const fear = (70 + S * 2.2) * sp.fear + Math.max(0, appr) * 0.12;
      if (dp < fear && b.mode !== 'flee' && !b.hidden) startle(b, mx, my, 1);
      if (b.air || b.fly) return [b.a, 0];

      if (b.mode === 'flee') {
        b.flee -= dt;
        if (dp < fear * 1.3) b.fleeA = Math.atan2(b.y - my, b.x - mx);
        want = b.fleeA;
        speed = b.sprint;
        // the screen edge is a wall too
        if (b.x < 20 || b.x > W - 20 || b.y < 20 || b.y > H - 20) want = Math.atan2(H / 2 - b.y, W / 2 - b.x);
        if (b.flee <= 0) { b.mode = b.kind === 'ant' && !b.trailLeft ? 'trail' : 'explore'; b.pause = rand(300, 900); }
        return [want, speed];
      }

      if (b.mode === 'enter') {
        // walk in toward somewhere inside the page, then start exploring
        want = Math.atan2(b.goY - b.y, b.goX - b.x);
        if (Math.hypot(b.goX - b.x, b.goY - b.y) < 40) b.mode = 'explore';
        return [want, b.cruise * 1.2];
      }

      // a landed fly does not stay long
      if (sp.flyer && !leaving && t > b.landUntil && !reduced) { liftOff(b); return [b.a, 0]; }

      if (b.pause > 0) {
        b.pause -= dt;
        return [b.a + b.turnN * s * 0.4, 0];
      }

      if (b.mode === 'hide') {
        const hd = b.hide;
        if (hd.stage === 'in') {
          want = Math.atan2(hd.cy - b.y, hd.cx - b.x);
          speed = b.cruise * 0.9;
          if (insideRect(hd.r, b.x, b.y, -b.L * 0.9)) { hd.stage = 'under'; hd.until = t + rand(1200, 3600); b.hidden = true; }
        } else if (hd.stage === 'under') {
          speed = 0;
          if (t > hd.until) {
            // come out somewhere else along the edge
            const q = per(hd.r, b.L);
            const [ex, ey] = perPoint(q, rand(0, q.P));
            hd.ex = ex; hd.ey = ey; hd.stage = 'out';
            b.x = clamp(ex, hd.r.x + b.L, hd.r.x + hd.r.w - b.L);
            b.y = clamp(ey, hd.r.y + b.L, hd.r.y + hd.r.h - b.L);
            b.a = Math.atan2(ey - b.y, ex - b.x);
            b.feet.forEach((ft) => { ft.x = b.x; ft.y = b.y; });
            b.resetFeet = true;
          }
        } else {
          want = Math.atan2(hd.ey - b.y, hd.ex - b.x);
          speed = b.cruise;
          if (!insideRect(hd.r, b.x, b.y, b.L * 0.7)) { b.hidden = false; b.hide = null; b.mode = 'explore'; b.pause = rand(200, 600); }
        }
        return [want, speed];
      }

      if (b.mode === 'trail') {
        return null;                                // handled by the trail follower
      }

      // stop-and-go: intermittent locomotion
      if (Math.random() < s * sp.pauseRate) {
        b.pause = rand(sp.pauseDur[0], sp.pauseDur[1]);
        if (sp.groom && Math.random() < 0.6) b.groomUntil = t + b.pause;
      }

      // on a picture: sit there a while
      for (const r of imgs) {
        if (insideRect(r, b.x, b.y, -S) && !b.basked) {
          b.basked = true;
          if (Math.random() < 0.6) b.pause = rand(900, 2600);
        }
      }
      if (b.basked && !imgs.some((r) => insideRect(r, b.x, b.y))) b.basked = false;

      // spontaneous short flight
      if (!reduced && Math.random() < s * sp.flyRand && t < OUT_AT - 1500) { takeOff(b, b.a); return [b.a, 0]; }

      // hide under a card / image now and then
      if (hides.length && !sp.noHide && !b.hidden && Math.random() < s * sp.hideRate && t < OUT_AT - 3000) {
        let best = null, bd = 1e9;
        hides.forEach((r) => { const d = Math.hypot(r.x + r.w / 2 - b.x, r.y + r.h / 2 - b.y); if (d < bd) { bd = d; best = r; } });
        if (best && bd < 520) {
          const q = per(best, -b.L);
          const pr = perProject(q, b.x, b.y);
          const [cx, cy] = perPoint(q, pr.s);
          b.mode = 'hide';
          b.hide = { r: best, stage: 'in', cx, cy };
          b.edge = null;
          return [Math.atan2(cy - b.y, cx - b.x), b.cruise];
        }
      }

      if (b.mode === 'edge' && b.edge) {
        const e = b.edge;
        const pr = perProject(e.q, b.x, b.y);
        const [tx, ty] = perPoint(e.q, pr.s + e.dir * Math.max(S * 1.4, 14));
        want = Math.atan2(ty - b.y, tx - b.x);
        e.t -= dt;
        if (e.t <= 0 || pr.d > S * 3) {
          b.mode = 'explore'; b.edge = null;
          want = b.a + (Math.random() < 0.5 ? -1 : 1) * rand(0.5, 1.2);
        }
        // never follow an edge off the screen
        if (tx < 8 || tx > W - 8 || ty < 8 || ty > H - 8) { e.dir = -e.dir; }
        return [want, speed];
      }

      // explore: correlated random walk
      b.turnN += (-b.turnN * 1.6 + rand(-1, 1) * 9) * s;
      want = b.a + b.turnN * s * 3;
      const m = 40 + S;
      if (b.x < m || b.x > W - m || b.y < m || b.y > H - m) want = Math.atan2(H / 2 - b.y + rand(-80, 80), W / 2 - b.x + rand(-80, 80));

      // thigmotaxis: touched an edge -> follow it
      const cell = near(b.x, b.y);
      for (let i = 0; i < cell.length; i++) {
        const r = rects[cell[i]];
        const q0 = per(r, 0);
        const pr = perProject(q0, b.x, b.y);
        if (pr.d < S * 0.9 + 4 && Math.random() < sp.thig * s * 6) {
          const off = (pr.inside ? -1 : 1) * (S * 0.32 + 2);
          const q = per(r, off);
          const p2 = perProject(q, b.x, b.y);
          const [ax, ay] = perPoint(q, p2.s + 4);
          const tang = Math.atan2(ay - b.y, ax - b.x);
          b.edge = { r, q, dir: Math.cos(wrap(tang - b.a)) >= 0 ? 1 : -1, t: rand(1800, 6500) };
          b.mode = 'edge';
          break;
        }
      }
      return [want, speed];
    }

    /* ---- gait ---------------------------------------------------------------- */
    const femOf = (sp, k) => (Array.isArray(sp.fem) ? sp.fem[k] : sp.fem);
    const tibOf = (sp, k) => (Array.isArray(sp.tib) ? sp.tib[k] : sp.tib);

    function stepLegs(b, dt, turnRate) {
      const sp = b.sp, L = b.L, n = sp.hips.length;
      const rel = clamp(b.v / (sp.sprint * L), 0, 1);
      const stride = L * (sp.stride[0] + (sp.stride[1] - sp.stride[0]) * rel);
      const duty = 0.65 - 0.15 * rel;
      const rate = b.v / stride + Math.abs(turnRate) * 0.35;
      const dPh = rate * dt / 1000;
      b.phase += dPh;
      const c = Math.cos(b.a), s = Math.sin(b.a);
      const swingT = (1 - duty) / Math.max(0.0001, rate);
      const reach2 = (sp.reach * L) * (sp.reach * L);
      for (let i = 0; i < n * 2; i++) {
        const ft = b.feet[i];
        const side = i < n ? -1 : 1, k = i % n;
        // alternating tripod (insects) / tetrapod (spider): neighbours on one
        // side, and the two legs of a pair, are half a cycle apart
        const off = ((k + (side > 0 ? 1 : 0)) & 1) * 0.5;
        const ph = ((b.phase + off) % 1 + 1) % 1;
        const swinging = ph < 1 - duty && dPh > 0;
        const nf = sp.feet[k];
        if (b.resetFeet) {
          const lx = nf[0] * L, ly = side * nf[1] * L;
          ft.x = b.x + lx * c - ly * s; ft.y = b.y + lx * s + ly * c; ft.swing = false; ft.lift = 0;
          continue;
        }
        if (swinging) {
          if (!ft.swing) { ft.swing = true; ft.sx = ft.x; ft.sy = ft.y; }
          const p = ph / (1 - duty);
          // where the hip will be when this foot comes down, plus half a stride
          const ahead = b.v * swingT * (1 - p);
          const lx = nf[0] * L + stride * 0.5, ly = side * nf[1] * L;
          const bx = b.x + c * ahead, by = b.y + s * ahead;
          const tx = bx + lx * c - ly * s, ty = by + lx * s + ly * c;
          const e = p * p * (3 - 2 * p);
          ft.x = ft.sx + (tx - ft.sx) * e; ft.y = ft.sy + (ty - ft.sy) * e;
          ft.lift = Math.sin(p * Math.PI);
        } else {
          ft.swing = false; ft.lift = 0;
          // a foot dragged out of reach (sharp turn, shove) gets re-placed
          const dx = ft.x - b.x, dy = ft.y - b.y;
          if (dx * dx + dy * dy > reach2) {
            const lx = nf[0] * L, ly = side * nf[1] * L;
            ft.x = b.x + lx * c - ly * s; ft.y = b.y + lx * s + ly * c;
          }
        }
      }
      b.resetFeet = false;
      // body yaws toward the stance tripod
      b.sway = Math.sin(b.phase * TAU) * sp.sway * Math.min(1, b.v / (b.cruise + 1));
    }

    // follow-the-leader body: each segment keeps its distance behind the one ahead
    function chainStep(b, dt) {
      const seg = b.seg, sl = b.segL;
      seg[0].x = b.x; seg[0].y = b.y;
      for (let i = 1; i < seg.length; i++) {
        const p = seg[i], q = seg[i - 1];
        const dx = p.x - q.x, dy = p.y - q.y, d = Math.hypot(dx, dy);
        if (d > 0.0001) { p.x = q.x + dx / d * sl; p.y = q.y + dy / d * sl; }
      }
      b.phase += b.v / (b.sp.chain.stride * b.L) * dt / 1000;
    }

    /* ---- drawing --------------------------------------------------------------- */
    const legCol = (b) => b.legCol || b.sp.legCol;
    const LEG = new Float64Array(16 * 7);

    function drawLegs(b, ca, sa, tuck) {
      const sp = b.sp, L = b.L, n = sp.hips.length, N = n * 2;
      const groom = sp.groom && b.groomUntil > tNow && b.v < 3 && !tuck && !b.dead;
      for (let i = 0; i < N; i++) {
        const ft = b.feet[i];
        const side = i < n ? -1 : 1, k = i % n;
        const hx = sp.hips[k][0] * L, hy = side * sp.hips[k][1] * L;
        // foot into body-local coordinates
        let fx, fy;
        if (tuck) {
          fx = hx + (sp.feet[k][0] * L - hx) * 0.45; fy = hy + (side * sp.feet[k][1] * L - hy) * 0.4;
        } else if (groom && k === 0) {
          // a fly rubbing its forelegs together in front of its head
          const w = tNow * 0.03 + (side > 0 ? Math.PI : 0);
          fx = L * (0.44 + 0.05 * Math.sin(w)); fy = side * L * (0.02 + 0.025 * (1 + Math.cos(w * 2)));
        } else {
          const dx = ft.x - b.x, dy = ft.y - b.y;
          fx = dx * ca + dy * sa; fy = -dx * sa + dy * ca;
          if (b.dead && ft.tw !== undefined) {
            const age = (tNow - b.deadAt) / 1000;
            const tw = age < 0.9 ? Math.sin(age * 40 + ft.tw) * 1.6 * (1 - age / 0.9) : 0;
            fx += tw; fy += tw * 0.5;
          }
        }
        const a = femOf(sp, k) * L, c2 = tibOf(sp, k) * L;
        let dx = fx - hx, dy = fy - hy;
        let d = Math.hypot(dx, dy);
        if (d > a + c2 - 0.01) { const kk = (a + c2 - 0.01) / d; dx *= kk; dy *= kk; d = a + c2 - 0.01; fx = hx + dx; fy = hy + dy; }
        d = Math.max(d, Math.abs(a - c2) + 0.01);
        // knee: law of cosines, bent outward (away from the body axis)
        const cosA = clamp((a * a + d * d - c2 * c2) / (2 * a * d), -1, 1);
        const base = Math.atan2(dy, dx), offA = Math.acos(cosA);
        const k1 = base + offA, k2 = base - offA;
        const kx1 = hx + Math.cos(k1) * a, ky1 = hy + Math.sin(k1) * a;
        const kx2 = hx + Math.cos(k2) * a, ky2 = hy + Math.sin(k2) * a;
        const out1 = Math.abs(ky1) > Math.abs(ky2);
        const o = i * 7;
        LEG[o] = hx; LEG[o + 1] = hy;
        LEG[o + 2] = out1 ? kx1 : kx2; LEG[o + 3] = out1 ? ky1 : ky2;
        LEG[o + 4] = fx; LEG[o + 5] = fy; LEG[o + 6] = side;
      }
      // batched: one path per leg segment, not one per leg
      g.strokeStyle = legCol(b);
      g.lineCap = 'round'; g.lineJoin = 'round';
      const thin = sp.legW * L < 0.8;
      g.lineWidth = Math.max(thin ? 0.7 : 1, sp.legW * L * 1.25);
      g.beginPath();
      for (let i = 0; i < N; i++) { const o = i * 7; g.moveTo(LEG[o], LEG[o + 1]); g.lineTo(LEG[o + 2], LEG[o + 3]); }
      g.stroke();
      g.lineWidth = Math.max(thin ? 0.6 : 0.8, sp.legW * L * 0.8);
      g.beginPath();
      for (let i = 0; i < N; i++) { const o = i * 7; g.moveTo(LEG[o + 2], LEG[o + 3]); g.lineTo(LEG[o + 4], LEG[o + 5]); }
      g.stroke();
      // tarsus: a short hooked tip
      if (sp.body !== 'lady') {
        g.lineWidth = Math.max(0.6, sp.legW * L * 0.55);
        g.beginPath();
        for (let i = 0; i < N; i++) {
          const o = i * 7, fx = LEG[o + 4], fy = LEG[o + 5], side = LEG[o + 6];
          const ta = Math.atan2(fy - LEG[o + 3], fx - LEG[o + 2]);
          g.moveTo(fx, fy); g.lineTo(fx + Math.cos(ta + side * 0.5) * L * 0.08, fy + Math.sin(ta + side * 0.5) * L * 0.08);
        }
        g.stroke();
      }
    }

    function drawAntennae(b, t, still) {
      const sp = b.sp, L = b.L;
      const amp = still ? 0.42 : 0.2, fr = still ? 7 : 3.4;
      g.strokeStyle = legCol(b);
      g.fillStyle = legCol(b);
      g.lineCap = 'round';
      for (const side of [-1, 1]) {
        // left and right sweep in antiphase; now and then one flicks
        let sw = Math.sin(t / 1000 * fr + b.antPh + (side > 0 ? Math.PI : 0)) * amp;
        if (b.flick > 0 && side === b.flickSide) sw += Math.sin(b.flick * Math.PI) * 0.45 * b.flickDir;
        const type = sp.antenna;
        if (type === 'elbow') {
          const hx = L * 0.47, hy = side * L * 0.05;
          const a1 = side * (0.9 + sw * 0.5);
          const sx = hx + Math.cos(a1) * L * 0.22, sy = hy + Math.sin(a1) * L * 0.22;
          const a2 = side * (-0.25 + sw) + (b.meet > 0 ? side * -0.3 : 0);
          g.lineWidth = Math.max(0.7, L * 0.05);
          g.beginPath(); g.moveTo(hx, hy); g.lineTo(sx, sy);
          g.lineTo(sx + Math.cos(a2) * L * 0.3, sy + Math.sin(a2) * L * 0.3); g.stroke();
        } else if (type === 'club') {
          const hx = L * 0.46, hy = side * L * 0.06, an = side * (0.55 + sw * 0.6);
          g.lineWidth = Math.max(0.7, L * 0.035);
          const ex = hx + Math.cos(an) * L * 0.16, ey = hy + Math.sin(an) * L * 0.16;
          g.beginPath(); g.moveTo(hx, hy); g.lineTo(ex, ey); g.stroke();
          g.beginPath(); g.arc(ex, ey, L * 0.03, 0, TAU); g.fill();
        } else if (type === 'curve') {
          const hx = L * 0.5, hy = side * L * 0.05;
          const an = side * (0.38 + sw * 0.7);
          g.lineWidth = Math.max(0.8, L * 0.03);
          g.beginPath(); g.moveTo(hx, hy);
          g.quadraticCurveTo(hx + Math.cos(an) * L * 0.3, hy + Math.sin(an) * L * 0.3,
            hx + Math.cos(an + side * 0.35) * L * 0.58, hy + Math.sin(an + side * 0.35) * L * 0.58);
          g.stroke();
        } else if (type === 'whip') {
          // long filiform antennae: sweep wide when still, lie back when running
          const A = sp.ant, hx = A.x * L, hy = side * A.y * L, len = A.len * L;
          const back = clamp(b.v / (b.sprint + 1), 0, 1) * 0.5;
          const an = side * (A.spread + sw * 0.5 + back);
          const tip = an + side * A.curve;
          g.lineWidth = Math.max(0.5, L * A.w);
          g.beginPath(); g.moveTo(hx, hy);
          g.quadraticCurveTo(hx + Math.cos(an) * len * 0.5, hy + Math.sin(an) * len * 0.5,
            hx + Math.cos(tip) * len, hy + Math.sin(tip) * len);
          g.stroke();
        } else if (type === 'palp') {
          // spider: pedipalps, short and thick, tapping
          const hx = L * 0.36, hy = side * L * 0.05, an = side * (0.4 + sw * 0.25);
          g.lineWidth = Math.max(0.8, L * 0.045);
          g.beginPath(); g.moveTo(hx, hy); g.lineTo(hx + Math.cos(an) * L * 0.13, hy + Math.sin(an) * L * 0.13); g.stroke();
        } else if (type === 'short') {
          g.lineWidth = Math.max(0.5, L * 0.025);
          g.beginPath(); g.moveTo(L * 0.31, side * L * 0.02); g.lineTo(L * 0.35, side * L * (0.04 + sw * 0.01)); g.stroke();
        }
      }
    }

    // world light direction expressed in the bug's frame (for highlights)
    const localLight = (ca, sa) => [(-LDX) * ca + (-LDY) * sa, -(-LDX) * sa + (-LDY) * ca];
    const oval = (x, y, rx, ry, rot = 0) => { g.beginPath(); g.ellipse(x, y, rx, ry, rot, 0, TAU); g.fill(); };

    function drawLady(b, ca, sa, open) {
      const L = b.L;
      const [lx, ly] = localLight(ca, sa);
      // pronotum + head
      g.fillStyle = '#121012';
      oval(L * 0.4, 0, L * 0.09, L * 0.14);
      oval(L * 0.29, 0, L * 0.13, L * 0.27);
      g.fillStyle = '#F2EEE4';
      oval(L * 0.3, -L * 0.17, L * 0.06, L * 0.065);
      oval(L * 0.3, L * 0.17, L * 0.06, L * 0.065);
      oval(L * 0.45, -L * 0.06, L * 0.022, L * 0.03);
      oval(L * 0.45, L * 0.06, L * 0.022, L * 0.03);
      if (open > 0) drawWings(b, open);
      // elytra: two halves, hinged at the front of the seam
      for (const side of [-1, 1]) {
        g.save();
        g.translate(L * 0.2, 0);
        g.rotate(side * open * 0.9);
        g.translate(-L * 0.2, 0);
        const grd = g.createRadialGradient(-L * 0.04 + lx * L * 0.16, side * L * 0.1 + ly * L * 0.16, L * 0.02, -L * 0.04, side * L * 0.1, L * 0.36);
        grd.addColorStop(0, '#FF6A4C'); grd.addColorStop(0.55, '#D8261B'); grd.addColorStop(1, '#8E0E0A');
        g.fillStyle = grd;
        g.beginPath();
        g.ellipse(-L * 0.06, 0, L * 0.38, L * 0.37, 0, side < 0 ? Math.PI : 0, side < 0 ? Math.PI * 2 : Math.PI);
        g.closePath(); g.fill();
        g.fillStyle = '#120B0A';
        b.spots.forEach(([sx, sy, sr]) => {
          if (sy * side < 0) return;
          if (sy === 0) { g.beginPath(); g.ellipse(sx * L, 0, sr * L, sr * L * 0.9, 0, side < 0 ? Math.PI : 0, side < 0 ? Math.PI * 2 : Math.PI); g.fill(); return; }
          g.beginPath(); g.arc(sx * L, sy * L, sr * L, 0, TAU); g.fill();
        });
        // specular: glossy dome, highlight toward the light
        g.fillStyle = 'rgba(255,255,255,.55)';
        oval(-L * 0.04 + lx * L * 0.2, side * L * 0.1 + ly * L * 0.2, L * 0.07, L * 0.035, Math.atan2(ly, lx));
        g.restore();
      }
      g.strokeStyle = 'rgba(40,0,0,.55)'; g.lineWidth = 0.8;
      if (open < 0.05) { g.beginPath(); g.moveTo(L * 0.2, 0); g.lineTo(-L * 0.43, 0); g.stroke(); }
    }

    function drawBeetle(b, ca, sa, open) {
      const L = b.L, [r0, g0, b0] = b.hue;
      const [, ly] = localLight(ca, sa);
      // mandibles + head
      g.fillStyle = '#0C0A0C';
      oval(L * 0.41, 0, L * 0.09, L * 0.1);
      g.strokeStyle = '#0C0A0C'; g.lineWidth = Math.max(1, L * 0.035);
      g.beginPath(); g.moveTo(L * 0.47, -L * 0.04); g.quadraticCurveTo(L * 0.55, -L * 0.05, L * 0.55, 0); g.stroke();
      g.beginPath(); g.moveTo(L * 0.47, L * 0.04); g.quadraticCurveTo(L * 0.55, L * 0.05, L * 0.55, 0); g.stroke();
      // pronotum: rounded, heart-shaped shield
      const pg = g.createLinearGradient(0, -L * 0.15 + ly * L * 0.1, 0, L * 0.15);
      pg.addColorStop(0, `rgb(${r0 + 40},${g0 + 40},${b0 + 40})`); pg.addColorStop(1, '#09080A');
      g.fillStyle = pg;
      oval(L * 0.26, 0, L * 0.12, L * 0.15);
      if (open > 0) drawWings(b, open);
      for (const side of [-1, 1]) {
        g.save();
        g.translate(L * 0.14, side * L * 0.01);
        g.rotate(side * open * 0.8);
        g.translate(-L * 0.14, -side * L * 0.01);
        const eg = g.createLinearGradient(0, side * L * 0.18, 0, 0);
        eg.addColorStop(0, '#060507'); eg.addColorStop(0.55, `rgb(${r0},${g0},${b0})`); eg.addColorStop(1, `rgb(${r0 * 0.5 | 0},${g0 * 0.5 | 0},${b0 * 0.5 | 0})`);
        g.fillStyle = eg;
        g.beginPath();
        g.ellipse(-L * 0.12, 0, L * 0.3, L * 0.18, 0, side < 0 ? Math.PI : 0, side < 0 ? Math.PI * 2 : Math.PI);
        g.closePath(); g.fill();
        // striae
        g.strokeStyle = 'rgba(0,0,0,.4)'; g.lineWidth = 0.6;
        for (const yy of [0.05, 0.1]) { g.beginPath(); g.moveTo(L * 0.1, side * L * yy); g.lineTo(-L * 0.36, side * L * yy * 0.7); g.stroke(); }
        // metallic streak toward the light
        g.strokeStyle = `rgba(${Math.min(255, r0 * 3 + 60)},${Math.min(255, g0 * 3 + 60)},${Math.min(255, b0 * 3 + 60)},${0.35 + 0.35 * Math.max(0, -ly * side)})`;
        g.lineWidth = Math.max(1, L * 0.035);
        g.beginPath(); g.moveTo(L * 0.08, side * L * 0.08); g.quadraticCurveTo(-L * 0.12, side * L * 0.11, -L * 0.33, side * L * 0.05); g.stroke();
        g.restore();
      }
      if (open < 0.05) { g.strokeStyle = 'rgba(0,0,0,.6)'; g.lineWidth = 0.8; g.beginPath(); g.moveTo(L * 0.14, 0); g.lineTo(-L * 0.42, 0); g.stroke(); }
    }

    function drawAnt(b, ca, sa) {
      const L = b.L;
      const [lx, ly] = localLight(ca, sa);
      const body = b.red ? '#7A2E16' : '#1E1612', gas = '#14100E';
      g.fillStyle = gas;
      oval(-L * 0.28, 0, L * 0.21, L * 0.15);
      g.fillStyle = 'rgba(255,255,255,.28)';
      oval(-L * 0.28 + lx * L * 0.08, ly * L * 0.07, L * 0.06, L * 0.03);
      g.fillStyle = body;
      oval(-L * 0.04, 0, L * 0.04, L * 0.045);         // petiole node
      oval(L * 0.1, 0, L * 0.13, L * 0.065);           // mesosoma
      g.fillStyle = b.red ? '#3A160C' : gas;
      oval(L * 0.36, 0, L * 0.11, L * 0.1);            // head
      if (b.crumb) { g.fillStyle = '#F3EBD6'; oval(L * 0.52, 0, L * 0.09, L * 0.07, 0.4); }
    }

    function drawSilver(b, ca, sa) {
      const L = b.L;
      const [lx, ly] = localLight(ca, sa);
      // three caudal filaments
      g.strokeStyle = 'rgba(118,122,130,.9)'; g.lineWidth = Math.max(0.5, L * 0.018); g.lineCap = 'round';
      g.beginPath();
      g.moveTo(-L * 0.38, 0); g.lineTo(-L * 0.76, 0);
      g.moveTo(-L * 0.37, -L * 0.02); g.lineTo(-L * 0.7, -L * 0.15);
      g.moveTo(-L * 0.37, L * 0.02); g.lineTo(-L * 0.7, L * 0.15);
      g.stroke();
      // tapered, scaled body: broad behind the head, narrowing to the tail
      const gr = g.createLinearGradient(0, -L * 0.14, 0, L * 0.14);
      gr.addColorStop(0, '#5A5E66'); gr.addColorStop(0.5, '#CDD1D8'); gr.addColorStop(1, '#5A5E66');
      g.fillStyle = gr;
      g.beginPath(); g.moveTo(L * 0.44, 0);
      g.bezierCurveTo(L * 0.42, -L * 0.13, L * 0.2, -L * 0.14, L * 0.05, -L * 0.125);
      g.quadraticCurveTo(-L * 0.25, -L * 0.08, -L * 0.4, -L * 0.02);
      g.lineTo(-L * 0.4, L * 0.02);
      g.quadraticCurveTo(-L * 0.25, L * 0.08, L * 0.05, L * 0.125);
      g.bezierCurveTo(L * 0.2, L * 0.14, L * 0.42, L * 0.13, L * 0.44, 0);
      g.fill();
      // segment lines
      g.strokeStyle = 'rgba(60,62,70,.32)'; g.lineWidth = 0.6;
      g.beginPath();
      for (let i = 0; i < 8; i++) {
        const x = L * (0.28 - i * 0.08), w = L * (0.125 - i * 0.012);
        g.moveTo(x, -w); g.quadraticCurveTo(x - L * 0.025, 0, x, w);
      }
      g.stroke();
      // the silver sheen sits toward the light
      g.fillStyle = 'rgba(255,255,255,.32)';
      oval(L * 0.08 + lx * L * 0.04, ly * L * 0.05, L * 0.22, L * 0.028);
    }

    function drawRoach(b, ca, sa) {
      const L = b.L, ger = b.german;
      const [lx, ly] = localLight(ca, sa);
      // cerci
      g.strokeStyle = ger ? '#5A3A1A' : '#3A1A0A'; g.lineWidth = Math.max(0.6, L * 0.022); g.lineCap = 'round';
      g.beginPath();
      g.moveTo(-L * 0.44, -L * 0.05); g.lineTo(-L * 0.56, -L * 0.09);
      g.moveTo(-L * 0.44, L * 0.05); g.lineTo(-L * 0.56, L * 0.09);
      g.stroke();
      // tegmina: leathery forewings over the abdomen, darker at the margins
      const wg = g.createLinearGradient(0, -L * 0.2, 0, L * 0.2);
      const e = ger ? '#6A4422' : '#4E200C', m = ger ? '#B88A52' : '#8E4620';
      wg.addColorStop(0, e); wg.addColorStop(0.5, m); wg.addColorStop(1, e);
      g.fillStyle = wg;
      oval(-L * 0.1, 0, L * 0.39, L * 0.19);
      // right wing overlaps the left: the seam sits off-centre
      g.strokeStyle = 'rgba(30,10,0,.5)'; g.lineWidth = 0.7;
      g.beginPath(); g.moveTo(L * 0.16, L * 0.01); g.quadraticCurveTo(-L * 0.15, L * 0.035, -L * 0.48, -L * 0.01); g.stroke();
      // gloss
      g.fillStyle = 'rgba(255,235,210,.2)';
      oval(-L * 0.1 + lx * L * 0.12, ly * L * 0.09, L * 0.2, L * 0.035);
      // pronotum: a shield over the head
      g.fillStyle = '#C69A60';
      oval(L * 0.27, 0, L * 0.12, L * 0.17);
      if (ger) {
        g.fillStyle = '#3A2410';
        oval(L * 0.27, -L * 0.05, L * 0.085, L * 0.022);
        oval(L * 0.27, L * 0.05, L * 0.085, L * 0.022);
      } else {
        g.fillStyle = '#5E2C12';
        oval(L * 0.25, 0, L * 0.085, L * 0.12);
      }
      g.fillStyle = 'rgba(255,240,220,.22)';
      oval(L * 0.27 + lx * L * 0.05, ly * L * 0.07, L * 0.05, L * 0.025);
      // head just peeking out from under it
      g.fillStyle = ger ? '#6A4422' : '#3A1A0A';
      oval(L * 0.4, 0, L * 0.05, L * 0.065);
    }

    function drawSpider(b, ca, sa) {
      const L = b.L;
      const [lx, ly] = localLight(ca, sa);
      // abdomen with a pale chevron folium
      const ag = g.createRadialGradient(-L * 0.2 + lx * L * 0.1, ly * L * 0.1, L * 0.03, -L * 0.2, 0, L * 0.32);
      ag.addColorStop(0, '#7A644E'); ag.addColorStop(1, '#382A1E');
      g.fillStyle = ag;
      oval(-L * 0.2, 0, L * 0.3, L * 0.23);
      g.strokeStyle = 'rgba(200,176,138,.45)'; g.lineWidth = Math.max(0.6, L * 0.028); g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath();
      for (let i = 0; i < 4; i++) {
        const x = -L * (0.1 + i * 0.08), w = L * (0.12 - i * 0.022);
        g.moveTo(x - L * 0.05, -w); g.lineTo(x, 0); g.lineTo(x - L * 0.05, w);
      }
      g.stroke();
      g.fillStyle = 'rgba(28,20,14,.55)';
      oval(-L * 0.04, 0, L * 0.08, L * 0.022);
      // cephalothorax with radial grooves
      g.fillStyle = '#56432F';
      oval(L * 0.22, 0, L * 0.17, L * 0.14);
      g.strokeStyle = 'rgba(28,20,12,.5)'; g.lineWidth = 0.6;
      g.beginPath();
      for (const side of [-1, 1]) for (let i = 0; i < 4; i++) {
        const an = side * (0.5 + i * 0.6);
        g.moveTo(L * 0.2, 0); g.lineTo(L * 0.2 + Math.cos(an) * L * 0.13, Math.sin(an) * L * 0.11);
      }
      g.stroke();
      // chelicerae + eyes
      g.fillStyle = '#261A12';
      oval(L * 0.38, -L * 0.035, L * 0.04, L * 0.03);
      oval(L * 0.38, L * 0.035, L * 0.04, L * 0.03);
      g.fillStyle = '#0A0808';
      g.beginPath();
      for (const [ex, ey] of [[0.345, 0.025], [0.335, 0.062], [0.315, 0.035], [0.3, 0.07]]) {
        g.moveTo(L * ex + L * 0.017, L * ey); g.arc(L * ex, L * ey, L * 0.017, 0, TAU);
        g.moveTo(L * ex + L * 0.017, -L * ey); g.arc(L * ex, -L * ey, L * 0.017, 0, TAU);
      }
      g.fill();
    }

    function drawFly(b, ca, sa) {
      const L = b.L, inAir = !!b.air || b.z > 3;
      const [lx, ly] = localLight(ca, sa);
      // abdomen: grey with a dark median band and buff sides
      g.fillStyle = '#4E4A44';
      oval(-L * 0.17, 0, L * 0.2, L * 0.15);
      g.fillStyle = 'rgba(190,160,96,.32)';
      oval(-L * 0.12, -L * 0.1, L * 0.08, L * 0.04);
      oval(-L * 0.12, L * 0.1, L * 0.08, L * 0.04);
      g.fillStyle = 'rgba(20,18,16,.5)';
      oval(-L * 0.18, 0, L * 0.17, L * 0.035);
      // thorax with four dark stripes
      g.fillStyle = '#5A5650';
      oval(L * 0.07, 0, L * 0.14, L * 0.14);
      g.fillStyle = '#22201E';
      g.beginPath();
      for (const y of [-0.075, -0.025, 0.025, 0.075]) { g.moveTo(L * 0.19, y * L); g.ellipse(L * 0.07, y * L, L * 0.12, L * 0.012, 0, 0, TAU); }
      g.fill();
      if (inAir) drawAirWings(b);
      else {
        // at rest the wings lie back in a shallow V, clear with dark veins
        g.fillStyle = 'rgba(222,228,238,.3)';
        g.strokeStyle = 'rgba(40,40,44,.38)'; g.lineWidth = 0.5;
        for (const side of [-1, 1]) {
          g.beginPath(); g.ellipse(-L * 0.2, side * L * 0.12, L * 0.3, L * 0.1, -side * 0.3, 0, TAU); g.fill(); g.stroke();
          g.beginPath(); g.moveTo(L * 0.06, side * L * 0.05); g.lineTo(-L * 0.42, side * L * 0.2); g.stroke();
        }
      }
      // head and the big compound eyes
      g.fillStyle = '#2E2A26';
      oval(L * 0.25, 0, L * 0.06, L * 0.13);
      g.fillStyle = '#7A2414';
      oval(L * 0.26, -L * 0.085, L * 0.07, L * 0.06);
      oval(L * 0.26, L * 0.085, L * 0.07, L * 0.06);
      g.fillStyle = 'rgba(255,210,190,.35)';
      oval(L * 0.26 + lx * L * 0.03, -L * 0.085 + ly * L * 0.025, L * 0.025, L * 0.015);
      oval(L * 0.26 + lx * L * 0.03, L * 0.085 + ly * L * 0.025, L * 0.025, L * 0.015);
    }

    // beating wings: a translucent blur over the stroke plane, plus one
    // sharper instant of the wing so it reads as a wing, not a disc
    function drawAirWings(b) {
      const L = b.L, ph = tNow * 0.09 + b.antPh, k = 0.5 + 0.5 * Math.sin(ph);
      for (const side of [-1, 1]) {
        g.fillStyle = 'rgba(225,230,240,.16)';
        oval(L * 0.02, side * L * 0.27, L * 0.2, L * 0.27, side * (-0.25 + k * 0.5));
        g.fillStyle = 'rgba(225,230,240,.26)';
        oval(L * (0.02 - k * 0.08), side * L * 0.27 * (0.6 + 0.4 * k), L * 0.16, L * 0.19, side * (-0.6 + k * 0.9));
      }
    }

    function drawWings(b, open) {
      // hind wings: translucent membranes, flapping (motion-blurred)
      const L = b.L, fl = 0.75 + 0.25 * Math.sin(tNow * 0.09);
      g.fillStyle = `rgba(210,200,185,${0.32 * open})`;
      for (const side of [-1, 1]) oval(-L * 0.12, side * L * 0.36 * fl * open, L * 0.36, L * 0.22 * open, side * 0.4);
    }

    const BODY = { lady: drawLady, beetle: drawBeetle, ant: drawAnt, silver: drawSilver, roach: drawRoach, spider: drawSpider, fly: drawFly };
    const HARD = { lady: 1, beetle: 1, roach: 1 };

    function drawBug(b, t) {
      if (b.seg) { drawChain(b); return; }
      const sp = b.sp, L = b.L, z = b.z;
      const ang = b.a + b.sway;
      const ca = Math.cos(ang), sa = Math.sin(ang);
      const sc = 1 + z / 520;                       // closer to the viewer as it rises
      // shadow: offset away from the light, softer and fainter with height
      const so = 1.6 + z * 0.55;
      const sw = sp.shadow;
      g.save();
      g.globalAlpha = b.alpha * clamp(0.75 - z / 160, 0.18, 0.75) * (dark ? 0.8 : 1);
      g.translate(b.x + LDX * so, b.y + LDY * so);
      g.rotate(ang);
      const blur = 1 + z / 40;
      g.drawImage(SH, -L * 0.55 * sw[0] * blur, -L * 0.55 * sw[1] * blur, L * 1.1 * sw[0] * blur, L * 1.1 * sw[1] * blur);
      g.restore();

      g.save();
      g.globalAlpha = b.alpha;
      g.translate(b.x, b.y - z * 0.15);
      g.rotate(ang);
      g.scale(sc * (b.dead ? 1.12 : 1), sc * (b.dead ? 1.18 : 1));
      const open = b.fly ? b.fly.open : 0;
      drawLegs(b, ca, sa, b.drop ? b.drop.st !== 'hang' : z > 3);
      if (!b.dead) drawAntennae(b, t, b.v < 4);
      if (open > 0 && !sp.ownWings) drawWings(b, open);
      BODY[sp.body](b, ca, sa, open);
      if (b.dead) {
        // crushed: darker, and hard shells crack
        g.fillStyle = 'rgba(0,0,0,.28)';
        oval(-L * 0.05, 0, L * 0.38 * Math.min(1, sw[0]), L * 0.3 * Math.min(1, sw[1] * 1.3));
        if (HARD[sp.body]) {
          g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 0.7;
          g.beginPath(); g.moveTo(L * 0.2, -L * 0.15); g.lineTo(-L * 0.02, L * 0.02); g.lineTo(-L * 0.1, -L * 0.04); g.lineTo(-L * 0.3, L * 0.16); g.stroke();
        }
      }
      g.restore();
    }

    const TX = new Float64Array(32), TY = new Float64Array(32);
    function drawChain(b) {
      const sp = b.sp, C = sp.chain, seg = b.seg, n = seg.length, L = b.L, w = C.w * L, sl = b.segL;
      g.save();
      g.globalAlpha = b.alpha;
      g.lineCap = 'round'; g.lineJoin = 'round';
      // contact shadow: one soft stroke along the body
      g.strokeStyle = dark ? 'rgba(0,0,0,.24)' : 'rgba(0,0,0,.17)';
      g.lineWidth = w * 2.6;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const x = seg[i].x + LDX * 2.2, y = seg[i].y + LDY * 2.2;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.stroke();
      for (let i = 0; i < n; i++) {
        const q = seg[Math.max(0, i - 1)], r = seg[Math.min(n - 1, i + 1)];
        let tx = q.x - r.x, ty = q.y - r.y;
        const tl = Math.hypot(tx, ty) || 1;
        TX[i] = tx / tl; TY[i] = ty / tl;
      }
      // legs: a metachronal wave running tail-ward, left and right in antiphase
      g.strokeStyle = sp.legCol; g.lineWidth = Math.max(0.6, L * C.legW);
      g.beginPath();
      for (let i = 1; i < n; i++) {
        const p = seg[i], tx = TX[i], ty = TY[i], nx = -ty, ny = tx;
        const ult = i === n - 1;
        const ph = b.phase * TAU - i * C.wave;
        for (const side of [-1, 1]) {
          const ll = C.leg * L * (ult ? 1.8 : 1);
          let fa = b.dead ? 0.15 * side : Math.sin(ph + (side > 0 ? Math.PI : 0)) * 0.5;
          if (ult) fa = -1.15;                       // the last pair trails behind
          const ox = nx * side, oy = ny * side, c = Math.cos(fa), s = Math.sin(fa);
          const fx = ox * c + tx * s, fy = oy * c + ty * s;
          const bx = p.x + ox * w * 0.8, by = p.y + oy * w * 0.8;
          g.moveTo(bx, by);
          g.lineTo(bx + (ox * 0.8 + fx * 0.2) * ll * 0.55, by + (oy * 0.8 + fy * 0.2) * ll * 0.55);
          g.lineTo(bx + fx * ll, by + fy * ll);
        }
      }
      g.stroke();
      // antennae and forcipules
      const h = seg[0], hx = TX[0], hy = TY[0];
      g.lineWidth = Math.max(0.6, L * 0.008);
      g.strokeStyle = '#9A6A30';
      g.beginPath();
      for (const side of [-1, 1]) {
        const sw = b.dead ? 0 : Math.sin(tNow * 0.004 + b.antPh + (side > 0 ? Math.PI : 0)) * 0.25;
        const an = Math.atan2(hy, hx) + side * (0.35 + sw), len = L * 0.22;
        const bx = h.x + hx * w * 0.9 - hy * side * w * 0.4, by = h.y + hy * w * 0.9 + hx * side * w * 0.4;
        g.moveTo(bx, by);
        g.quadraticCurveTo(bx + Math.cos(an) * len * 0.5, by + Math.sin(an) * len * 0.5,
          bx + Math.cos(an + side * 0.3) * len, by + Math.sin(an + side * 0.3) * len);
      }
      g.stroke();
      // body: flat segments with dark tergite margins, tail to head in one path
      g.fillStyle = '#86421A';
      g.beginPath();
      for (let i = n - 1; i >= 0; i--) {
        const p = seg[i], ang = Math.atan2(TY[i], TX[i]);
        const rx = sl * 0.64, ry = w * (i === 0 ? 1.1 : i > n - 3 ? 0.85 : 1) * (b.dead ? 1.2 : 1);
        g.moveTo(p.x + Math.cos(ang) * rx, p.y + Math.sin(ang) * rx);
        g.ellipse(p.x, p.y, rx, ry, ang, 0, TAU);
      }
      g.fill();
      if (b.dead) { g.fillStyle = 'rgba(0,0,0,.3)'; g.fill(); }
      g.strokeStyle = 'rgba(52,22,8,.7)'; g.lineWidth = 0.8;
      g.beginPath();
      for (let i = 1; i < n; i++) {
        const p = seg[i], tx = TX[i], ty = TY[i], ry = w * 0.9;
        const bx = p.x - tx * sl * 0.45, by = p.y - ty * sl * 0.45;
        g.moveTo(bx + ty * ry, by - tx * ry); g.lineTo(bx - ty * ry, by + tx * ry);
      }
      g.stroke();
      // a dull sheen along the back, toward the light
      g.strokeStyle = 'rgba(255,220,170,.18)'; g.lineWidth = w * 0.5;
      g.beginPath();
      for (let i = 0; i < n; i++) {
        const x = seg[i].x - LDX * w * 0.3, y = seg[i].y - LDY * w * 0.3;
        if (i) g.lineTo(x, y); else g.moveTo(x, y);
      }
      g.stroke();
      // head plate and forcipules
      g.fillStyle = '#4E200A';
      oval(h.x + hx * w * 0.3, h.y + hy * w * 0.3, w * 1.15, w * 1.0, Math.atan2(hy, hx));
      g.strokeStyle = '#2A1006'; g.lineWidth = Math.max(0.7, w * 0.35);
      g.beginPath();
      for (const side of [-1, 1]) {
        const bx = h.x + hx * w * 0.8 - hy * side * w * 0.6, by = h.y + hy * w * 0.8 + hx * side * w * 0.6;
        g.moveTo(bx, by);
        g.quadraticCurveTo(bx + hx * w * 1.0 - hy * side * w * 0.3, by + hy * w * 1.0 + hx * side * w * 0.3,
          h.x + hx * w * 1.9, h.y + hy * w * 1.9);
      }
      g.stroke();
      g.restore();
    }

    function drawSplat(sp, t, alpha) {
      const age = (t - sp.t0) / 1000;
      const [r, gg, bb] = sp.col;
      g.save();
      g.globalAlpha = alpha;
      g.translate(sp.x, sp.y);
      // smear under the body
      g.fillStyle = `rgba(${r * 0.7 | 0},${gg * 0.7 | 0},${bb * 0.7 | 0},.55)`;
      oval(0, 0, sp.size * 0.55, sp.size * 0.42, sp.smear);
      g.fillStyle = `rgba(${r},${gg},${bb},.82)`;
      g.strokeStyle = `rgba(${r},${gg},${bb},.7)`;
      g.lineCap = 'round';
      sp.drops.forEach((d) => {
        const k = 1 - Math.exp(-age / d.tau);
        const dist = d.reach * k + sp.size * 0.3;
        const x = Math.cos(d.a) * dist, y = Math.sin(d.a) * dist;
        if (d.r > 0.9) {
          // a tail where the drop smeared across the glass
          g.lineWidth = d.r * 0.75;
          g.beginPath(); g.moveTo(x - Math.cos(d.a) * d.reach * k * 0.45, y - Math.sin(d.a) * d.reach * k * 0.45); g.lineTo(x, y); g.stroke();
        }
        oval(x, y, d.r * (1 + 0.6 * (1 - k)), d.r, d.a);
      });
      g.restore();
    }

    // silk: the line a spider hangs on, and the dragline it leaves on landing
    function drawSilk(t, alpha) {
      g.save();
      g.globalAlpha = alpha;
      g.strokeStyle = dark ? 'rgba(235,235,242,.5)' : 'rgba(110,110,120,.45)';
      g.lineWidth = 0.6;
      g.beginPath();
      for (const b of list) {
        if (b.gone || t < b.wakeAt) continue;
        if (b.drop) {
          g.moveTo(b.drop.ax, -4);
          g.lineTo(b.x - Math.cos(b.a) * b.L * 0.45, b.y - b.z * 0.15 - Math.sin(b.a) * b.L * 0.45);
        }
      }
      g.stroke();
      for (const b of list) {
        const th = b.thread;
        if (!th || b.gone) continue;
        const k = clamp(1 - (t - th.t0) / 5000, 0, 1);
        if (k <= 0) { b.thread = null; continue; }
        g.globalAlpha = alpha * k;
        g.beginPath(); g.moveTo(th.ax, -4); g.lineTo(th.x, th.y);
        if (!b.dead && t - th.t0 < 2500) g.lineTo(b.x - Math.cos(b.a) * b.L * 0.45, b.y - Math.sin(b.a) * b.L * 0.45);
        g.stroke();
      }
      g.restore();
    }

    /* ---- trail ants ------------------------------------------------------------ */
    function antOnTrail(b, dt, t) {
      const s = dt / 1000;
      if (b.meet > 0) { b.meet -= dt; b.v = 0; return; }
      const speed = b.cruise;
      b.ts += b.tdir * speed * s;
      if (t < OUT_AT) {
        if (b.ts > TRAIL_LEN + 20) { b.ts = -rand(20, 120); }
        if (b.ts < -140 && b.tdir < 0) { b.ts = TRAIL_LEN + rand(20, 120); }
      }
      // osmotropotactic zig-zag about the trail, keeping to a lane
      const [px, py, pa] = trailAt(b.ts);
      const zz = Math.sin(b.ts / (b.L * 2.6) * Math.PI * 2 + b.antPh) * 1.8;
      const lat = b.lane + zz;
      const nx = -Math.sin(pa), ny = Math.cos(pa);
      const x = px + nx * lat, y = py + ny * lat;
      const a = Math.atan2(y - b.y, x - b.x);
      const moved = Math.hypot(x - b.x, y - b.y);
      if (moved > 0.01) b.a = a;
      b.v = moved / Math.max(0.001, s);
      b.x = x; b.y = y;
      // head-on meeting: stop and antennate
      if (!b.met || t - b.met > 2500) {
        for (const o of list) {
          if (o === b || o.kind !== 'ant' || o.mode !== 'trail' || o.tdir === b.tdir || o.dead || o.gone) continue;
          if (Math.abs(o.ts - b.ts) < b.L * 0.9 && Math.random() < 0.5) {
            const d = rand(250, 600);
            b.meet = d; o.meet = d; b.met = t; o.met = t;
            break;
          }
        }
      }
    }

    /* ---- main loop --------------------------------------------------------------- */
    let tNow = 0;
    let leaving = false;
    const upper = [];
    loop((dt, t) => {
      if (t > total) return false;
      dt = Math.max(0, dt);
      tNow = t;
      const s = dt / 1000;
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.clearRect(0, 0, g.canvas.width, g.canvas.height);
      g.setTransform(dpr, 0, 0, dpr, 0, 0);

      // the ant queue drains as the column files in
      antQ[0] = Math.max(0, antQ[0] - 55 * s); antQ[1] = Math.max(0, antQ[1] - 55 * s);
      escalate(t, dt);

      if (!leaving && t >= OUT_AT) {
        leaving = true;
        for (const b of list) {
          if (b.dead || b.gone) continue;
          b.hidden = false; b.hide = null; b.edge = null; b.pause = 0; b.meet = 0; b.groomUntil = 0;
          // nearest way off the screen
          const dl = b.x, dr = W - b.x, dtp = b.y, db = H - b.y, m = Math.min(dl, dr, dtp, db);
          b.ex = m === dl ? -60 : m === dr ? W + 60 : b.x + rand(-40, 40);
          b.ey = m === dtp ? -60 : m === db ? H + 60 : b.y + rand(-40, 40);
          if (b.drop) { b.drop.st = 'up'; continue; }
          if (b.sp.flyer && !reduced) {
            if (!b.air) liftOff(b);
            b.air.leave = true; b.air.ex = b.x + (b.ex - b.x) * 4; b.air.ey = b.y + (b.ey - b.y) * 4;
            continue;
          }
          if (b.kind === 'lady' && !reduced && !b.fly && Math.random() < 0.7) takeOff(b, 0, [b.x + (b.ex - b.x) * 1.6, b.y + (b.ey - b.y) * 1.6]);
          else if (!b.fly) b.mode = 'leave';
        }
      }

      const fadeEnd = clamp((total - t) / 180, 0, 1);
      const splatA = envelope(t, total, 1, OUT * 0.7);
      splats.forEach((sp) => drawSplat(sp, t, splatA));
      drawSilk(t, fadeEnd);
      for (const b of dead) { if (!b.gone) { b.alpha = fadeEnd; drawBug(b, t); } }

      upper.length = 0;
      let anyGone = false;
      for (const b of list) {
        if (b.gone) { anyGone = true; continue; }
        if (b.dead) continue;
        if (t < b.wakeAt) continue;
        b.alpha = fadeEnd;
        // antenna flick: a sudden single twitch, now and then
        if (b.flick > 0) b.flick -= dt / 180;
        else if (Math.random() < s * 0.7) { b.flick = 1; b.flickSide = Math.random() < 0.5 ? -1 : 1; b.flickDir = Math.random() < 0.5 ? -1 : 1; }

        if (b.drop) { dropStep(b, dt, t); if (b.gone) anyGone = true; else upper.push(b); continue; }
        if (b.air) { airStep(b, dt, t); upper.push(b); continue; }

        if (b.mode === 'fly' && b.fly) {
          const fl = b.fly;
          fl.t += dt;
          if (fl.t < fl.prep) {
            fl.open = easeOut3(fl.t / fl.prep);
          } else if (fl.t < fl.prep + fl.dur) {
            const p = (fl.t - fl.prep) / fl.dur;
            const e = p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2;
            const nx = fl.x0 + (fl.tx - fl.x0) * e, ny = fl.y0 + (fl.ty - fl.y0) * e;
            b.a += wrap(Math.atan2(ny - b.y, nx - b.x) - b.a) * Math.min(1, s * 10);
            b.x = nx; b.y = ny;
            b.z = 4 * fl.zmax * p * (1 - p) * (fl.away ? 1 + p : 1);
            fl.open = 1;
          } else if (fl.t < fl.prep + fl.dur + fl.land && !fl.away) {
            b.z = 0;
            fl.open = 1 - easeOut3((fl.t - fl.prep - fl.dur) / fl.land);
          } else if (!fl.away) {
            b.fly = null; b.z = 0; b.mode = leaving ? 'leave' : 'explore'; b.pause = rand(200, 700); b.resetFeet = true;
          }
          upper.push(b);
          continue;
        }

        if (b.mode === 'trail' && !leaving) {
          antOnTrail(b, dt, t);
          stepLegs(b, dt, 0);
          // pointer near the trail: that ant bolts off it
          const dp = Math.hypot(b.x - mx, b.y - my);
          if (dp < 60 + b.L * 2) { startle(b, mx, my, 1); }
          drawBug(b, t);
          continue;
        }

        const res = think(b, dt, t);
        if (b.air || b.fly) { upper.push(b); continue; }      // just took off
        let want = b.a, speed = 0;
        if (res) { want = res[0]; speed = res[1]; }
        const tl = b.sp.turn * s * (speed > b.cruise * 1.5 ? 2 : 1);
        const turn = clamp(wrap(want - b.a), -tl, tl);
        b.a += turn;
        // insects accelerate and stop fast (~80 ms)
        b.v += (speed - b.v) * Math.min(1, s * 12);
        b.x += Math.cos(b.a) * b.v * s;
        b.y += Math.sin(b.a) * b.v * s;
        if (b.seg) { chainStep(b, dt); drawBug(b, t); continue; }
        stepLegs(b, dt, turn / Math.max(0.001, s));
        if (b.hidden && b.hide && b.hide.stage === 'under') continue;
        if (b.hide) {
          // half under a card: clip the bug to outside that card
          const r = b.hide.r;
          g.save();
          g.beginPath(); g.rect(-10, -10, W + 20, H + 20); g.rect(r.x, r.y, r.w, r.h);
          g.clip('evenodd');
          drawBug(b, t);
          g.restore();
        } else drawBug(b, t);
      }
      // anything off the ground is drawn over everything on it
      for (const b of upper) drawBug(b, t);
      if (anyGone) {
        let j = 0;
        for (let i = 0; i < list.length; i++) if (!list[i].gone) list[j++] = list[i];
        list.length = j;
        for (let i = dead.length - 1; i >= 0; i--) if (dead[i].gone) dead.splice(i, 1);
      }
    });

    return total;
  }

  sfx.register('bugs', bugs);
})();
