/* Screenick effect module — registers into the runtime in content.js. */
(() => {
  const sfx = window.__screenick;
  if (!sfx || !sfx.kit) return;
  const { R, rand, clamp, el, div, loop, cleanup, gl } = sfx.kit;

  /* ========================================================================
   * GHOST: a jumpscare, played straight and SUDDEN. Nothing warns.
   *
   *    1. NOTHING. The page stays exactly as it is: no dimming, no
   *       vignette, no flicker, no sound. A short random wait (0.6-2 s at
   *       the 6 s setting, longer at longer settings) so it can't be timed.
   *       Every image is fetched, decoded and uploaded to the GPU in this
   *       wait, while invisible, so the cut is instant.
   *    2. THE SCARE, one of two (rush ~60%):
   *       RUSH: a hard cut to a dark corridor with her far down it,
   *         running at the camera. She closes in 3-5 stutter-steps like a
   *         stop-motion horror shot: each step a held frame (90-160 ms, the
   *         first a little longer) with a footfall jolt and a camera shake
   *         that grows as she gets closer, the steps joined by a two-frame
   *         zoom smear or a dropped dark frame. Then she lunges into the
   *         lens (a fast smeared zoom) and it cuts to the face.
   *       FACE: a hard cut straight to the face.
   *       The face then lunges (0.85 -> 1.2 in ~260 ms, into the face
   *       itself, then a slow creep), the camera shakes and settles, the
   *       channels split, film grain, a few single dropped frames go dark or
   *       tear. Held 1.2-1.8 s. Some runs end on a second beat: hands and
   *       faces slamming against frosted glass, for half a second.
   *    3. A cut to black, then the page fades back, untouched.
   *
   *    ASSETS live in fx/ghost/ (built by tools/make-ghost-assets.py). They
   *    are fetched through chrome.runtime.getURL as blobs and decoded with
   *    createImageBitmap into canvases: CORS-clean for WebGL and outside
   *    the host page's img-src CSP. Whatever has not arrived by the time it
   *    is needed falls back (rush frames -> the distant figure scaled up ->
   *    a procedural silhouette; face -> a procedural face), so the timing
   *    never moves and the sound, scheduled up front, always lands on the
   *    frame.
   *
   *    RENDERING. One WebGL pass: the image placed by an anchor point and a
   *    scale (rush) or cover-fitted around the face's focus (face), zoom
   *    about that point, shake, radial zoom-smear, chromatic split,
   *    tearing, a cold grade, vignette and grain. Without WebGL the rush is
   *    skipped and the face is a CSS-transformed canvas.
   *
   *    PHOTOSENSITIVITY. Every frame is dark; nothing flashes bright. The
   *    rush's dropped frames and the scare's go darker, never brighter. The
   *    only large luminance steps are the cut to dark and the 260 ms fade
   *    back from black. ctx.reduced: no rush, no shake, zoom, tearing or
   *    dropped frames; it cuts straight to the face (the cut is the effect).
   *
   *    SOUND. ctx.sound(name, opts) if the runtime has it, all scheduled at
   *    the start with `delay` so it lands on the frame: 'ghost-rush' (a
   *    rising whoosh and a footfall on every step) from the rush's first
   *    frame, 'ghost-scare' exactly on the face. Silence before.
   * ====================================================================== */

  /* The art. `focus` is the point the zoom anchors on, as a fraction of the
     image (x, y from top-left): the face for faces, her head for the rush. */
  const ASSETS = {
    dir: 'fx/ghost/',
    faces: [
      { file: 'face-1.webp', focus: [0.51, 0.36] },
      { file: 'face-2.webp', focus: [0.57, 0.44] }
    ],
    // one dark corridor, 3:2: far down it / halfway, arms out / at the lens
    rush: [
      { file: 'rush-1.webp', focus: [0.51, 0.52] },
      { file: 'rush-2.webp', focus: [0.51, 0.31] },
      { file: 'rush-3.webp', focus: [0.48, 0.32] }
    ],
    figure: 'figure.webp',     // distant full figure on black, 2:3: rush fallback
    hands: 'hands.webp'        // hands and faces on frosted glass, opaque 3:2
  };
  // where her head is in figure.webp, and her height as a fraction of it
  const FIG_HEAD = [0.5, 0.3], FIG_TALL = 0.4;
  const MAX_PX = 2048;         // longest side kept after decode (texture budget)

  /* One decode per file per page: a second play reuses the canvas. */
  const cache = new Map();
  const assetUrl = (file) => {
    try { return chrome.runtime.getURL(ASSETS.dir + file); } catch (err) { return null; }
  };
  const decode = async (blob) => {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, MAX_PX / Math.max(bmp.width, bmp.height));
    const c = el('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    if (bmp.close) bmp.close();
    return c;
  };
  const load = (file) => {
    if (!cache.has(file)) {
      const u = assetUrl(file);
      cache.set(file, !u ? Promise.resolve(null) : fetch(u)
        .then((r) => (r.ok ? r.blob() : null))
        .then((b) => (b ? decode(b) : null))
        .catch(() => null)
        .then((c) => { if (!c) cache.delete(file); return c; }));   // retry next run
    }
    return cache.get(file);
  };

  const FRAG = `
uniform sampler2D uFace, uAlt, uR0, uR1, uR2, uFig;
uniform vec2 uFaceSize, uAltSize, uFaceOff, uPivot, uShift, uRSize, uRFocus, uRCtr;
uniform float uHasFace, uWhich, uZoom, uRot, uChroma, uBright, uBlack, uTear, uSeed, uGrain;
uniform float uRScale, uRushIdx, uSmear;

/* Stand-in when the art never arrived: a pale oval, hollow sockets,
   white eyes, an open mouth, hair hanging either side. */
vec3 procFace(vec2 p) {
  vec2 q = (p - uRes * 0.5) / uRes.y;
  float head = smoothstep(0.40, 0.30, length(q * vec2(1.3, 0.92)));
  vec2 e = vec2(abs(q.x) - 0.1, q.y + 0.07);
  float sock = smoothstep(0.11, 0.03, length(e * vec2(1.0, 1.5)));
  float eye = smoothstep(0.034, 0.022, length(e * vec2(1.0, 1.9)));
  float mouth = smoothstep(0.075, 0.045, length((q - vec2(0.0, 0.17)) * vec2(1.25, 0.85)));
  float hair = smoothstep(0.09, 0.2, abs(q.x)) * step(0.45, vnoise(vec2(q.x * 120.0, q.y * 1.5)));
  float v = head * (0.62 - 0.55 * sock) * (1.0 - mouth);
  v = mix(v, 0.88, eye);
  v *= 1.0 - 0.85 * hair;
  v *= 1.0 - 0.6 * smoothstep(-0.05, -0.35, q.y);
  return vec3(v);
}

/* Stand-in for figure.webp, in its own uv: a pale head and a long dress. */
float procFig(vec2 uv) {
  float head = smoothstep(0.035, 0.02, length((uv - vec2(0.5, 0.30)) * vec2(1.0, 0.7)));
  float y = (uv.y - 0.33) / 0.34;
  float hw = mix(0.045, 0.1, clamp(y, 0.0, 1.0));
  float body = step(0.0, y) * step(y, 1.0) * smoothstep(hw, hw * 0.6, abs(uv.x - 0.5));
  return 0.4 * max(head * 0.8, body * (1.0 - 0.6 * y));
}

/* Cover-fit on black: scaled to fill, its centre moved by off (CSS px). */
vec3 cover(sampler2D tex, vec2 size, vec2 off, vec2 p) {
  float s = max(uRes.x / size.x, uRes.y / size.y);
  vec2 uv = (p - uRes * 0.5 - off) / (size * s) + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.0);
  return texture2D(tex, vec2(uv.x, 1.0 - uv.y)).rgb;
}

/* A rush frame: image point uRFocus drawn at uRCtr, uRScale CSS px per px. */
vec3 rush(vec2 p) {
  vec2 uv = (p - uRCtr) / (uRSize * uRScale) + uRFocus;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.0);
  vec2 st = vec2(uv.x, 1.0 - uv.y);
  if (uRushIdx < 0.5) return texture2D(uR0, st).rgb;
  if (uRushIdx < 1.5) return texture2D(uR1, st).rgb;
  if (uRushIdx < 2.5) return texture2D(uR2, st).rgb;
  if (uRushIdx < 3.5) return texture2D(uFig, st).rgb * 1.5;
  return vec3(procFig(uv));
}

vec3 img(vec2 p) {
  if (uWhich > 1.5) return rush(p);
  if (uWhich > 0.5) return cover(uAlt, uAltSize, vec2(0.0), p);
  if (uHasFace < 0.5) return procFace(p);
  return cover(uFace, uFaceSize, uFaceOff, p);
}

void main() {
  vec2 px = cssPos();
  vec2 c = uRes * 0.5;
  vec2 p = px;
  // a dropped/corrupted frame: horizontal bands slip sideways
  if (uTear > 0.0) {
    float band = floor(p.y / (10.0 + 30.0 * hash12(vec2(uSeed, 2.0))));
    float hit = step(1.0 - 0.55 * uTear, hash12(vec2(band, uSeed)));
    p.x += hit * (hash12(vec2(band, uSeed + 3.1)) - 0.5) * 160.0;
  }
  // camera: zoom and roll about the pivot (the face), plus shake
  vec2 d = p - uPivot - uShift;
  float cs = cos(uRot), sn = sin(uRot);
  d = vec2(cs * d.x + sn * d.y, -sn * d.x + cs * d.y) / uZoom;
  vec2 q = uPivot + d;
  // lens-like chromatic split, growing toward the edges
  vec2 r = q - c;
  vec2 dir = (r / max(length(r), 1.0)) * uChroma * (0.35 + length(r) / uRes.y);
  vec3 col;
  if (uSmear > 0.001) {
    // zoom smear: the frame streaks outward from the pivot, as if the
    // camera (or she) moved during the exposure
    col = vec3(0.0);
    for (int i = 0; i < 10; i++) {
      vec2 s = uPivot + (q - uPivot) / (1.0 + uSmear * float(i) / 9.0);
      col += vec3(img(s + dir).r, img(s).g, img(s - dir).b);
    }
    col *= 0.1;
  } else {
    col = vec3(img(q + dir).r, img(q).g, img(q - dir).b);
  }
  // cold, half drained of colour, crushed blacks
  float l = dot(col, vec3(0.299, 0.587, 0.114));
  col = mix(vec3(l), col, 0.5) * vec3(0.92, 1.0, 1.05);
  // lift the face out of the dark: brighter mids and highlights, blacks stay black
  col = pow(max(col, 0.0), vec3(0.85)) * 1.3;
  // lens vignette, fixed to the screen
  col *= 1.0 - 0.65 * smoothstep(0.36, 1.0, length((px - c) / uRes.y));
  col *= uBright;
  // grain, a new pattern every frame
  col += (hash12(floor(px * uDpr) + fract(uTime * 7.31) * 517.0) - 0.5) * uGrain;
  col *= 1.0 - uBlack;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

  function ghost(stage, css, ctx) {
    const reduced = !!ctx.reduced;
    const W = window.innerWidth, H = window.innerHeight;

    /* ---- sound (the runtime may not have it yet) ---------------------- */
    const snd = (n, o) => {
      try { return typeof ctx.sound === 'function' ? ctx.sound(n, o) : null; } catch (err) { return null; }
    };
    const halt = (h) => {
      if (!h) return;
      if (typeof h.then === 'function') { h.then(halt, () => {}); return; }
      try { if (typeof h.stop === 'function') h.stop(); } catch (err) { /* already ended */ }
    };
    const handles = [];
    cleanup(() => handles.forEach(halt));

    /* ---- layers (all invisible until the cut) --------------------------- */
    css(`
${R} .gh-scare{position:absolute;inset:0;background:#000;opacity:0;overflow:hidden;}
${R} .gh-css{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:grayscale(.5) contrast(1.1) brightness(.92);}
${R} .gh-css-vig{position:absolute;inset:0;background:radial-gradient(ellipse 70% 70% at 50% 50%,rgba(0,0,0,0) 40%,rgba(0,0,0,.9) 100%);}
${R} .gh-black{position:absolute;inset:0;background:#000;opacity:0;}
`);
    const scare = div('gh-scare');
    const black = div('gh-black');
    stage.append(scare, black);

    let fx = null;
    try { fx = gl(scare, FRAG, { cls: 'gh-gl', scale: 0.85 }); } catch (err) { fx = null; }
    let cssFace = null, cssHands = null;   // fallback renderer's elements

    /* ---- timing ------------------------------------------------------- */
    // The rush needs WebGL and motion; otherwise straight to the face.
    const rushOn = !!fx && !reduced && Math.random() < 0.6;
    let faceMs = rand(1250, 1750);
    let blackMs = rand(220, 360);
    let ret = 260;                                   // fade from black back to the page
    const J = rushOn ? 3 + Math.floor(Math.random() * 3) : 0;   // 3-5 steps
    // the first frame holds a little longer, so the eye finds her
    let holds = Array.from({ length: J }, (_, j) => (j ? rand(90, 160) : rand(150, 220)));
    let gaps = Array.from({ length: Math.max(0, J - 1) }, () => rand(30, 45));
    let lungeMs = J ? rand(70, 100) : 0;
    const drops = gaps.map(() => Math.random() < 0.3);   // gap shown as a dark dropped frame
    const sum = (a) => a.reduce((s, v) => s + v, 0);
    let rushMs = sum(holds) + sum(gaps) + lungeMs;
    // Natural lengths; a longer setting only stretches the quiet wait (with
    // a random share of it, capped), a short one compresses everything.
    const MIN_WAIT = 600;
    const f = ctx.fit(MIN_WAIT, rushMs + faceMs + blackMs + ret, 0);
    let wait;
    if (f.k < 1) {
      const k = f.k;
      holds = holds.map((v) => v * k); gaps = gaps.map((v) => v * k);
      lungeMs *= k; faceMs *= k; blackMs *= k; ret *= k;
      rushMs = sum(holds) + sum(gaps) + lungeMs;
      wait = f.intro;
    } else {
      wait = MIN_WAIT + Math.random() * Math.min(f.hold, 1400 * Math.max(1, ctx.duration / 6000));
    }
    const tCut = Math.round(wait);                   // the scare starts here, no warning
    const tFace = tCut + rushMs;                     // the face hits here
    const tBlack = tFace + faceMs;                   // the scare ends here, always
    const total = Math.round(tBlack + blackMs + ret);
    // second beat: the last ~half second of the face cuts to hands on glass
    const handsMs = faceMs >= 1300 && Math.random() < (rushOn ? 0.3 : 0.45) ? rand(420, 560) : 0;

    // the rush as segments, times from tCut
    const segs = [];
    {
      let at = 0;
      for (let j = 0; j < J; j++) {
        segs.push({ kind: 'hold', j, t: at, d: holds[j] }); at += holds[j];
        if (j < J - 1) { segs.push({ kind: 'gap', j, t: at, d: gaps[j], drop: drops[j] }); at += gaps[j]; }
      }
      if (J) segs.push({ kind: 'lunge', j: J - 1, t: at, d: lungeMs });
    }

    /* Sound, all scheduled now: it lands closer to the frame than a call
       from the loop, and the offscreen player has the quiet wait to wake. */
    if (rushOn) {
      handles.push(snd('ghost-rush', {
        delay: tCut, hit: Math.round(rushMs),
        steps: segs.filter((s) => s.kind === 'hold').map((s) => Math.round(s.t)).join(',')
      }));
    }
    handles.push(snd('ghost-scare', { delay: Math.round(tFace) }));

    /* ---- assets: everything this run can show, fetched now --------------- */
    // the rush is the white-eyed woman, so it lands on her own face (face-1)
    const faceOrder = rushOn ? ASSETS.faces.slice() : ASSETS.faces.slice().sort(() => Math.random() - 0.5);
    let face = null, faceInfo = null;
    (async () => {                       // first face that loads, in random order
      for (const info of faceOrder) {
        const c = await load(info.file);
        if (c) { face = c; faceInfo = info; return; }
      }
    })();
    const rushArt = ASSETS.rush.map(() => null);
    let figure = null, hands = null;
    if (rushOn) {
      ASSETS.rush.forEach((a, i) => load(a.file).then((c) => { rushArt[i] = c; }));
      load(ASSETS.figure).then((c) => { figure = c; });
    }
    if (handsMs) load(ASSETS.hands).then((c) => { hands = c; });

    /* Where the cover-fitted image sits so its focus is as central as the
       crop allows, and where that focus lands on screen (the zoom pivot). */
    const framing = (w, h, focus) => {
      const s = Math.max(W / w, H / h);
      const sx = Math.max(0, (w * s - W) / 2), sy = Math.max(0, (h * s - H) / 2);
      const off = [clamp(-(focus[0] - 0.5) * w * s, -sx, sx), clamp(-(focus[1] - 0.5) * h * s, -sy, sy)];
      return { off, pivot: [W / 2 + off[0] + (focus[0] - 0.5) * w * s, H / 2 + off[1] + (focus[1] - 0.5) * h * s] };
    };
    let pivot = [W / 2, H / 2];

    /* GPU uploads, one per frame during the wait (each costs a few ms). */
    let faceBound = false, handsBound = false, figBound = false;
    const rushBound = ASSETS.rush.map(() => false);
    const bindFace = () => {
      if (faceBound || !face) return false;
      faceBound = true;
      const fr = framing(face.width, face.height, faceInfo.focus);
      pivot = fr.pivot;
      if (fx) {
        try {
          fx.texture('uFace', face, 1);
          fx.set('uFaceSize', [face.width, face.height]);
          fx.set('uFaceOff', fr.off);
          fx.set('uHasFace', 1);
          return true;
        } catch (err) { fx.canvas.remove(); fx = null; }
      }
      cssFace = face;
      cssFace.className = 'gh-css';
      cssFace.style.objectPosition = `${faceInfo.focus[0] * 100}% ${faceInfo.focus[1] * 100}%`;
      cssFace.style.transformOrigin = `${pivot[0]}px ${pivot[1]}px`;
      scare.append(cssFace, div('gh-css-vig'));
      return true;
    };
    const bindHands = () => {
      if (handsBound || !hands) return false;
      handsBound = true;
      if (fx) {
        try {
          fx.texture('uAlt', hands, 2);
          fx.set('uAltSize', [hands.width, hands.height]);
        } catch (err) { hands = null; }
        return true;
      }
      cssHands = hands;
      cssHands.className = 'gh-css';
      cssHands.style.opacity = '0';
      scare.insertBefore(cssHands, scare.lastChild || null);
      return true;
    };
    const bindRush = () => {
      if (!fx) return false;
      for (let i = 0; i < rushArt.length; i++) {
        if (rushBound[i] || !rushArt[i]) continue;
        rushBound[i] = true;
        try { fx.texture('uR' + i, rushArt[i], 3 + i); } catch (err) { rushArt[i] = null; }
        return true;
      }
      if (!figBound && figure) {
        figBound = true;
        try { fx.texture('uFig', figure, 6); } catch (err) { figure = null; }
        return true;
      }
      return false;
    };
    const bindOne = () => bindFace() || bindRush() || bindHands();
    if (fx) {
      ['uAlt', 'uR0', 'uR1', 'uR2', 'uFig'].forEach((n, i) => fx.texture(n, null, [2, 3, 4, 5, 6][i]));
      fx.set('uHasFace', 0);
      fx.set('uWhich', 0);
      fx.set('uFaceSize', [3, 2]);
      fx.set('uAltSize', [3, 2]);
      fx.set('uRSize', [3, 2]);
      fx.set('uSmear', 0);
      fx.set('uSeed', rand(0, 100));
      fx.draw(0);                        // compile + first draw while invisible
    }

    /* ---- the rush, planned at the cut from what has loaded --------------- */
    // Per step: which image, its size, the anchor (image fraction), where the
    // anchor sits on screen, the scale, a roll. Images: cover-fit, zoomed
    // about the anchor. Fallback: figure.webp sized by her screen height.
    let steps = [];
    const planRush = () => {
      const imgs = rushArt.every((c, i) => c && rushBound[i]);
      const side = Math.random() < 0.5 ? -1 : 1;
      const jit = (j, near) => [
        (j % 2 ? side : -side) * rand(0.006, 0.022) * W * (0.4 + near),
        rand(-0.012, 0.012) * H
      ];
      // zoom per image step: the far frame repeats, pushed in, for 4-5 steps
      const order = J === 3 ? [[0, 1.08], [1, 1.08], [2, 1.08]]
        : J === 4 ? [[0, 1.08], [0, rand(1.55, 1.8)], [1, 1.08], [2, 1.08]]
          : [[0, 1.08], [0, rand(1.4, 1.55)], [0, rand(1.95, 2.25)], [1, 1.08], [2, 1.08]];
      steps = order.map(([idx, z], j) => {
        const near = J > 1 ? j / (J - 1) : 1;
        const roll = (j % 2 ? side : -side) * rand(0.004, 0.014) * (0.5 + near);
        const [jx, jy] = jit(j, near);
        if (imgs) {
          const c = rushArt[idx], a = ASSETS.rush[idx];
          const s0 = Math.max(W / c.width, H / c.height);
          const ax = W / 2 + (a.focus[0] - 0.5) * c.width * s0, ay = H / 2 + (a.focus[1] - 0.5) * c.height * s0;
          return { idx, size: [c.width, c.height], focus: a.focus, ctr: [ax + jx, ay + jy], scale: s0 * z, roll, near };
        }
        // fallback: her height on screen goes ~0.24 -> ~1.05 of the viewport
        const hf = 0.24 * Math.pow(1.05 / 0.24, near) * rand(0.94, 1.06);
        const size = figure && figBound ? [figure.width, figure.height] : [1024, 1536];
        return {
          idx: figure && figBound ? 3 : 4, size, focus: FIG_HEAD,
          ctr: [W / 2 + jx, H * 0.38 + jy], scale: (hf * H) / (FIG_TALL * size[1]), roll, near
        };
      });
    };

    // handheld shake: two incommensurate sines per axis, decaying, plus a fine tremor
    const ph = [rand(0, 6.3), rand(0, 6.3), rand(0, 6.3), rand(0, 6.3)];
    const shakeAt = (u, amp, decay) => {
      if (reduced) return [0, 0, 0];
      const A = amp * Math.exp(-u / decay) + 2.2;
      const x = A * (0.62 * Math.sin(u * 0.071 + ph[0]) + 0.38 * Math.sin(u * 0.163 + ph[1]));
      const y = A * (0.62 * Math.sin(u * 0.083 + ph[2]) + 0.38 * Math.sin(u * 0.149 + ph[3]));
      return [x, y, A * 0.0007 * Math.sin(u * 0.052 + ph[1])];
    };

    const showStep = (st, { scale = 1, smear = 0, bright = 1, dark = 0, shake = [0, 0], chroma = 2.4 } = {}) => {
      fx.set('uWhich', 2);
      fx.set('uRushIdx', st.idx);
      fx.set('uRSize', st.size);
      fx.set('uRFocus', st.focus);
      fx.set('uRCtr', st.ctr);
      fx.set('uRScale', st.scale * scale);
      fx.set('uPivot', st.ctr);
      fx.set('uZoom', 1);
      fx.set('uShift', shake);
      fx.set('uRot', st.roll);
      fx.set('uSmear', smear);
      fx.set('uChroma', chroma);
      fx.set('uBright', bright);
      fx.set('uBlack', dark);
      fx.set('uTear', 0);
      fx.set('uGrain', 0.085);
    };

    const renderRush = (u) => {
      let sg = segs[segs.length - 1];
      for (const s of segs) if (u >= s.t && u < s.t + s.d) { sg = s; break; }
      const v = u - sg.t, g = clamp(v / sg.d, 0, 1);
      const st = steps[sg.j];
      if (sg.kind === 'hold') {
        // a held frame: she creeps a touch; the camera shakes harder the
        // closer she is, and jolts down on her footfall
        const A = 1.5 + 7 * st.near;
        const bump = A * 1.8 * Math.exp(-v / 55);
        const sh = [A * (0.62 * Math.sin(u * 0.09 + ph[0]) + 0.38 * Math.sin(u * 0.21 + ph[1])),
          A * (0.62 * Math.sin(u * 0.1 + ph[2]) + 0.38 * Math.sin(u * 0.19 + ph[3])) + bump];
        showStep(st, { scale: 1 + 0.04 * g, shake: sh, chroma: 2.4 + 3 * st.near });
      } else if (sg.kind === 'gap') {
        const nx = steps[sg.j + 1];
        if (sg.drop) {
          // a dropped frame: the last picture, nearly black
          showStep(st, { scale: 1.04, dark: 0.86, chroma: 4 });
        } else if (nx.idx === st.idx) {
          // same picture, pushed in: zoom across with a smear
          const k = (nx.scale / st.scale) / 1.04;
          const z = 1.04 * Math.pow(k, g);
          showStep({ ...st, ctr: [st.ctr[0] + (nx.ctr[0] - st.ctr[0]) * g, st.ctr[1] + (nx.ctr[1] - st.ctr[1]) * g] },
            { scale: z, smear: Math.min(0.6, 0.6 * (k - 1)), bright: 0.88, chroma: 8 });
        } else if (g < 0.5) {
          // the old frame tears toward the lens...
          showStep(st, { scale: 1.04 * (1 + 0.2 * g), smear: 0.3, bright: 0.88, chroma: 8 });
        } else {
          // ...and the new one arrives still smeared
          showStep(nx, { scale: 0.94 + 0.06 * g, smear: 0.35 * (1.5 - g), bright: 0.9, chroma: 8 });
        }
      } else {
        // the lunge: into the lens, faster and faster, smearing and going dark
        const Z = 2.4;
        const A = 10;
        showStep(st, {
          scale: 1.04 * (1 + (Z - 1) * g * g), smear: 0.15 + 0.6 * g, bright: 1 - 0.45 * g,
          shake: [A * Math.sin(u * 0.3 + ph[0]), A * Math.sin(u * 0.27 + ph[2])], chroma: 4 + 14 * g
        });
      }
      fx.draw(u / 1000);
    };

    /* ---- the face ------------------------------------------------------- */
    let tHands = Infinity;
    const faceDrops = [];                // single dark frames / tears inside the scare
    let faceOn = false, cutDone = false, ended = false, handsOn = false;
    let seedTick = 0;

    const cut = () => {
      cutDone = true;
      while (bindOne()) { /* anything that arrived late: upload now */ }
      if (rushOn) planRush();
      scare.style.opacity = '1';
    };
    const startFace = () => {
      faceOn = true;
      while (bindOne()) { /* last chance for late art */ }
      if (hands && handsBound && handsMs) tHands = tBlack - handsMs;
      if (fx) { fx.set('uSmear', 0); fx.set('uRot', 0); }
      if (!reduced) {
        const len = Math.min(tBlack, tHands) - tFace;
        let at = rand(330, 480);
        for (let i = 0; i < 3 && at < len - 200; i++) {
          faceDrops.push({ t: at, d: i === 1 ? rand(70, 100) : rand(34, 50), tear: i === 1 });
          at += rand(380, 520);
        }
      }
    };

    const lunge = (u) => {
      if (reduced) return 1.04;
      if (u < 260) return 0.85 + 0.35 * (1 - Math.pow(1 - u / 260, 3));
      return 1.2 + 0.1 * (1 - Math.exp(-(u - 260) / 900));
    };
    // hands hit the glass: a short push back from 1.16 to 1.05 (kept above 1
    // so the shake never shows an edge)
    const slam = (v) => (reduced ? 1.05 : 1.05 + 0.11 * Math.pow(1 - Math.min(1, v / 140), 3));

    loop((dt, t) => {
      if (ended) return false;

      /* --- 1. nothing: the page as it was; art goes to the GPU unseen ---- */
      if (t < tCut) {
        if (bindOne() && fx) fx.draw(0);
        return;
      }
      if (!cutDone) cut();

      /* --- 2a. the rush -------------------------------------------------- */
      if (t < tFace && rushOn && fx) {
        renderRush(t - tCut);
        return;
      }
      if (!faceOn) startFace();

      /* --- 2b. the face -------------------------------------------------- */
      if (t < tBlack) {
        const u = t - tFace;
        const second = t >= tHands;
        let blackOut = 0, tear = 0;
        for (const d of faceDrops) {
          if (u >= d.t && u < d.t + d.d) { if (d.tear) tear = 1; else blackOut = 1; }
        }
        let sx, sy, rot, z, chroma;
        if (second) {
          const v = t - tHands;
          [sx, sy, rot] = shakeAt(v, 34, 200);
          z = slam(v);
          chroma = reduced ? 1.5 : 12 * Math.exp(-v / 160) + 2.4;
        } else {
          // a torn frame also freezes the camera, like a stalled decoder
          const uu = tear ? faceDrops.find((d) => d.tear).t : u;
          [sx, sy, rot] = shakeAt(uu, 30, 380);
          z = lunge(uu);
          chroma = reduced ? 1.5 : 16 * Math.exp(-u / 200) + 2.4 + tear * 9;
        }
        const flick = reduced ? 1 : 0.9 + 0.1 * Math.sin(u * 0.05 + ph[2]) * Math.sin(u * 0.023);
        if (fx) {
          if (tear) fx.set('uSeed', (seedTick++ % 7) + 0.37);
          fx.set('uWhich', second ? 1 : 0);
          fx.set('uPivot', second ? [W / 2, H / 2] : pivot);
          fx.set('uZoom', z);
          fx.set('uShift', [sx, sy]);
          fx.set('uRot', rot);
          fx.set('uChroma', chroma);
          fx.set('uBright', second ? 0.95 * flick : flick);
          fx.set('uBlack', blackOut ? 0.82 : 0);
          fx.set('uTear', tear);
          fx.set('uGrain', 0.085);
          fx.draw(u / 1000);
        } else if (cssFace) {
          const node = second && cssHands ? cssHands : cssFace;
          if (second && cssHands && !handsOn) { handsOn = true; cssHands.style.opacity = '1'; cssFace.style.opacity = '0'; }
          node.style.transform = `translate(${sx.toFixed(1)}px,${sy.toFixed(1)}px) rotate(${rot.toFixed(4)}rad) scale(${z.toFixed(4)})`;
          black.style.opacity = blackOut ? '0.82' : '0';
        }
        return;
      }

      /* --- 3. black, then the page comes back ---------------------------- */
      ended = true;
      scare.remove();
      black.style.opacity = '1';
      black.animate([{ opacity: 1 }, { opacity: 0 }],
        { duration: ret, delay: blackMs, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' });
      return false;
    });

    return total;
  }

  sfx.register('ghost', ghost);
})();
