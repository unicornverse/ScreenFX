/* Screenick effect module — registers into the runtime in content.js. */
(() => {
  const sfx = window.__screenick;
  if (!sfx || !sfx.kit) return;
  const { R, clamp, rand, pick, el, div, svgFrom, loop, lockScroll, shake, cleanup, breathe, pageLuminance } = sfx.kit;

  /* ========================================================================
   * THE SNAP — one snap of the fingers, and the page turns to dust.
   *
   * The page snapshot is cut into a grid of small cells. Every cell gets a
   * release time from a front that sweeps across the screen, broken up by
   * two octaves of value noise so the page crumbles in clumps rather than a
   * clean wipe. Just before a cell lets go it chars toward ash; then it
   * becomes one particle:
   *
   *   drag toward the wind   x(a) = w·(a − τ(1 − e^(−a/τ)))
   *                          the flake starts at rest and accelerates up to
   *                          wind speed with its own response time τ
   *   buoyancy               light ash lifts, y −= b·a²
   *   turbulence             eddies whose amplitude grows with age
   *   crumbling              colour drifts to ash, the flake shrinks and fades
   *
   * Two passes per frame, both evaluating the same release function, so they
   * agree pixel for pixel:
   *   1. a full-screen quad: the crisp page where it is still intact, the
   *      bare page background where it has already blown away
   *   2. one GL point per released cell, computed analytically in the vertex
   *      shader: no per-frame CPU work, ~180k flakes at 60fps
   *
   * The outro runs the same timeline backwards: the dust blows back in and
   * the page puts itself together again.
   * ====================================================================== */

  const NOISE = `
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y); }
uniform vec2 uOrigin;
uniform float uSpan;
uniform float uSweep;
// seconds after the snap at which the cell centred at p turns to dust
float releaseAt(vec2 p) {
  float d = length(p - uOrigin) / uSpan;
  float n = vnoise(p / 110.0) * 0.6 + vnoise(p / 34.0) * 0.28 + hash(p) * 0.12;
  return clamp((d + 0.6 * (n - 0.5) + 0.3) / 1.6, 0.0, 1.0) * uSweep;
}
const vec3 ASH_DARK = vec3(0.17, 0.145, 0.125);
const vec3 ASH_LIGHT = vec3(0.43, 0.38, 0.33);
`;

  const QUAD_VERT = `
attribute vec2 p;
varying vec2 vUv;
void main() { vUv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

  const QUAD_FRAG = `
precision highp float;
varying vec2 vUv;
uniform sampler2D uPage;
uniform float uHasPage;
uniform vec2 uRes;
uniform float uCell;
uniform float uT;
uniform vec3 uBg;
${NOISE}
void main() {
  vec2 p = vec2(vUv.x, 1.0 - vUv.y) * uRes;
  vec2 c = (floor(p / uCell) + 0.5) * uCell;
  float a = uT - releaseAt(c);
  if (a > 0.0) { gl_FragColor = vec4(uBg, 1.0); return; }
  // the last quarter second before it goes, the page chars toward ash
  float burn = smoothstep(-0.32, 0.0, a);
  vec3 ash = mix(ASH_DARK, ASH_LIGHT, hash(c + 3.7));
  if (uHasPage > 0.5) {
    vec3 page = texture2D(uPage, vUv).rgb;
    // bare background has nothing to burn: only content turns to ash
    burn *= smoothstep(0.04, 0.12, distance(page, uBg));
    gl_FragColor = vec4(mix(page, ash, burn * 0.8), 1.0);
  } else {
    gl_FragColor = vec4(ash, burn * 0.85);
  }
}`;

  const DUST_VERT = `
precision highp float;
attribute vec2 aPos;
attribute vec3 aCol;
attribute float aSeed;
uniform vec2 uRes;
uniform float uCell;
uniform float uDpr;
uniform float uT;
uniform float uLife;
uniform vec2 uWind;
varying vec4 vCol;
${NOISE}
void main() {
  float a = uT - releaseAt(aPos);
  float s = aSeed;
  float s2 = hash(aPos * 1.37 + s);
  float life = uLife * (0.5 + 0.5 * s2);
  if (a <= 0.0 || a >= life) { gl_Position = vec4(2.0, 2.0, 0.0, 1.0); gl_PointSize = 0.0; return; }

  float tau = 0.25 + 0.55 * s;
  float drift = a - tau * (1.0 - exp(-a / tau));
  vec2 pos = aPos + uWind * (0.55 + 0.9 * s2) * drift;
  pos.y -= (6.0 + 20.0 * s) * a * a;
  float ph = s * 6.2832;
  float amp = 7.0 * a + 3.5 * a * a;
  pos += vec2(sin(a * 2.3 + ph + aPos.y * 0.017), cos(a * 1.9 + ph * 1.3 + aPos.x * 0.013)) * amp;

  float k = a / life;
  vec3 ash = mix(ASH_DARK, ASH_LIGHT, s2);
  vCol = vec4(mix(aCol, ash, smoothstep(0.0, 0.45, k) * 0.85), 1.0 - smoothstep(0.55, 1.0, k));
  gl_PointSize = max(1.0, uCell * uDpr * (1.15 - 0.6 * k) * (0.8 + 0.45 * s));
  vec2 clip = pos / uRes * 2.0 - 1.0;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}`;

  const DUST_FRAG = `
precision mediump float;
varying vec4 vCol;
void main() { gl_FragColor = vCol; }`;

  /* Most common colour along the edge of the page, quantised: the page's own
     background, which is what is left behind once everything is dust. */
  function edgeColour(px, gw, gh) {
    const counts = new Map();
    let best = null, bestN = 0;
    const vote = (x, y) => {
      const i = (y * gw + x) * 4;
      const key = (px[i] >> 4) << 8 | (px[i + 1] >> 4) << 4 | (px[i + 2] >> 4);
      const n = (counts.get(key) || 0) + 1;
      counts.set(key, n);
      if (n > bestN) { bestN = n; best = i; }
    };
    for (let x = 0; x < gw; x++) { vote(x, 0); vote(x, gh - 1); }
    for (let y = 0; y < gh; y++) { vote(0, y); vote(gw - 1, y); }
    return [px[best] / 255, px[best + 1] / 255, px[best + 2] / 255];
  }

  function program(g, vs, fs) {
    const sh = (type, text) => {
      const s = g.createShader(type);
      g.shaderSource(s, text);
      g.compileShader(s);
      if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error('[Screenick] snap shader: ' + g.getShaderInfoLog(s));
      return s;
    };
    const p = g.createProgram();
    g.attachShader(p, sh(g.VERTEX_SHADER, vs));
    g.attachShader(p, sh(g.FRAGMENT_SHADER, fs));
    g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error('[Screenick] snap link: ' + g.getProgramInfoLog(p));
    return p;
  }

  /* Reduced motion, or no WebGL: the page simply fades to its bare
     background and back. */
  function quiet(stage, ctx, bg) {
    const veil = div('', `position:absolute;inset:0;background:rgb(${bg.map((v) => Math.round(v * 255)).join(',')});`);
    stage.appendChild(veil);
    breathe(veil, ctx.duration, 900, 900);
    return ctx.duration;
  }

  /* The hand that does it. The screen's lower edge sinks into a dark, warm
     dusk; the gauntlet rises out of it on the side the dust will start from,
     tightens, and snaps: the fist jolts, the fingertips flash, a comic SNAP!
     pops beside them and the page shakes. Then it sinks back as the first
     flakes go. The artwork is a transparent cut-out; if it can't load, the
     snap simply starts. */
  function hand(stage, css, fromLeft) {
    let srcs;
    try {
      srcs = [1, 2, 3].map((n) => chrome.runtime.getURL(`icons/fx/snap-frame-${n}.webp`));
    } catch (err) { return; }
    const side = fromLeft ? 'left' : 'right';
    const tilt = fromLeft ? -1 : 1;
    /* Three frames of one snap, swapped hard (a snap is too fast to tween):
         1 ready   middle finger pressed on the thumb       until 940ms
         2 snap    finger slipping off, spark at the tip    940–1010ms
         3 done    finger struck into the palm              from 1010ms
       Flash, SNAP! and the page shake all land on frame 3. */
    css(`
${R} .snap-dim{position:absolute;inset:0;
 background:radial-gradient(90% 75% at ${fromLeft ? '14%' : '86%'} 100%,rgba(60,34,12,.32) 0,rgba(60,34,12,.14) 42%,rgba(60,34,12,0) 70%);
 opacity:0;animation:snap-fade-in 520ms cubic-bezier(.22,1,.36,1) both,snap-fade-out 700ms cubic-bezier(.4,0,.6,1) 2050ms forwards;}
${R} .snap-hand{position:absolute;bottom:-6vh;${side}:3vw;height:min(72vh,700px);aspect-ratio:671/1000;
 animation:snap-rise 700ms cubic-bezier(.16,1,.3,1) both,snap-sink 650ms cubic-bezier(.55,0,.8,.4) 2100ms forwards;}
${R} .snap-frames{position:absolute;inset:0;transform-origin:50% 90%;${fromLeft ? 'scale:-1 1;' : ''}
 filter:drop-shadow(0 24px 30px rgba(20,10,4,.45)) drop-shadow(0 0 18px rgba(255,170,80,.18));
 animation:snap-click 320ms cubic-bezier(.3,0,.2,1) 960ms both;}
${R} .snap-frames img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;}
${R} .snap-frames .f2,${R} .snap-frames .f3{opacity:0;}
${R} .snap-frames .f1{animation:snap-off 1ms linear 940ms forwards;}
${R} .snap-frames .f2{animation:snap-on 1ms linear 940ms forwards,snap-off 1ms linear 1010ms forwards;}
${R} .snap-frames .f3{animation:snap-on 1ms linear 1010ms forwards;}
${R} .snap-flash{position:absolute;left:${fromLeft ? '44%' : '56%'};top:18%;width:58%;aspect-ratio:1;border-radius:50%;translate:-50% -50%;
 background:radial-gradient(circle,rgba(255,250,232,1) 0,rgba(255,214,120,.7) 22%,rgba(255,170,60,0) 62%);
 mix-blend-mode:screen;opacity:0;animation:snap-flash 560ms cubic-bezier(.1,.8,.3,1) 1000ms both;}
${R} .snap-word{position:absolute;left:${fromLeft ? '58%' : '-12%'};top:-4%;width:54%;rotate:${tilt * -8}deg;
 opacity:0;animation:snap-pop 900ms cubic-bezier(.2,1.6,.4,1) 1020ms both;}
${R} .snap-word svg{display:block;width:100%;height:auto;overflow:visible;}
@keyframes snap-fade-in{from{opacity:0}to{opacity:1}}
@keyframes snap-fade-out{to{opacity:0}}
@keyframes snap-on{to{opacity:1}}
@keyframes snap-off{to{opacity:0}}
@keyframes snap-rise{from{transform:translateY(70%) rotate(${tilt * 8}deg);opacity:0}to{transform:none;opacity:1}}
@keyframes snap-sink{to{transform:translateY(45%);opacity:0}}
@keyframes snap-click{0%{transform:none}40%{transform:rotate(${tilt * -3}deg) translateY(1.4%) scale(1.02)}100%{transform:none}}
@keyframes snap-flash{0%{opacity:0;transform:scale(.25)}20%{opacity:1}100%{opacity:0;transform:scale(2.2)}}
@keyframes snap-pop{0%{opacity:0;scale:.2}18%{opacity:1;scale:1.15}35%{scale:1}80%{opacity:1}100%{opacity:0;scale:1.04}}
`);
    stage.appendChild(div('snap-dim'));
    const wrap = div('snap-hand');
    const frames = div('snap-frames');
    srcs.forEach((src, i) => {
      const img = el('img', 'f' + (i + 1));
      img.alt = '';
      img.decoding = 'sync';          // decoded up front, so the swap never blinks
      img.onerror = () => {
        // usually the extension wasn't reloaded after the manifest exposed the frames
        console.warn('[Screenick] snap: gauntlet frame blocked or missing:', src);
        wrap.remove();
      };
      img.src = src;
      frames.appendChild(img);
    });
    // the comic word: yellow, ink-outlined, with burst ticks around it
    const word = div('snap-word');
    word.appendChild(svgFrom(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 120">
      <g stroke="#F4E23A" stroke-width="6" stroke-linecap="round">
        <path d="M110 6v16M150 12l-8 14M70 12l8 14M186 34l-14 8M34 34l14 8M60 108l10-12M160 108l-10-12"/>
      </g>
      <text x="110" y="84" text-anchor="middle" transform="skewX(-10)" font-family="Impact,'Arial Black',sans-serif"
        font-size="58" font-weight="900" letter-spacing="1" fill="#F4E23A" stroke="#1B1406" stroke-width="5"
        paint-order="stroke" stroke-linejoin="round">SNAP!</text>
    </svg>`));
    wrap.append(frames, div('snap-flash'), word);
    stage.appendChild(wrap);
  }

  function snap(stage, css, ctx) {
    const W = window.innerWidth, H = window.innerHeight;
    const lightPage = pageLuminance() > 0.5;
    let bg = lightPage ? [1, 1, 1] : [0.07, 0.07, 0.08];

    // ~180k cells at most, whatever the screen
    const cell = Math.max(2, Math.round(Math.sqrt((W * H) / 180000)));
    const gw = Math.ceil(W / cell), gh = Math.ceil(H / cell);

    let px = null;
    if (ctx.snapshot) {
      try {
        const small = el('canvas');
        small.width = gw;
        small.height = gh;
        const g2 = small.getContext('2d', { willReadFrequently: true });
        g2.imageSmoothingQuality = 'high';
        g2.drawImage(ctx.snapshot, 0, 0, gw, gh);
        px = g2.getImageData(0, 0, gw, gh).data;
        bg = edgeColour(px, gw, gh);
      } catch (err) {
        px = null;
      }
    }

    if (ctx.reduced) return quiet(stage, ctx, bg);

    let dpr = Math.min(2, window.devicePixelRatio || 1);
    if (W * H * dpr * dpr > 4.2e6) dpr = Math.sqrt(4.2e6 / (W * H));
    const cv = el('canvas');
    cv.width = Math.round(W * dpr);
    cv.height = Math.round(H * dpr);
    cv.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;';
    const g = cv.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    if (!g) return quiet(stage, ctx, bg);

    let quad, dust;
    try {
      quad = program(g, QUAD_VERT, QUAD_FRAG);
      dust = program(g, DUST_VERT, DUST_FRAG);
    } catch (err) {
      console.warn(err);
      return quiet(stage, ctx, bg);
    }
    stage.appendChild(cv);
    cleanup(() => {
      const lose = g.getExtension('WEBGL_lose_context');
      if (lose) lose.loseContext();
    });
    lockScroll();

    /* ---- geometry: one quad, one point per cell ---------------------- */
    const quadBuf = g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER, quadBuf);
    g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), g.STATIC_DRAW);

    // One flake per cell of content. Cells that are just the page background
    // have nothing to crumble; they simply are not there any more.
    const data = new Float32Array(gw * gh * 6);
    let k = 0;
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = (y * gw + x) * 4;
        if (px && Math.abs(px[i] / 255 - bg[0]) + Math.abs(px[i + 1] / 255 - bg[1]) +
            Math.abs(px[i + 2] / 255 - bg[2]) < 0.09) continue;
        data[k] = (x + 0.5) * cell;
        data[k + 1] = (y + 0.5) * cell;
        if (px) {
          data[k + 2] = px[i] / 255; data[k + 3] = px[i + 1] / 255; data[k + 4] = px[i + 2] / 255;
        } else {
          const t = Math.random();
          data[k + 2] = 0.17 + 0.26 * t; data[k + 3] = 0.145 + 0.235 * t; data[k + 4] = 0.125 + 0.205 * t;
        }
        data[k + 5] = Math.random();
        k += 6;
      }
    }
    const n = k / 6;
    const dustBuf = g.createBuffer();
    g.bindBuffer(g.ARRAY_BUFFER, dustBuf);
    g.bufferData(g.ARRAY_BUFFER, data.subarray(0, k), g.STATIC_DRAW);

    // the page texture, for the intact part
    const tex = g.createTexture();
    g.activeTexture(g.TEXTURE0);
    g.bindTexture(g.TEXTURE_2D, tex);
    g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
    if (ctx.snapshot) g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, ctx.snapshot);
    else g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, 1, 1, 0, g.RGBA, g.UNSIGNED_BYTE, new Uint8Array(4));
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MIN_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_MAG_FILTER, g.LINEAR);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE);
    g.texParameteri(g.TEXTURE_2D, g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE);

    /* ---- the snap: where it starts, which way the wind blows ---------- */
    const fromLeft = Math.random() < 0.5;
    const origin = [fromLeft ? -0.08 * W : 1.08 * W, rand(0.25, 0.75) * H];
    const span = Math.max(
      Math.hypot(origin[0], origin[1]), Math.hypot(origin[0] - W, origin[1]),
      Math.hypot(origin[0], origin[1] - H), Math.hypot(origin[0] - W, origin[1] - H));
    const speed = 95 * clamp(W / 1280, 0.7, 1.6);
    const wind = [(fromLeft ? 1 : -1) * speed, -speed * pick([0.25, 0.4, 0.55])];

    const SWEEP = 4.6;      // s for the front to cross the screen
    const LIFE = 3.6;       // s the longest-lived flake survives
    const PRE = 1.25;       // the hand rises and snaps before the first dust
    const SIM = PRE + SWEEP + LIFE;

    const uniforms = (p, list) => {
      g.useProgram(p);
      const U = (name) => g.getUniformLocation(p, name);
      g.uniform2f(U('uRes'), W, H);
      g.uniform1f(U('uCell'), cell);
      g.uniform2f(U('uOrigin'), origin[0], origin[1]);
      g.uniform1f(U('uSpan'), span);
      g.uniform1f(U('uSweep'), SWEEP);
      list(U);
      return U('uT');
    };
    const quadT = uniforms(quad, (U) => {
      g.uniform1i(U('uPage'), 0);
      g.uniform1f(U('uHasPage'), ctx.snapshot ? 1 : 0);
      g.uniform3f(U('uBg'), bg[0], bg[1], bg[2]);
    });
    const dustT = uniforms(dust, (U) => {
      g.uniform1f(U('uDpr'), dpr);
      g.uniform1f(U('uLife'), LIFE);
      g.uniform2f(U('uWind'), wind[0], wind[1]);
    });

    const qP = g.getAttribLocation(quad, 'p');
    const dPos = g.getAttribLocation(dust, 'aPos');
    const dCol = g.getAttribLocation(dust, 'aCol');
    const dSeed = g.getAttribLocation(dust, 'aSeed');

    g.enable(g.BLEND);
    g.blendFunc(g.SRC_ALPHA, g.ONE_MINUS_SRC_ALPHA);
    g.viewport(0, 0, cv.width, cv.height);

    const draw = (t) => {
      g.clearColor(0, 0, 0, 0);
      g.clear(g.COLOR_BUFFER_BIT);

      g.useProgram(quad);
      g.uniform1f(quadT, t);
      g.bindBuffer(g.ARRAY_BUFFER, quadBuf);
      g.enableVertexAttribArray(qP);
      g.vertexAttribPointer(qP, 2, g.FLOAT, false, 0, 0);
      g.drawArrays(g.TRIANGLES, 0, 6);
      g.disableVertexAttribArray(qP);

      if (t <= 0 || !n) return;
      g.useProgram(dust);
      g.uniform1f(dustT, t);
      g.bindBuffer(g.ARRAY_BUFFER, dustBuf);
      g.enableVertexAttribArray(dPos);
      g.enableVertexAttribArray(dCol);
      g.enableVertexAttribArray(dSeed);
      g.vertexAttribPointer(dPos, 2, g.FLOAT, false, 24, 0);
      g.vertexAttribPointer(dCol, 3, g.FLOAT, false, 24, 8);
      g.vertexAttribPointer(dSeed, 1, g.FLOAT, false, 24, 20);
      g.drawArrays(g.POINTS, 0, n);
      g.disableVertexAttribArray(dPos);
      g.disableVertexAttribArray(dCol);
      g.disableVertexAttribArray(dSeed);
    };

    /* ---- timeline ------------------------------------------------------
       intro: the snap, then the page blows away at natural speed
       hold:  nothing left but the bare page
       outro: the same film run backwards; it eases into place at the end
       The snap is never squeezed to fit a short setting: crumbling is the
       whole point, so it takes as long as it needs and the hold absorbs
       whatever the setting adds on top. */
    const intro = SIM * 1000;
    const outro = 2200;
    const hold = Math.max(400, ctx.duration - intro - outro);
    const total = intro + hold + outro;
    const easeOut3 = (u) => 1 - Math.pow(1 - u, 3);

    draw(-PRE);
    hand(stage, css, fromLeft);
    shake(stage, 1010, 460);

    loop((dt, e) => {
      let s;
      if (e < intro) s = (e / intro) * SIM;
      else if (e < intro + hold) s = SIM;
      else s = SIM * (1 - easeOut3(clamp((e - intro - hold) / outro, 0, 1)));
      draw(s - PRE);
      return e < total;
    });

    return total;
  }

  sfx.register('snap', snap);
})();
