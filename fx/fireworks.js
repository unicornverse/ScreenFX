/* Screenick effect module — registers into the runtime in content.js. */
(() => {
  const sfx = window.__screenick;
  if (!sfx || !sfx.kit) return;
  // eslint-disable-next-line no-unused-vars
  const { R, SPRING, SPRING_MS, rand, rint, pick, clamp, svgFrom, el, div, later, listen, loop, canvasLayer, envelope, easeOut3, easeIn2, shake, breathe, pageLuminance, gl, lockScroll, blocks } = sfx.kit;

  /* ========================================================================
   * 7. FIREWORKS: night falls on the real page and a show lights it up.
   *
   *    LIGHTING. The page is treated as a matte wall with the show in front
   *    of it. Each burst is a point light at height z off that wall, so the
   *    irradiance it lands is the exact Lambert/inverse-square result
   *        E = I * z^3 / (r^2 + z^2)^1.5        (1 straight under the burst)
   *    and the page is relit as albedo x (night ambient + sum of bursts),
   *    in linear light. The night ambient is a dim, cool moonlit grade with
   *    warm light pollution low down. At these levels vision is mesopic, so
   *    colour drains out of the page and comes back only where a burst
   *    lights it. A burst's intensity is a short break-charge flash plus the
   *    summed brightness of its burning stars, so the light dies away as the
   *    stars do and follows their centroid as they droop. Smoke from every
   *    break lingers, drifts downwind, and is lit by later bursts.
   *
   *    BALLISTICS. A shell leaves the mortar at v0 = sqrt(2 g h) for its break
   *    height h and the time fuse fires at the apex, T = v0 / g. It spits a
   *    faint rising tail of charcoal sparks on the way up. At the break the
   *    stars leave on a sphere (projected, so they crowd toward the rim like
   *    a real shell) with a few % speed spread, carrying the shell's own
   *    velocity. Every particle then obeys linear air drag relative to the
   *    moving air (wind) plus gravity, integrated exactly per step:
   *        v' = -k (v - w) + g      v_T = w + g/k
   *        v(t+dt) = v_T + (v - v_T) e^(-k dt)
   *    so stars open fast, hang, then sink at terminal speed g/k and drift
   *    with the wind. Spark trails are not drawn lines: every trail is a
   *    stream of real spark particles shed by the star, each with its own
   *    heavy drag, so willow and kamuro trails droop and sway.
   *
   *    BURN. Stars ignite white-hot, settle into their emitter colour, then
   *    cool through orange to a dull ember while flickering out. Emitters:
   *    Sr red, Ba green, Cu blue, Na yellow, Sr+Cu purple, Ca orange, Cu+Ba
   *    aqua, Mg/Ti white, Al/Ti silver, charcoal gold.
   *
   *    SHELLS. Six classic Japanese/European spherical shells, chosen for
   *    how real they read rather than for novelty: peony (clean colour,
   *    sometimes a pistil core or colour-change stars), chrysanthemum
   *    (stars trailing charcoal sparks), willow (long drooping gold), brocade
   *    (gold with delayed-flash glitter), kamuro (very dense, very long
   *    hanging crown) and palm (a few heavy comets on a thick rising trunk).
   *    Pattern and novelty shells (rings, strobes, crossettes) are left out
   *    on purpose: on a screen they read as graphics, not as fire.
   *
   *    PACING. Steady show, slowly building, a beat of quiet, then a finale
   *    of salvos that ends on a hanging gold crown as dawn comes up. Star
   *    lifetimes are trimmed near the end so nothing is cut off mid-burn.
   *
   *    PERFORMANCE. One typed-array particle pool (swap-remove), strokes
   *    batched by colour x burn-stage x alpha x width, glow as pre-rendered
   *    sprites, emission throttled by pool fill and measured frame time.
   *
   *    PHOTOSENSITIVITY. Break flashes are grouped. Breaks within 60ms count
   *    as one flash; another flash may only start 380ms later, otherwise
   *    the break lights the page through its stars alone. That keeps it at
   *    <= 3 flashes per second, finale included. ctx.reduced drops the break
   *    flash, glitter and twinkle, thins the shells and slows the launches.
   * ====================================================================== */

  const FRAG = `
uniform vec4 uL[8];      // light: x, y, intensity
uniform vec3 uLc[8];     // light colour
uniform vec4 uS[14];     // smoke puff: x, y, radius, density
uniform vec3 uAmbTop, uAmbBot;
uniform float uSat, uZ, uHaze;

void main() {
  vec2 p = cssPos();
  vec3 page = pageAt(p).rgb;
  vec3 alb = pow(page, vec3(2.2));
  float yv = p.y / uRes.y;
  vec3 amb = mix(uAmbTop, uAmbBot, yv * yv);

  vec3 light = vec3(0.0), haze = vec3(0.0);
  float z2 = uZ * uZ;
  for (int i = 0; i < 8; i++) {
    vec4 L = uL[i];
    if (L.z <= 0.0) continue;
    vec2 dv = p - L.xy;
    float r2 = dot(dv, dv);
    float E = uZ * z2 / pow(r2 + z2, 1.5);
    light += uLc[i] * L.z * E;
    haze += uLc[i] * L.z * exp(-sqrt(r2) / (uZ * 0.32));
  }

  float D = 0.0;
  for (int j = 0; j < 14; j++) {
    vec4 S = uS[j];
    if (S.w <= 0.0) continue;
    vec2 q = (p - S.xy) / S.z;
    D += S.w * exp(-dot(q, q));
  }
  if (D > 0.004) D *= 0.35 + 1.1 * fbm(p * 0.007 + vec2(uTime * 0.03, -uTime * 0.012));
  D = clamp(D, 0.0, 0.8);

  vec3 lit = alb * (amb + light);
  float Y = dot(lit, vec3(0.2126, 0.7152, 0.0722));
  float sat = mix(uSat, 1.0, clamp(dot(light, vec3(0.333)) * 2.2, 0.0, 1.0));
  lit = mix(vec3(Y), lit, sat);
  // smoke absorbs the page behind it and scatters burst light toward us
  vec3 smokeCol = amb * 0.3 + light * 0.6 + haze * 0.3;
  lit = lit * (1.0 - D * 0.5) + smokeCol * D * 0.32;
  lit += haze * uHaze;
  gl_FragColor = vec4(pow(max(lit, vec3(0.0)), vec3(1.0 / 2.2)), 1.0);
}
`;

  /* ---- emitters, as linear-ish display colours ------------------------- */
  const PAL = [
    [1.0, 0.16, 0.1],    // 0 red     Sr
    [0.35, 1.0, 0.32],   // 1 green   Ba
    [0.25, 0.46, 1.0],   // 2 blue    Cu
    [1.0, 0.84, 0.25],   // 3 yellow  Na
    [0.74, 0.32, 1.0],   // 4 purple  Sr+Cu
    [1.0, 0.97, 0.92],   // 5 white   Mg/Ti
    [1.0, 0.48, 0.12],   // 6 orange  Ca
    [0.25, 0.95, 0.88],  // 7 aqua    Cu+Ba
    [1.0, 0.62, 0.2],    // 8 gold    charcoal
    [0.86, 0.9, 1.0]     // 9 silver  Al/Ti
  ];
  const NC = PAL.length;
  const GOLD = 8, SILVER = 9, WHITE = 5;
  // restrained: the deep classics most of the time, purple and orange as accents
  const COLOURED = [0, 0, 1, 1, 2, 2, 5, 4, 6];
  const HOT = [1, 0.97, 0.9], EMBER = [0.95, 0.3, 0.06];

  // 3-key smooth interpolation for the dusk and dawn grades
  const sm = (u) => u * u * (3 - 2 * u);
  const mix3 = (a, b, u) => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u];
  const path3 = (k0, k1, k2, u) => (u < 0.5 ? mix3(k0, k1, sm(u * 2)) : mix3(k1, k2, sm(u * 2 - 1)));
  const DAY = [1, 1, 1];
  const SUNSET_T = [0.42, 0.36, 0.5], SUNSET_B = [0.95, 0.55, 0.32];
  const NIGHT_T = [0.034, 0.045, 0.095], NIGHT_B = [0.09, 0.068, 0.1];
  const DAWN_T = [0.35, 0.42, 0.62], DAWN_B = [0.95, 0.62, 0.42];

  /* Burn stages: white-hot ignition -> emitter colour -> cooling ember. */
  const NS = 8;
  const STAGE_MIX = (c, s) => {
    switch (s) {
      case 0: return mix3(c, HOT, 0.8);
      case 1: return mix3(c, HOT, 0.45);
      case 2: return mix3(c, HOT, 0.15);
      case 3: return c;
      case 4: return mix3(c, EMBER, 0.15);
      case 5: return mix3(c, EMBER, 0.42);
      case 6: return mix3(c, EMBER, 0.75);
      default: return EMBER.map((v) => v * 0.7);
    }
  };
  const stageOf = (u) => (u < 0.03 ? 0 : u < 0.08 ? 1 : u < 0.16 ? 2 : u < 0.6 ? 3 : u < 0.72 ? 4 : u < 0.84 ? 5 : u < 0.94 ? 6 : 7);
  const rgbCss = (c) => `rgb(${Math.round(255 * clamp(c[0], 0, 1))},${Math.round(255 * clamp(c[1], 0, 1))},${Math.round(255 * clamp(c[2], 0, 1))})`;
  const CSS = [];
  for (let c = 0; c < NC; c++) for (let s = 0; s < NS; s++) CSS.push(rgbCss(STAGE_MIX(PAL[c], s)));

  const ALPHAS = [0.1, 0.25, 0.45, 0.7, 1];
  const NA = ALPHAS.length;
  const WIDTHS = [0.9, 1.4, 2.1, 3.0];
  const NW = WIDTHS.length;
  const qAlpha = (a) => (a > 0.85 ? 4 : a > 0.57 ? 3 : a > 0.35 ? 2 : a > 0.17 ? 1 : a > 0.04 ? 0 : -1);

  // particle kinds
  const K_STAR = 0, K_COMET = 1, K_SPARK = 2, K_GLIT = 3, K_TAIL = 4;

  const KIND_NAMES = ['peony', 'chrys', 'willow', 'brocade', 'kamuro', 'palm'];
  const KI = {};
  KIND_NAMES.forEach((n, i) => { KI[n] = i; });

  function fireworks(stage, css, ctx) {
    const total = ctx.duration;
    const f = ctx.fit(1400, 1300, 800);
    const OUT_AT = f.intro + f.hold;
    const W = window.innerWidth, H = window.innerHeight;
    const S = Math.min(W, H);
    const red = ctx.reduced;

    let fx = null;
    if (ctx.snapshot) {
      try { fx = gl(stage, FRAG, { snapshot: ctx.snapshot }); } catch (err) { fx = null; }
      if (!fx) stage.textContent = '';
    }

    css(`
${R} .sfx-fw-p{mix-blend-mode:screen;}
${R} .sfx-night{position:absolute;inset:0;
 background:radial-gradient(130% 100% at 50% 110%,rgba(36,20,70,.5),rgba(5,7,22,.74) 70%);
 -webkit-backdrop-filter:brightness(.55) saturate(.6);backdrop-filter:brightness(.55) saturate(.6);}
${R} .sfx-fw-l{mix-blend-mode:screen;}
`);
    let lightLayer = null;
    if (fx) {
      lockScroll();
      fx.set('uZ', S * 0.36);
      fx.set('uHaze', red ? 0.035 : 0.055);
    } else {
      // no snapshot / no WebGL: a dimming veil over the live page, and the
      // bursts (and the smoke they light) as soft additive pools on top
      const night = div('sfx-night');
      breathe(night, total, f.intro * 0.7, f.outro * 0.8);
      stage.appendChild(night);
      lightLayer = canvasLayer(stage, 'sfx-fw-l');
    }
    const P = canvasLayer(stage, 'sfx-fw-p');
    const g = P.g;

    /* ---- glow sprites, one per emitter ------------------------------------ */
    const GLOW = PAL.map((c) => {
      const cv = document.createElement('canvas');
      cv.width = cv.height = 32;
      const x = cv.getContext('2d');
      const gr = x.createRadialGradient(16, 16, 0, 16, 16, 16);
      const k = c.map((v) => Math.round(255 * (v + (1 - v) * 0.2))).join(',');
      gr.addColorStop(0, `rgba(${k},1)`);
      gr.addColorStop(0.22, `rgba(${k},.42)`);
      gr.addColorStop(0.55, `rgba(${k},.1)`);
      gr.addColorStop(1, `rgba(${k},0)`);
      x.fillStyle = gr;
      x.fillRect(0, 0, 32, 32);
      return cv;
    });

    /* ---- world -------------------------------------------------------------- */
    const GR = 0.75 * H;                              // gravity, px/s^2
    const W0 = rand(-1, 1) * 0.022 * W;               // prevailing wind, px/s
    const gustPh = rand(0, 6.28);
    const windAt = (t) => W0 * (1 + 0.35 * Math.sin(t * 0.00045 + gustPh)) + 0.006 * W * Math.sin(t * 0.0011 + gustPh * 2);

    /* ---- particle pool: structure of typed arrays, swap-remove ------------- */
    const CAP = red ? 2400 : 6500;
    const X = new Float32Array(CAP), Y = new Float32Array(CAP), PX = new Float32Array(CAP), PY = new Float32Array(CAP);
    const VX = new Float32Array(CAP), VY = new Float32Array(CAP), AGE = new Float32Array(CAP), LIFE = new Float32Array(CAP);
    const KD = new Float32Array(CAP), EM = new Float32Array(CAP), EL = new Float32Array(CAP);
    const CHG = new Float32Array(CAP), DIM = new Float32Array(CAP);
    const KIND = new Uint8Array(CAP), COL = new Uint8Array(CAP), COL2 = new Uint8Array(CAP), ECOL = new Uint8Array(CAP);
    const EKIND = new Uint8Array(CAP), WC = new Uint8Array(CAP);
    const BS = new Int8Array(CAP);
    const ARR = [X, Y, PX, PY, VX, VY, AGE, LIFE, KD, EM, EL, CHG, DIM, KIND, COL, COL2, ECOL, EKIND, WC, BS];
    let count = 0;

    const spawn = (kind, x, y, vx, vy, life, k, col, wc) => {
      if (count >= CAP) return -1;
      const i = count++;
      X[i] = PX[i] = x; Y[i] = PY[i] = y; VX[i] = vx; VY[i] = vy; AGE[i] = 0; LIFE[i] = life;
      KD[i] = k; EM[i] = 0; EL[i] = 0; CHG[i] = 2; DIM[i] = 1;
      KIND[i] = kind; COL[i] = col; COL2[i] = col; ECOL[i] = GOLD; EKIND[i] = K_SPARK; WC[i] = wc;
      BS[i] = -1;
      return i;
    };
    const kill = (i) => {
      const j = --count;
      if (i !== j) for (let a = 0; a < ARR.length; a++) ARR[a][i] = ARR[a][j];
    };

    /* ---- burst lights (fixed slots) ----------------------------------------- */
    const MAXB = 32;
    const B_ON = new Uint8Array(MAXB), B_X = new Float32Array(MAXB), B_Y = new Float32Array(MAXB);
    const B_AGE = new Float32Array(MAXB), B_FL = new Float32Array(MAXB), B_BASE = new Float32Array(MAXB);
    const B_N0 = new Float32Array(MAXB), B_SUM = new Float32Array(MAXB), B_LX = new Float32Array(MAXB);
    const B_LY = new Float32Array(MAXB), B_ALIVE = new Uint16Array(MAXB);
    const B_COL = [];
    const newSlot = () => {
      for (let i = 0; i < MAXB; i++) if (!B_ON[i]) return i;
      return -1;
    };

    /* ---- smoke ---------------------------------------------------------------- */
    const puffs = [];
    const addPuff = (x, y, r, d) => {
      puffs.push({ x, y, r, d, vx: rand(-4, 6) });
      if (puffs.length > 14) {
        let w = 0;
        for (let i = 1; i < puffs.length; i++) if (puffs[i].d < puffs[w].d) w = i;
        puffs.splice(w, 1);
      }
    };

    /* ---- flash limiter (photosensitivity) ----------------------------------- */
    let flashGroupAt = -1e9;
    const flashGate = (t) => {
      if (red) return 0;
      if (t - flashGroupAt < 60) return 1;           // same group
      if (t - flashGroupAt >= 380) { flashGroupAt = t; return 1; }
      return 0;
    };

    /* ---- stars ---------------------------------------------------------------- */
    let SX = 0, SY = 0;
    const sphere = () => {
      // uniform on a sphere, projected: stars crowd toward the rim like a real shell
      const z = rand(-1, 1), a = rand(0, Math.PI * 2), r = Math.sqrt(1 - z * z);
      SX = r * Math.cos(a); SY = r * Math.sin(a);
    };

    let now = 0;          // simulation clock, ms
    let quality = 1;      // drops when frames run long
    // star lifetimes are trimmed near the end so bursts finish rather than vanish
    const lifeTrim = (maxLife) => clamp((total - 260 - now) / maxLife, 0.3, 1);

    const shells = [];

    /* One break: kind index, position, inherited velocity, size, flags. */
    const burst = (kind, x, y, ivx, ivy, big) => {
      const name = KIND_NAMES[kind];
      const R0 = S * rand(0.17, 0.25) * big;
      let col = COLOURED[(Math.random() * COLOURED.length) | 0];
      let base = 0.5, maxLife = 2000, smoke = 0.22;
      if (name === 'willow' || name === 'brocade' || name === 'kamuro' || name === 'palm') col = GOLD;

      const slot = newSlot();
      const fl = 1.5;
      if (slot >= 0) {
        B_ON[slot] = 1; B_X[slot] = x; B_Y[slot] = y; B_AGE[slot] = 0; B_N0[slot] = 0;
        B_FL[slot] = fl * flashGate(now);
        B_COL[slot] = PAL[col];
      }
      const ls = lifeTrim(name === 'kamuro' ? 4300 : name === 'willow' ? 3800 : 2400);

      const star = (k, vx, vy, life, c, wc) => {
        const i = spawn(K_STAR, x, y, ivx + vx, ivy + vy, life * ls, k, c, wc);
        if (i >= 0 && slot >= 0) { BS[i] = slot; B_N0[slot]++; }
        return i;
      };
      const comet = (k, vx, vy, life, c, wc) => {
        const i = star(k, vx, vy, life, c, wc);
        if (i >= 0) KIND[i] = K_COMET;
        return i;
      };
      const globe = (n, k, v0, spread, life0, life1, c, wc) => {
        const out = [];
        for (let j = 0; j < n; j++) {
          sphere();
          const v = v0 * rand(1 - spread, 1 + spread * 0.4);
          const i = star(k, SX * v, SY * v, rand(life0, life1), c, wc);
          if (i >= 0) out.push(i);
        }
        return out;
      };
      const dens = red ? 0.6 : 1;

      switch (name) {
        case 'peony': {
          const k = 3, v0 = R0 * k;
          const change = Math.random() < 0.3 ? COLOURED[(Math.random() * COLOURED.length) | 0] : -1;
          const ids = globe(Math.round(rint(95, 130) * dens), k, v0, 0.06, 1300, 1900, col, 1);
          if (change >= 0 && change !== col) ids.forEach((i) => { COL2[i] = change; CHG[i] = rand(0.42, 0.52); });
          if (Math.random() < 0.45) {   // pistil: a smaller inner globe of another colour
            let pc = COLOURED[(Math.random() * COLOURED.length) | 0];
            if (pc === col) pc = Math.random() < 0.5 ? WHITE : GOLD;
            globe(Math.round(rint(26, 36) * dens), k, v0 * 0.42, 0.08, 1000, 1400, pc, 1);
          }
          maxLife = 1900; base = 0.55;
          break;
        }
        case 'chrys': {
          const k = 3, v0 = R0 * k;
          const tail = Math.random() < 0.6 ? GOLD : col;
          globe(Math.round(rint(90, 120) * dens), k, v0, 0.06, 1500, 2000, col, 1).forEach((i) => {
            EM[i] = 30; EL[i] = rand(380, 650); ECOL[i] = tail;
          });
          maxLife = 2000; base = 0.55;
          break;
        }
        case 'willow': {
          const k = 3.4, v0 = R0 * 0.9 * k;
          globe(Math.round(rint(60, 80) * dens), k, v0, 0.07, 2800, 3800, GOLD, 1).forEach((i) => {
            EM[i] = 40; EL[i] = rand(1300, 2000); DIM[i] = 0.72;
          });
          maxLife = 3800; base = 0.3; smoke = 0.3;
          break;
        }
        case 'brocade': {
          const k = 3.1, v0 = R0 * k;
          globe(Math.round(rint(60, 80) * dens), k, v0, 0.06, 2000, 2600, GOLD, 1).forEach((i) => {
            EM[i] = 34; EL[i] = rand(650, 1050); EKIND[i] = red ? K_SPARK : K_GLIT;
          });
          maxLife = 2600; base = 0.38; smoke = 0.28;
          break;
        }
        case 'kamuro': {
          const k = 3.8, v0 = R0 * 1.05 * k;
          globe(Math.round(rint(90, 110) * dens), k, v0, 0.05, 3400, 4300, GOLD, 2).forEach((i) => {
            EM[i] = 30; EL[i] = rand(1500, 2300);
            if (!red && Math.random() < 0.35) { EKIND[i] = K_GLIT; ECOL[i] = SILVER; }
          });
          maxLife = 4300; base = 0.42; smoke = 0.34;
          break;
        }
        case 'palm': {
          const k = 1.7, v0 = R0 * 1.25 * k, n = rint(7, 10), a0 = rand(0, 6.28);
          for (let j = 0; j < n; j++) {
            const a = a0 + (j / n) * Math.PI * 2 + rand(-0.15, 0.15), v = v0 * rand(0.9, 1.05);
            const i = comet(k, Math.cos(a) * v, Math.sin(a) * v * 0.9 - v0 * 0.08, rand(1700, 2300), GOLD, 3);
            if (i >= 0) { EM[i] = 75; EL[i] = rand(500, 900); }
          }
          maxLife = 2300; base = 0.45;
          break;
        }
        default: break;
      }
      if (slot >= 0) B_BASE[slot] = base;
      addPuff(x, y, R0 * 0.55, smoke);
      // the instant of the break: a hot core drawn straight into the trails
      if (!red) {
        const r = R0 * 0.32;
        const gr = g.createRadialGradient(x, y, 0, x, y, r);
        gr.addColorStop(0, 'rgba(255,248,230,.5)');
        gr.addColorStop(0.3, 'rgba(255,236,200,.14)');
        gr.addColorStop(1, 'rgba(255,236,200,0)');
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = 1;
        g.fillStyle = gr;
        g.fillRect(x - r, y - r, r * 2, r * 2);
      }
      return maxLife;
    };

    /* ---- show plan: break times, then launch = break - fuse --------------- */
    const STEADY = ['peony', 'peony', 'peony', 'chrys', 'chrys', 'chrys', 'willow', 'willow', 'palm', 'brocade', 'kamuro'];
    const FINALE = ['peony', 'peony', 'chrys', 'chrys', 'palm', 'brocade'];
    const CROWN = ['kamuro', 'kamuro', 'willow', 'brocade'];

    const breaks = [];
    const first = Math.max(red ? 1100 : 950, f.intro * 0.8);
    const lastBreak = OUT_AT + Math.min(250, f.outro * 0.2);
    const finaleLen = clamp(f.hold * 0.26, 900, 6500);
    const finaleAt = Math.max(first + 300, lastBreak - finaleLen);
    const span = Math.max(1, finaleAt - first);
    let tb = first;
    while (tb < finaleAt - 350) {
      const prog = (tb - first) / span;            // the show builds as it goes
      const n = red ? 1 : Math.random() < 0.14 + 0.22 * prog ? 2 : 1;
      breaks.push({ t: tb, n, phase: 0 });
      tb += rand(red ? 1300 : 750, red ? 2200 : 1600) * (1 - 0.3 * prog);
    }
    if (f.hold > 6000) tb += 500;                  // a breath before the finale
    tb = Math.max(tb, finaleAt);
    let fk = 0;
    while (tb <= lastBreak) {
      // salvos at least 400ms apart, so flashes stay <= 3/s
      breaks.push({ t: tb, n: red ? 1 : rint(2, fk > 3 ? 4 : 3), phase: 1 });
      tb += red ? 900 : rand(400, 520);
      fk++;
    }
    if (breaks.length) {
      const fin = breaks[breaks.length - 1];
      if (fin.phase === 1 || breaks.length > 2) { fin.phase = 2; fin.n = red ? 2 : rint(4, 5); }
    }

    const launches = [];
    breaks.forEach((b) => {
      const pool = b.phase === 2 ? CROWN : b.phase === 1 ? FINALE : STEADY;
      const same = b.n > 1 && Math.random() < 0.7 ? pick(pool) : null;   // matched salvos read as designed
      for (let j = 0; j < b.n; j++) {
        const kind = b.phase === 2 ? 'kamuro' : same || pick(pool);
        const high = kind === 'willow' || kind === 'kamuro' || kind === 'palm' || kind === 'brocade';
        const yb = H * (high ? rand(0.1, 0.3) : rand(0.14, 0.46));
        let T = Math.sqrt(2 * (H + 6 - yb) / GR);   // fuse = time to apex
        T = Math.min(T, Math.max(0.6, (b.t - 30) / 1000));
        const x = b.n > 1 ? W * (0.12 + 0.76 * (j + rand(0.2, 0.8)) / b.n) : W * rand(0.12, 0.88);
        const big = b.phase === 2 ? rand(1.0, 1.2) : b.phase === 1 ? rand(0.8, 1.05) : rand(0.75, 1.15);
        launches.push({ at: b.t + rand(-25, 25) - T * 1000, T, x, kind: KI[kind], big });
      }
    });
    launches.sort((a, b) => a.at - b.at);
    let li = 0;

    const panAt = (x) => clamp((x / W) * 2 - 1, -1, 1) * 0.75;
    const CRACKLY = { kamuro: 1, brocade: 0.8, willow: 0.5, chrys: 0.2 };
    const launch = (L) => {
      // sound: the mortar and the climb, timed to end on the break
      ctx.sound('firework-launch', { duration: L.T * 1000, pan: panAt(L.x), volume: rand(0.7, 1) });
      const vx = rand(-0.03, 0.03) * W;
      shells.push({ x: L.x - vx * L.T, y: H + 6, vx, vy: -GR * L.T, age: 0, T: L.T * 1000, kind: L.kind, big: L.big,
        trunk: KIND_NAMES[L.kind] === 'palm' });
      addPuff(L.x + rand(-10, 10), H - 8, S * 0.06, 0.1);   // mortar smoke at the rack
    };

    /* ---- grade over time -------------------------------------------------- */
    const grade = (t) => {
      if (t < f.intro) {
        const u = t / f.intro;
        return { top: path3(DAY, SUNSET_T, NIGHT_T, u), bot: path3(DAY, SUNSET_B, NIGHT_B, u), sat: 1 - 0.68 * sm(u), night: sm(u) };
      }
      if (t < OUT_AT) return { top: NIGHT_T, bot: NIGHT_B, sat: 0.32, night: 1 };
      const u = clamp((t - OUT_AT) / f.outro, 0, 1);
      return { top: path3(NIGHT_T, DAWN_T, DAY, u), bot: path3(NIGHT_B, DAWN_B, DAY, u), sat: 0.32 + 0.68 * sm(u), night: 1 - sm(u) };
    };

    /* ---- stroke batches: colour x stage x alpha x width ------------------- */
    const NB = NC * NS * NA * NW;
    const BATCH = new Array(NB);
    for (let i = 0; i < NB; i++) BATCH[i] = [];
    const used = [];
    const seg = (cs, a, wc, x0, y0, x1, y1) => {
      const q = qAlpha(a);
      if (q < 0) return;
      const key = (cs * NA + q) * NW + wc;
      const b = BATCH[key];
      if (!b.length) used.push(key);
      if (Math.abs(x1 - x0) + Math.abs(y1 - y0) < 0.3) x1 = x0 + 0.3;   // a dot, not nothing
      b.push(x0, y0, x1, y1);
    };
    const flush = () => {
      for (let u = 0; u < used.length; u++) {
        const key = used[u], b = BATCH[key];
        const wc = key % NW, q = ((key / NW) | 0) % NA, cs = (key / (NW * NA)) | 0;
        g.globalAlpha = ALPHAS[q];
        g.strokeStyle = CSS[cs];
        g.lineWidth = WIDTHS[wc];
        g.beginPath();
        for (let i = 0; i < b.length; i += 4) { g.moveTo(b[i], b[i + 1]); g.lineTo(b[i + 2], b[i + 3]); }
        g.stroke();
        b.length = 0;
      }
      used.length = 0;
      g.globalAlpha = 1;
    };
    const GMAX = 1100;
    const GX = new Float32Array(GMAX), GY = new Float32Array(GMAX), GA = new Float32Array(GMAX), GRR = new Float32Array(GMAX);
    const GC = new Uint8Array(GMAX);
    let gn = 0;

    const Lb = new Float32Array(32), Lc = new Float32Array(24), Sb = new Float32Array(56);
    let fading = false;
    let lastT = 0, ema = 16.7;

    loop((dt0, t, raw) => {
      if (t >= total) return false;
      // Simulate on the wall clock, not the clamped frame step: if frames
      // drop, the show must still break on schedule rather than slow down.
      const dt = clamp(t - lastT, 0, 100);
      lastT = t;
      now = t;
      const s = dt / 1000;
      if (s <= 0) return;
      ema += ((raw || dt) - ema) * 0.08;
      quality = ema > 22 ? Math.max(0.35, quality - 0.02) : ema < 18 ? Math.min(1, quality + 0.005) : quality;
      const fill = count / CAP;
      const es = quality * (fill < 0.6 ? 1 : Math.max(0, (1 - fill) / 0.4));
      const wind = windAt(t);
      const lifeCap = Math.max(80, total - 150 - t);

      if (!fading && t >= total - 450) {
        fading = true;
        P.cv.style.transition = 'opacity 420ms cubic-bezier(0.22,1,0.36,1)';
        P.cv.style.opacity = '0';
      }

      while (li < launches.length && launches[li].at <= t) launch(launches[li++]);

      // trails: fade what is already there (destination-out keeps it transparent)
      g.globalCompositeOperation = 'destination-out';
      g.globalAlpha = 1;
      g.fillStyle = `rgba(0,0,0,${(1 - Math.pow(0.78, dt / 16.67)).toFixed(3)})`;
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'lighter';
      g.lineCap = 'round';

      // shells climbing: ballistic to the apex, with a faint spitting tail
      for (let i = shells.length - 1; i >= 0; i--) {
        const sh = shells[i];
        sh.age += dt;
        const ox = sh.x, oy = sh.y;
        sh.x += sh.vx * s; sh.y += sh.vy * s + 0.5 * GR * s * s;
        sh.vy += GR * s;
        const sp = Math.min(1, Math.abs(sh.vy) / (GR * 0.6));   // tail fades as it slows
        seg(GOLD * NS + 1, (sh.trunk ? 0.9 : 0.55) * (0.5 + 0.5 * sp), sh.trunk ? 2 : 1, ox, oy, sh.x, sh.y);
        seg(GOLD * NS + 0, 0.7, 0, ox, oy, sh.x, sh.y);
        const rate = (sh.trunk ? 140 : 45) * es;
        let m = rate * s;
        m = (m | 0) + (Math.random() < m - (m | 0) ? 1 : 0);
        for (let j = 0; j < m; j++) {
          const r = Math.random();
          const k = spawn(K_TAIL, ox + (sh.x - ox) * r, oy + (sh.y - oy) * r, sh.vx * 0.1 + rand(-22, 22), sh.vy * 0.08 + rand(15, 60),
            Math.min(lifeCap, sh.trunk ? rand(450, 800) : rand(220, 450)), 4, GOLD, sh.trunk ? 1 : 0);
          if (k < 0) break;
        }
        if (sh.age >= sh.T) {
          burst(sh.kind, sh.x, sh.y, sh.vx * 0.5, sh.vy * 0.5, sh.big);
          const name = KIND_NAMES[sh.kind];
          ctx.sound('firework-boom', { pan: panAt(sh.x), size: sh.big,
            crackle: Math.random() < (CRACKLY[name] || 0.1), distance: rand(0.1, 0.6) });
          shells.splice(i, 1);
        }
      }

      for (let b = 0; b < MAXB; b++) { B_SUM[b] = 0; B_LX[b] = 0; B_LY[b] = 0; B_ALIVE[b] = 0; }
      gn = 0;

      // every particle: exact linear drag against the moving air, plus gravity
      const n0 = count;
      for (let i = n0 - 1; i >= 0; i--) {
        const age = (AGE[i] += dt);
        const kind = KIND[i];
        const life = LIFE[i];
        if (age >= life) { kill(i); continue; }

        const k = KD[i], e = Math.exp(-k * s);
        const tvx = wind, tvy = GR / k;
        const ex = (1 - e) / k;
        const ox = X[i], oy = Y[i];
        X[i] = ox + tvx * s + (VX[i] - tvx) * ex;
        Y[i] = oy + tvy * s + (VY[i] - tvy) * ex;
        VX[i] = tvx + (VX[i] - tvx) * e;
        VY[i] = tvy + (VY[i] - tvy) * e;
        PX[i] = ox; PY[i] = oy;
        const x = X[i], y = Y[i];
        const u = age / life;

        let a, st, c = COL[i];
        if (kind === K_STAR || kind === K_COMET) {
          a = Math.min(1, age / 40) * (u < 0.7 ? 1 : Math.pow((1 - u) / 0.3, 1.3)) * DIM[i];
          if (!red) {
            a *= 0.88 + 0.12 * Math.random();                    // twinkle
            if (u > 0.75) a *= 0.55 + 0.45 * Math.random();       // sputtering out
          }
          if (u > CHG[i]) {
            // colour-change star: the second composition takes over
            c = COL2[i];
            const u2 = (u - CHG[i]) / (1 - CHG[i]);
            st = u2 < 0.05 ? 2 : stageOf(Math.max(0.16, u));
          } else st = stageOf(u);
          const lum = a;
          const b = BS[i];
          if (b >= 0) { B_SUM[b] += lum; B_LX[b] += x * lum; B_LY[b] += y * lum; B_ALIVE[b]++; }
          const wc = WC[i];
          seg(c * NS + st, a, wc, ox, oy, x, y);
          if (u < 0.65 && DIM[i] > 0.5) seg(c * NS, a, 0, ox, oy, x, y);   // white-hot core
          if (a > 0.2 && gn < GMAX && quality > 0.5) {
            GX[gn] = x; GY[gn] = y; GA[gn] = a * (st > 4 ? 0.14 : 0.24); GC[gn] = st > 5 ? GOLD : c; GRR[gn] = 5 + wc * 2.5; gn++;
          }
        } else if (kind === K_GLIT) {
          // glitter: a dark delay, then a sharp flash as the pellet reacts
          a = u < 0.35 ? 0.12 : u < 0.5 ? 1 : 0.5 * (1 - u) / 0.5;
          if (!red && Math.random() < 0.25) a *= 0.2;
          st = u < 0.5 ? 1 : stageOf(u);
          seg(c * NS + st, a, u < 0.5 && u >= 0.35 ? 1 : 0, ox, oy, x, y);
        } else {
          // charcoal spark / rising tail: cools through gold to ember
          a = Math.pow(1 - u, 1.2) * (kind === K_TAIL ? 0.75 : 0.85);
          st = stageOf(0.1 + u * 0.9);
          seg(c * NS + st, a, WC[i], ox, oy, x, y);
        }

        // shed sparks along the path travelled this frame
        if (EM[i] > 0 && u < 0.92) {
          let m = EM[i] * s * es;
          m = (m | 0) + (Math.random() < m - (m | 0) ? 1 : 0);
          const ek = EKIND[i], ec = ECOL[i], el = EL[i];
          const sk = ek === K_GLIT ? 4.5 : el > 1000 ? 5.5 : 4;
          for (let j = 0; j < m; j++) {
            const r = Math.random();
            const sp = spawn(ek, ox + (x - ox) * r, oy + (y - oy) * r, VX[i] * 0.18 + rand(-10, 10), VY[i] * 0.18 + rand(-6, 10),
              Math.min(lifeCap, el * rand(0.7, 1.2)), sk, ec, kind === K_COMET && WC[i] > 2 ? 1 : 0);
            if (sp < 0) break;
          }
        }
      }
      flush();

      // glow around every bright star
      for (let j = 0; j < gn; j++) {
        const r = GRR[j];
        g.globalAlpha = GA[j];
        g.drawImage(GLOW[GC[j]], GX[j] - r, GY[j] - r, r * 2, r * 2);
      }
      g.globalAlpha = 1;

      /* ---- lights: break flash + burning stars, at the star centroid ------ */
      const lights = [];
      for (let b = 0; b < MAXB; b++) {
        if (!B_ON[b]) continue;
        B_AGE[b] += dt;
        const flash = B_FL[b] * Math.exp(-B_AGE[b] / 75);
        const n = B_N0[b];
        const starL = n > 0 ? B_BASE[b] * Math.min(1, B_SUM[b] / (n * 0.85)) : 0;
        const I = flash + starL;
        if (B_ALIVE[b] === 0 && flash < 0.01 && B_AGE[b] > 200) { B_ON[b] = 0; continue; }
        const sum = B_SUM[b];
        const cx = sum > 0.01 ? B_LX[b] / sum : B_X[b], cy = sum > 0.01 ? B_LY[b] / sum : B_Y[b];
        const fw = flash / Math.max(I, 1e-4);
        lights.push({ x: cx, y: cy, I, c: mix3(B_COL[b], [1, 0.93, 0.8], fw) });
      }
      lights.sort((p, q) => q.I - p.I);

      // smoke: rises a little, spreads, drifts downwind, thins over ~9s
      for (let i = puffs.length - 1; i >= 0; i--) {
        const p = puffs[i];
        p.x += (p.vx + wind * 0.8) * s; p.y -= 4 * s;
        p.r += 9 * s;
        p.d *= Math.exp(-s / 9);
        if (p.d < 0.01) puffs.splice(i, 1);
      }

      const gd = grade(t);
      if (fx) {
        Lb.fill(0); Lc.fill(0); Sb.fill(0);
        for (let i = 0; i < Math.min(8, lights.length); i++) {
          const L = lights[i];
          // daylight swamps them: a burst only visibly lights the page at night
          Lb[i * 4] = L.x; Lb[i * 4 + 1] = L.y; Lb[i * 4 + 2] = L.I * gd.night;
          Lc[i * 3] = L.c[0]; Lc[i * 3 + 1] = L.c[1]; Lc[i * 3 + 2] = L.c[2];
        }
        for (let i = 0; i < puffs.length; i++) {
          Sb[i * 4] = puffs[i].x; Sb[i * 4 + 1] = puffs[i].y; Sb[i * 4 + 2] = puffs[i].r; Sb[i * 4 + 3] = puffs[i].d * gd.night;
        }
        fx.set('uL', Lb, '4fv');
        fx.set('uLc', Lc, '3fv');
        fx.set('uS', Sb, '4fv');
        fx.set('uAmbTop', gd.top);
        fx.set('uAmbBot', gd.bot);
        fx.set('uSat', gd.sat);
        fx.draw(t / 1000);
      } else {
        const lg = lightLayer.g;
        lg.clearRect(0, 0, W, H);
        lg.globalCompositeOperation = 'lighter';
        const nl = Math.min(6, lights.length);
        for (let i = 0; i < nl; i++) {
          const L = lights[i];
          const r = S * 0.7;
          const c = L.c.map((v) => Math.round(v * 255)).join(',');
          const gr = lg.createRadialGradient(L.x, L.y, 0, L.x, L.y, r);
          gr.addColorStop(0, `rgba(${c},${(0.32 * Math.min(1.2, L.I) * gd.night).toFixed(3)})`);
          gr.addColorStop(0.35, `rgba(${c},${(0.12 * Math.min(1.2, L.I) * gd.night).toFixed(3)})`);
          gr.addColorStop(1, `rgba(${c},0)`);
          lg.fillStyle = gr;
          lg.fillRect(L.x - r, L.y - r, r * 2, r * 2);
        }
        // smoke, faintly lit by whatever is burning near it
        for (let i = 0; i < puffs.length; i++) {
          const p = puffs[i];
          let lr = 0.05, lgc = 0.05, lb = 0.07;
          for (let j = 0; j < nl; j++) {
            const L = lights[j];
            const w = L.I * Math.exp(-Math.hypot(L.x - p.x, L.y - p.y) / (S * 0.35));
            lr += L.c[0] * w; lgc += L.c[1] * w; lb += L.c[2] * w;
          }
          const al = clamp(p.d * 0.9 * gd.night, 0, 0.35);
          if (al < 0.01) continue;
          const cc = `${Math.round(255 * Math.min(1, lr))},${Math.round(255 * Math.min(1, lgc))},${Math.round(255 * Math.min(1, lb))}`;
          const gr = lg.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r * 1.6);
          gr.addColorStop(0, `rgba(${cc},${al.toFixed(3)})`);
          gr.addColorStop(1, `rgba(${cc},0)`);
          lg.fillStyle = gr;
          lg.fillRect(p.x - p.r * 1.6, p.y - p.r * 1.6, p.r * 3.2, p.r * 3.2);
        }
      }
    });

    return total;
  }

  sfx.register('fireworks', fireworks);
})();
