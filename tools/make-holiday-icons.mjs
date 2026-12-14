/* ============================================================================
 * Screenick holiday icon generator
 * ----------------------------------------------------------------------------
 * Dresses the logo (icons/icon128.png) in a knitted Santa hat and a striped
 * knitted scarf, and writes:
 *
 *   icons/holiday/icon{16,32,48,128}.png   extension icons
 *   icons/holiday/logo-512.png             large showcase logo for store art
 *
 *   npm install            (dev only: pulls @resvg/resvg-js)
 *   npm run icons:holiday  (or: node tools/make-holiday-icons.mjs [--svg])
 *
 * Everything is composed in one 128-unit viewBox and rasterized by resvg at
 * the target size, so filter radii, knit tiles and snow scale with the icon.
 * --svg also dumps the composed SVGs next to the PNGs for debugging.
 *
 * The logo is nearly full-bleed, so for 48+ it is drawn at 78% to make room
 * for the hat above it and the scarf tail below it. The cursor is re-drawn
 * over the scarf so it stays in front.
 *
 * Detail levels:
 *   full   (512, 128)  knit stitches (V rows) on hat, ribbed cuff and scarf,
 *                      volume shading, ambient occlusion, cast shadows,
 *                      fluffy pom-pom, snow dusting
 *   mid    (48)        same build with larger stitches and less snow
 *   small  (16, 32)    native-size logo PNG at 100% (stays crisp), squat hat
 *                      over the title bar, bold flat shapes with a navy
 *                      outline, no texture
 * ========================================================================== */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const ICONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'icons');
const OUT = join(ICONS, 'holiday');
mkdirSync(OUT, { recursive: true });

const INK = '#1c2033'; // the logo's navy outline
const BASE = readFileSync(join(ICONS, 'icon128.png')).toString('base64');

/* Logo placement: global = BASE_S * logo + (BASE_X, BASE_Y). */
const BASE_S = 0.78;
const BASE_X = 12;
const BASE_Y = 24;
const BASE_T = `translate(${BASE_X} ${BASE_Y}) scale(${BASE_S})`;

/* Hat sits on the title bar, which is tilted about -9deg. */
const HAT_T = 'translate(59 45) rotate(-9) scale(.86)';
/* Scarf wraps the bottom edge of the window. */
const SCARF_T = 'translate(55 103.5) rotate(-7)';

/* Cursor outline in logo pixels; re-drawn on top of the scarf. */
const CURSOR =
  '84.5,83.5 92,84.5 100,87.5 107,90.5 113,93.5 118.5,96.5 119.5,99 117,102 ' +
  '113,102.5 114.5,107 115.5,112 113.5,117.5 110,119 106.5,118 103.5,114 ' +
  '101,110 99,112 97.5,117 93,118.5 89.5,116.5 88.5,108 86.5,97 84.5,89';

/* ---------------------------------------------------------------- shapes */
/* Hat, local coords: cuff centred on the origin, crown rising above it and
   the tip slouching to the right, where it ends in the pom-pom. */
const CROWN =
  'M-45 -6 C-47 -23 -39 -38 -21 -45 C-7 -50 11 -49.5 23 -43 ' +
  'C35 -36.5 45 -27 53 -17.5 C56.5 -13 58.5 -10 59.5 -7 ' +
  'C55.5 -9 50.5 -11.5 45 -14 C40.5 -16 37 -18.5 34 -21 ' +
  'C37 -15 40.5 -10 45 -6 Z';
/* The folded-over tip (drawn again on top so it reads as a separate layer). */
const FLOP =
  'M17 -45.5 C21 -44.5 22 -44 23 -43 C35 -36.5 45 -27 53 -17.5 C56.5 -13 58.5 -10 59.5 -7 ' +
  'C55.5 -9 50.5 -11.5 45 -14 C40.5 -16 37 -18.5 34 -21 C29 -29 24 -38 17 -45.5 Z';
const CUFF =
  'M-46 -11.5 C-16 -14.5 16 -14.5 46 -11.5 C50 -11 51.5 -7.5 51 -1 ' +
  'C50.5 5 49 8 46 9 C16 12.5 -16 12.5 -46 9 C-50 8 -51.5 4.5 -51.5 -1 ' +
  'C-51.5 -7.5 -50 -11 -46 -11.5 Z';
const POM = { x: 60, y: -6, r: 12.5 };

/* Scarf, local coords: the band runs along x; ends taper as they wrap. */
const BAND =
  'M-38 -8 C-12 -10.5 14 -10.5 36 -8 C40 -7.5 42 -4 42 0 C42 4 40 7.5 36 8 ' +
  'C14 10.5 -12 11 -38 9 C-42 8.5 -44 5 -44 0.5 C-44 -3.5 -42 -7.5 -38 -8 Z';
/* Tail hanging from the knot, local to the scarf. */
const TAIL =
  'M-20 2 C-15 1 -9 1.5 -5 3 C-5 7.5 -5.5 12 -6.5 16 ' +
  'C-11 17 -15.5 17 -20.5 16 C-20.5 11 -20.5 6.5 -20 2 Z';
const TAIL_BACK =
  'M-11 3 C-6 2.5 -1 3 3.5 4.5 C3.5 7.5 3 10.5 2 13.5 ' +
  'C-2 14.5 -6.5 14.5 -11 13.5 C-11 10 -11 6.5 -11 3 Z';
const KNOT =
  'M-19 -6.5 C-14 -8.8 -8 -8.5 -4 -5.5 C-2.2 -1.5 -2.5 4 -5 7.5 ' +
  'C-9.5 9.5 -15.5 9 -19 6.5 C-21 2.5 -21 -2.5 -19 -6.5 Z';

/* --------------------------------------------------------------- helpers */
function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const f = (n) => +n.toFixed(2);

/* Snow speckles inside a box, denser where weight(x, y) is high. */
function speckles(seed, n, [x0, y0, x1, y1], weight, rMin, rMax) {
  const r = rng(seed);
  let out = '';
  for (let i = 0, made = 0; i < n * 8 && made < n; i++) {
    const x = x0 + r() * (x1 - x0);
    const y = y0 + r() * (y1 - y0);
    if (r() > weight(x, y)) continue;
    made++;
    const rad = rMin + Math.pow(r(), 2.2) * (rMax - rMin);
    const o = 0.75 + r() * 0.25;
    out += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(rad)}" opacity="${f(o)}"/>`;
  }
  return out;
}
const clamp = (v) => Math.max(0, Math.min(1, v));

/* ----------------------------------------------------------------- defs */
/* Knit stitch tile in greys, applied with multiply over a flat colour so one
   tile works for red, white and the scarf stripes. w x h is one stitch. */
function stitchPattern(id, w, h, transform = '') {
  const leg = (cx, rot) =>
    [-h, 0, h]
      .map(
        (dy) =>
          `<ellipse cx="${f(cx)}" cy="${f(h / 2 + dy)}" rx="${f(w * 0.25)}" ry="${f(h * 0.56)}" ` +
          `transform="rotate(${rot} ${f(cx)} ${f(h / 2 + dy)})" fill="url(#${id}-leg)"/>`,
      )
      .join('');
  return `
<radialGradient id="${id}-leg" cx=".42" cy=".38" r=".62">
  <stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#f2f2f2"/>
  <stop offset="1" stop-color="#9c9c9c"/>
</radialGradient>
<pattern id="${id}" width="${w}" height="${h}" patternUnits="userSpaceOnUse" patternTransform="${transform}">
  <rect width="${w}" height="${h}" fill="#7d7d7d"/>
  ${leg(w * 0.27, -27)}${leg(w * 0.73, 27)}
</pattern>`;
}

/* Rib columns for the cuff: raised knit columns with recessed purl grooves. */
function ribPattern(id, w, h) {
  const legs = [-h, 0, h]
    .map(
      (dy) =>
        `<ellipse cx="${f(w * 0.3)}" cy="${f(h / 2 + dy)}" rx="${f(w * 0.17)}" ry="${f(h * 0.55)}" transform="rotate(-24 ${f(w * 0.3)} ${f(h / 2 + dy)})" fill="url(#${id}-leg)"/>` +
        `<ellipse cx="${f(w * 0.56)}" cy="${f(h / 2 + dy)}" rx="${f(w * 0.17)}" ry="${f(h * 0.55)}" transform="rotate(24 ${f(w * 0.56)} ${f(h / 2 + dy)})" fill="url(#${id}-leg)"/>`,
    )
    .join('');
  return `
<radialGradient id="${id}-leg" cx=".42" cy=".38" r=".65">
  <stop offset="0" stop-color="#fff"/><stop offset=".6" stop-color="#f4f4f4"/>
  <stop offset="1" stop-color="#b4b4b4"/>
</radialGradient>
<linearGradient id="${id}-g" x1="0" x2="1">
  <stop offset="0" stop-color="#8a8a8a"/><stop offset=".12" stop-color="#d8d8d8"/>
  <stop offset=".75" stop-color="#d8d8d8"/><stop offset="1" stop-color="#7a7a7a"/>
</linearGradient>
<pattern id="${id}" width="${w}" height="${h}" patternUnits="userSpaceOnUse">
  <rect width="${w}" height="${h}" fill="url(#${id}-g)"/>
  ${legs}
</pattern>`;
}

function defs(level) {
  const knit = level === 'mid' ? [5.6, 4.6] : [3.6, 3];
  const rib = level === 'mid' ? [6, 5] : [4, 3.1];
  const sknit = level === 'mid' ? [5, 4.2] : [3.2, 2.7];
  return `
<defs>
  ${stitchPattern('knit', knit[0], knit[1])}
  ${ribPattern('rib', rib[0], rib[1])}
  ${stitchPattern('knitTip', knit[0], knit[1], 'rotate(38)')}
  ${stitchPattern('sknit', sknit[0], sknit[1])}
  ${stitchPattern('tknit', sknit[0], sknit[1], 'rotate(90)')}

  <clipPath id="crownClip"><path d="${CROWN}"/></clipPath>
  <mask id="crownTop" maskUnits="userSpaceOnUse" x="-70" y="-60" width="140" height="70">
    <path d="${CROWN}" fill="url(#snowFade)"/><path d="${CROWN}" transform="translate(0.5 3.4)" fill="#000"/>
  </mask>
  <clipPath id="flopClip"><path d="${FLOP}"/></clipPath>
  <clipPath id="cuffClip"><path d="${CUFF}"/></clipPath>
  <clipPath id="bandClip"><path d="${BAND}"/></clipPath>
  <clipPath id="tailClip"><path d="${TAIL}"/></clipPath>
  <clipPath id="tailBackClip"><path d="${TAIL_BACK}"/></clipPath>
  <clipPath id="knotClip"><path d="${KNOT}"/></clipPath>
  <clipPath id="cursorClip"><polygon points="${CURSOR}"/></clipPath>
  <mask id="logoMask" mask-type="alpha" maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128">
    <image x="0" y="0" width="128" height="128" transform="${BASE_T}" href="data:image/png;base64,${BASE}"/>
  </mask>

  <!-- soft woolly edge: tiny displacement of the silhouette -->
  <filter id="fuzz" x="-10%" y="-10%" width="120%" height="120%">
    <feTurbulence type="fractalNoise" baseFrequency="1.1" numOctaves="2" seed="4" result="n"/>
    <feDisplacementMap in="SourceGraphic" in2="n" scale="${level === 'mid' ? 1 : 1.3}" xChannelSelector="R" yChannelSelector="G"/>
  </filter>
  <!-- rim shading: only the darkened inner rim of a shape, lit from top-left -->
  <filter id="rim" x="-10%" y="-10%" width="120%" height="120%">
    <feGaussianBlur in="SourceAlpha" stdDeviation="2.4"/>
    <feOffset dx="-1.2" dy="-1.8"/>
    <feComposite in2="SourceAlpha" operator="arithmetic" k2="-1" k3="1" result="rim"/>
    <feFlood flood-color="#2a0006" flood-opacity=".7"/>
    <feComposite in2="rim" operator="in"/>
  </filter>
  <filter id="rimWhite" x="-10%" y="-10%" width="120%" height="120%">
    <feGaussianBlur in="SourceAlpha" stdDeviation="1.8"/>
    <feOffset dx="-.8" dy="-1.4"/>
    <feComposite in2="SourceAlpha" operator="arithmetic" k2="-1" k3="1" result="rim"/>
    <feFlood flood-color="#3a4060" flood-opacity=".5"/>
    <feComposite in2="rim" operator="in"/>
  </filter>
  <filter id="blur1" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="1"/></filter>
  <filter id="blur2" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="2.2"/></filter>
  <filter id="blur4" x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation="3.5"/></filter>
  <!-- pom-pom: shredded yarn edge plus strand texture -->
  <filter id="pomFluff" x="-35%" y="-35%" width="170%" height="170%">
    <feTurbulence type="fractalNoise" baseFrequency=".75" numOctaves="3" seed="11" result="n"/>
    <feDisplacementMap in="SourceGraphic" in2="n" scale="${level === 'mid' ? 2.6 : 3.4}" xChannelSelector="R" yChannelSelector="G" result="d"/>
    <feTurbulence type="turbulence" baseFrequency="1.6 .9" numOctaves="2" seed="5" result="t"/>
    <feColorMatrix in="t" type="matrix" values="0 0 0 0 .55  0 0 0 0 .58  0 0 0 0 .68  -1.1 0 0 0 .55" result="strand"/>
    <feComposite in="strand" in2="d" operator="in" result="s"/>
    <feMerge><feMergeNode in="d"/><feMergeNode in="s"/></feMerge>
  </filter>
  <!-- patchy snow: noise thresholded into clumps -->
  <filter id="patchy" x="-10%" y="-10%" width="120%" height="120%">
    <feTurbulence type="fractalNoise" baseFrequency=".32" numOctaves="3" seed="7" result="n"/>
    <feColorMatrix in="n" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  6 0 0 0 -2.75" result="m"/>
    <feComposite in="SourceGraphic" in2="m" operator="in"/>
    <feGaussianBlur stdDeviation=".25"/>
  </filter>

  <radialGradient id="crownShade" gradientUnits="userSpaceOnUse" cx="-14" cy="-33" r="64">
    <stop offset="0" stop-color="#000" stop-opacity="0"/>
    <stop offset=".45" stop-color="#000" stop-opacity=".08"/>
    <stop offset="1" stop-color="#2a0006" stop-opacity=".55"/>
  </radialGradient>
  <radialGradient id="flopShade" gradientUnits="userSpaceOnUse" cx="30" cy="-36" r="34">
    <stop offset="0" stop-color="#000" stop-opacity="0"/>
    <stop offset="1" stop-color="#2a0006" stop-opacity=".45"/>
  </radialGradient>
  <linearGradient id="cuffShade" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#fff" stop-opacity=".35"/>
    <stop offset=".35" stop-color="#fff" stop-opacity="0"/>
    <stop offset=".75" stop-color="#3c4266" stop-opacity=".12"/>
    <stop offset="1" stop-color="#2a2f4d" stop-opacity=".42"/>
  </linearGradient>
  <linearGradient id="cuffEnds" x1="0" x2="1">
    <stop offset="0" stop-color="#2a2f4d" stop-opacity=".35"/>
    <stop offset=".12" stop-color="#2a2f4d" stop-opacity="0"/>
    <stop offset=".85" stop-color="#2a2f4d" stop-opacity="0"/>
    <stop offset="1" stop-color="#2a2f4d" stop-opacity=".4"/>
  </linearGradient>
  <radialGradient id="pomGrad" cx=".38" cy=".32" r=".75">
    <stop offset="0" stop-color="#ffffff"/><stop offset=".5" stop-color="#f3f3f6"/>
    <stop offset=".85" stop-color="#c9ccd9"/><stop offset="1" stop-color="#a6abc0"/>
  </radialGradient>
  <linearGradient id="bandShade" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="#fff" stop-opacity=".25"/>
    <stop offset=".3" stop-color="#fff" stop-opacity="0"/>
    <stop offset=".65" stop-color="#000" stop-opacity=".05"/>
    <stop offset="1" stop-color="#1a0010" stop-opacity=".5"/>
  </linearGradient>
  <linearGradient id="bandEnds" gradientUnits="userSpaceOnUse" x1="-44" x2="42">
    <stop offset="0" stop-color="#1a0010" stop-opacity=".55"/>
    <stop offset=".1" stop-color="#1a0010" stop-opacity="0"/>
    <stop offset=".88" stop-color="#1a0010" stop-opacity="0"/>
    <stop offset="1" stop-color="#1a0010" stop-opacity=".5"/>
  </linearGradient>
  <linearGradient id="snowFade" gradientUnits="userSpaceOnUse" x1="0" y1="-50" x2="0" y2="-24">
    <stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#fff"/><stop offset="1" stop-color="#000"/>
  </linearGradient>
  <radialGradient id="knotShade" cx=".38" cy=".3" r=".75">
    <stop offset="0" stop-color="#fff" stop-opacity=".25"/>
    <stop offset=".5" stop-color="#000" stop-opacity="0"/>
    <stop offset="1" stop-color="#1a0010" stop-opacity=".55"/>
  </radialGradient>
  <linearGradient id="tailShade" x1="0" x2="1">
    <stop offset="0" stop-color="#1a0010" stop-opacity=".35"/>
    <stop offset=".3" stop-color="#fff" stop-opacity=".1"/>
    <stop offset=".6" stop-color="#000" stop-opacity="0"/>
    <stop offset="1" stop-color="#1a0010" stop-opacity=".45"/>
  </linearGradient>
</defs>`;
}

/* ---------------------------------------------------------- full detail */
const RED = '#d42a33';
const RED_DEEP = '#a5151f';
const WOOL = '#f7f5f1';

/* One knitted piece: flat colour + stitch texture (multiply) + shading,
   clipped to its outline, with a woolly edge and a darkened rim. The blend
   lives inside the clipped group so multiply has the colour to work on. */
function knitted(clip, d, paint, stitch, shading, rim = 'rim', stitchOpacity = 0.85) {
  return `
<g filter="url(#fuzz)">
  <g clip-path="url(#${clip})">
    ${paint}
    <rect x="-70" y="-60" width="140" height="120" fill="url(#${stitch})" style="mix-blend-mode:multiply" opacity="${stitchOpacity}"/>
    ${shading}
    <path d="${d}" filter="url(#${rim})"/>
  </g>
</g>`;
}

function hatFull(level) {
  const mid = level === 'mid';
  const crownSnow = speckles(
    21,
    mid ? 22 : 60,
    [-46, -44, 58, -8],
    (x, y) => clamp((-y - 16) / 20) * (x > 30 && y > -22 ? 0.35 : 1),
    mid ? 0.6 : 0.3,
    mid ? 1.1 : 0.9,
  );
  const cuffSnow = speckles(33, mid ? 7 : 20, [-50, -14, 50, -7], (x, y) => clamp((-y - 7) / 6), 0.3, 0.8);
  const pomSnow = speckles(5, mid ? 4 : 12, [POM.x - 10, POM.y - 12, POM.x + 10, POM.y],
    (x, y) => (Math.hypot(x - POM.x, y - POM.y) < POM.r - 1.5 ? 1 : 0), 0.35, 0.8);

  return `
<!-- cast shadow + ambient occlusion of the hat onto the head -->
<g mask="url(#logoMask)">
  <g transform="${HAT_T}">
    <path d="${CUFF}" transform="translate(0.5 4.5)" fill="${INK}" opacity=".6" filter="url(#blur2)"/>
    <circle cx="${POM.x - 1}" cy="${POM.y + 5}" r="${POM.r}" fill="${INK}" opacity=".45" filter="url(#blur2)"/>
  </g>
</g>
<g transform="${HAT_T}">
  <!-- soft drop shadow of the whole hat -->
  <g opacity=".2" filter="url(#blur2)" transform="translate(0.8 2.2)">
    <path d="${CROWN}"/><path d="${CUFF}"/><circle cx="${POM.x}" cy="${POM.y}" r="${POM.r}"/>
  </g>

  <!-- crown -->
  ${knitted('crownClip', CROWN, `<rect x="-60" y="-50" width="130" height="50" fill="${RED}"/>`, 'knit', `
    <path d="${CROWN}" fill="url(#crownShade)"/>
    <path d="${FLOP}" transform="translate(-2.5 3.5)" fill="#2a0006" opacity=".55" filter="url(#blur1)"/>
    <rect x="-55" y="-15" width="115" height="6" fill="#2a0006" opacity=".55" filter="url(#blur1)"/>
    <ellipse cx="-20" cy="-30" rx="17" ry="7" transform="rotate(-16 -20 -30)" fill="#ff8f8f" opacity=".4" filter="url(#blur2)"/>`)}
  <!-- folded tip, its own knit direction -->
  ${knitted('flopClip', FLOP, `<rect x="15" y="-45" width="50" height="40" fill="${RED}"/>`, 'knitTip', `
    <path d="${FLOP}" fill="url(#flopShade)"/>
    <path d="M25 -36 C35 -32 44 -27 50 -20" stroke="#ff9d9d" stroke-width="2.2" fill="none" opacity=".4" filter="url(#blur1)"/>`)}
  <path d="M22 -38.5 C29 -31 34 -22 37 -15" stroke="#4a0410" stroke-width="1" fill="none" opacity=".5" filter="url(#blur1)"/>

  <!-- snow dusting: patchy cap along the top edges + loose flakes -->
  <g mask="url(#crownTop)" filter="url(#patchy)"><rect x="-60" y="-50" width="130" height="50" fill="#fff"/></g>
  <g clip-path="url(#crownClip)" fill="#fff">${crownSnow}</g>

  <!-- ribbed cuff -->
  ${knitted('cuffClip', CUFF, `<rect x="-55" y="-16" width="110" height="30" fill="${WOOL}"/>`, 'rib', `
    <path d="${CUFF}" fill="url(#cuffShade)"/>
    <path d="${CUFF}" fill="url(#cuffEnds)"/>
    <ellipse cx="-14" cy="-7.5" rx="26" ry="2.6" fill="#fff" opacity=".6" filter="url(#blur1)"/>`, 'rimWhite', 0.6)}
  <g fill="#fff">${cuffSnow}</g>

  <!-- pom-pom -->
  <circle cx="${POM.x}" cy="${POM.y}" r="${POM.r}" fill="url(#pomGrad)" filter="url(#pomFluff)"/>
  <ellipse cx="${POM.x - 3.5}" cy="${POM.y - 4.5}" rx="4.5" ry="3" fill="#fff" opacity=".8" filter="url(#blur1)"/>
  <g fill="#fff">${pomSnow}</g>
</g>`;
}

/* Stripes across the band: curved slightly so they wrap the tube. */
function bandStripes() {
  let s = '';
  for (let x = -50; x < 48; x += 12) {
    s += `<path d="M${x} -13 C${x - 1.5} -4 ${x - 1.5} 4 ${x} 13 L${x + 6} 13 C${x + 4.5} 4 ${x + 4.5} -4 ${x + 6} -13 Z"/>`;
  }
  return s;
}
function tailStripes(x0, x1, y0, y1) {
  let s = '';
  const m = (x0 + x1) / 2;
  for (let y = y0; y < y1; y += 7) s += `<path d="M${x0} ${y} C${m} ${y + 1} ${m} ${y + 1} ${x1} ${y} L${x1} ${y + 3.5} C${m} ${y + 4.5} ${m} ${y + 4.5} ${x0} ${y + 3.5} Z"/>`;
  return s;
}
function fringe(x0, x1, y, n, seed, dark = false) {
  const r = rng(seed);
  let s = '';
  for (let i = 0; i < n; i++) {
    const x = x0 + ((i + 0.5) / n) * (x1 - x0);
    const len = 2.2 + r() * 1.2;
    const c = i % 2 ? (dark ? '#cfc8c2' : WOOL) : dark ? RED_DEEP : RED;
    s += `<path d="M${f(x)} ${f(y - 1)} q${f(r() - 0.5)} ${f(len / 2)} ${f(r() * 0.8 - 0.4)} ${f(len)}" stroke="${c}" stroke-width="1.5" stroke-linecap="round" fill="none"/>`;
  }
  return s;
}

function scarfFull(level) {
  const mid = level === 'mid';
  const snow = speckles(41, mid ? 9 : 30, [-49, -12, 45, -3], (x, y) => clamp((-y - 3) / 7), 0.3, 0.8);
  const tailSnow = speckles(77, mid ? 3 : 8, [-20, -8, -3, -2], () => 0.6, 0.3, 0.7);
  return `
<!-- AO of the scarf onto the window -->
<g mask="url(#logoMask)">
  <g transform="${SCARF_T}"><path d="${BAND}" transform="translate(0 -2.5)" fill="${INK}" opacity=".5" filter="url(#blur2)"/></g>
</g>
<g transform="${SCARF_T}">
  <g opacity=".22" filter="url(#blur2)" transform="translate(0.6 2)"><path d="${BAND}"/><path d="${TAIL}"/></g>

  <!-- back tail -->
  ${knitted('tailBackClip', TAIL_BACK, `<rect x="-14" y="0" width="20" height="20" fill="${RED_DEEP}"/>
    <g fill="#d9d4cf">${tailStripes(-14, 6, 5.5, 20)}</g>`, 'tknit', `<rect x="-14" y="0" width="20" height="20" fill="#1a0010" opacity=".3"/>`)}
  <g opacity=".9">${fringe(-10, 2, 13.5, 5, 3, true)}</g>

  <!-- band -->
  ${knitted('bandClip', BAND, `<rect x="-50" y="-13" width="100" height="26" fill="${RED}"/>
    <g fill="${WOOL}">${bandStripes()}</g>`, 'sknit', `
    <path d="${BAND}" fill="url(#bandShade)"/>
    <path d="${BAND}" fill="url(#bandEnds)"/>`)}
  <g clip-path="url(#bandClip)" fill="#fff">${snow}</g>

  <!-- front tail + knot -->
  ${knitted('tailClip', TAIL, `<rect x="-24" y="0" width="22" height="22" fill="${RED}"/>
    <g fill="${WOOL}">${tailStripes(-24, -2, 6, 20)}</g>`, 'tknit', `<path d="${TAIL}" fill="url(#tailShade)"/>`)}
  ${fringe(-19.5, -6.5, 16.3, 7, 9)}
  ${knitted('knotClip', KNOT, `<rect x="-22" y="-10" width="22" height="22" fill="${RED}"/>
    <g fill="${WOOL}"><path d="M-14.5 -10 C-15.5 -2 -15.5 4 -14.5 12 L-9.5 12 C-10.5 4 -10.5 -2 -9.5 -10 Z"/></g>`, 'sknit', `
    <path d="${KNOT}" fill="url(#knotShade)"/>`)}
  <g fill="#fff">${tailSnow}</g>
</g>`;
}

/* --------------------------------------------------------- small (16/32) */
/* At toolbar size the logo is kept at 100% and 1:1 (the size-specific PNG,
   which is hand-tuned and stays crisp), and a squatter hat covers the title
   bar instead of sitting above it. Flat colours, a navy outline, no texture. */
const SMALL_HAT_T = 'translate(58 27.5) rotate(-9)';
const SMALL_SQUASH = 'scale(1 .78)'; // keeps the hat on the title bar, clear of the eyes
const SMALL_SCARF_T = 'translate(48 106) rotate(-8)';
const S_CROWN =
  'M-51 -5 C-52 -18 -43 -29 -23 -32.5 C-7 -35 13 -34 28 -27.5 ' +
  'C39 -23 47 -19.5 54 -14 C47 -12.5 40 -12 33 -12 C37 -9 41 -7 45 -5 Z';
const S_FLOP =
  'M13 -32.5 C19 -31 24 -29.5 28 -27.5 C39 -23 47 -19.5 54 -14 ' +
  'C47 -12.5 40 -12 33 -12 C27 -18 21 -26 13 -32.5 Z';
const S_CUFF =
  'M-50 -10 C-16 -12.5 16 -12.5 46 -10 C50 -9.5 52 -6 52 -1 C52 4 50 7.5 46 8 ' +
  'C16 10.5 -16 10.5 -50 8 C-54 7.5 -56 4 -56 -1 C-56 -6 -54 -9.5 -50 -10 Z';
const S_POM = { x: 55, y: -6.5, r: 11.5 }; // drawn unsquashed

function hatSmall(size) {
  const sw = size <= 16 ? 13 : 7; // outline: half of it shows, ~0.8px
  const { x, y, r } = S_POM;
  return `
<g transform="${SMALL_HAT_T}">
  <g fill="${INK}" stroke="${INK}" stroke-width="${sw}" stroke-linejoin="round">
    <g transform="${SMALL_SQUASH}"><path d="${S_CROWN}"/><path d="${S_CUFF}"/></g>
    <circle cx="${x}" cy="${y}" r="${r}"/>
  </g>
  <g transform="${SMALL_SQUASH}">
    <path d="${S_CROWN}" fill="${RED}"/>
    <path d="${S_FLOP}" fill="${RED_DEEP}"/>
    ${size > 16 ? `<path d="M-41 -12 C-40 -21 -32 -27 -18 -29" stroke="#ff8a8a" stroke-width="4.5" stroke-linecap="round" fill="none"/>` : ''}
    <path d="${S_CUFF}" fill="#fff"/>
    ${size > 16 ? `<path d="M-55 1.5 C-20 5.5 16 5.5 52 1.5 C52 4 50 7.5 46 8 C16 10.5 -16 10.5 -50 8 C-54 7.5 -56 4 -56 1.5 Z" fill="#cdd1e3"/>` : ''}
  </g>
  <circle cx="${x}" cy="${y}" r="${r}" fill="#fff"/>
  ${size > 16 ? `<path d="M${x - 9} ${y + 6} A${r} ${r} 0 0 0 ${x + 11} ${y - 4} A9 9 0 0 1 ${x - 9} ${y + 6} Z" fill="#cdd1e3"/>` : ''}
</g>`;
}

function scarfSmall(size) {
  const sw = size <= 16 ? 13 : 7;
  let stripes = '';
  if (size > 16) for (let x = -37; x < 45; x += 14) stripes += `<rect x="${x}" y="-13" width="7" height="26"/>`;
  return `
<g transform="${SMALL_SCARF_T}">
  <g fill="${INK}" stroke="${INK}" stroke-width="${sw}" stroke-linejoin="round">
    <path d="${BAND}"/><path d="${TAIL}"/>
  </g>
  <g clip-path="url(#tailClip)">
    <rect x="-24" y="0" width="22" height="22" fill="${RED_DEEP}"/>
    <rect x="-24" y="9" width="22" height="${size > 16 ? 4 : 0}" fill="#fff"/>
  </g>
  <g clip-path="url(#bandClip)">
    <rect x="-50" y="-13" width="100" height="26" fill="${RED}"/>
    <g fill="#fff">${stripes}</g>
    <rect x="-50" y="3.5" width="100" height="10" fill="#4a0010" opacity=".22"/>
  </g>
</g>`;
}

/* ---------------------------------------------------------------- compose */
function compose(size) {
  const level = size >= 128 ? 'full' : size >= 48 ? 'mid' : 'small';
  const small = level === 'small';
  const base = small ? readFileSync(join(ICONS, `icon${size}.png`)).toString('base64') : BASE;
  const baseT = small ? '' : BASE_T;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${size}" height="${size}" viewBox="0 0 128 128">
${defs(level)}
<image x="0" y="0" width="128" height="128" transform="${baseT}" preserveAspectRatio="none" href="data:image/png;base64,${base}"/>
${small ? scarfSmall(size) : scarfFull(level)}
<!-- cursor stays in front of the scarf -->
<g clip-path="url(#cursorClip)" transform="${baseT}">
  <image x="0" y="0" width="128" height="128" preserveAspectRatio="none" href="data:image/png;base64,${base}"/>
</g>
${small ? hatSmall(size) : hatFull(level)}
</svg>`;
}

const outputs = [
  [16, 'icon16.png'],
  [32, 'icon32.png'],
  [48, 'icon48.png'],
  [128, 'icon128.png'],
  [512, 'logo-512.png'],
];
for (const [size, name] of outputs) {
  const svg = compose(size);
  const png = new Resvg(svg, {
    fitTo: { mode: 'width', value: size },
    background: 'rgba(0,0,0,0)',
  }).render().asPng();
  const file = join(OUT, name);
  writeFileSync(file, png);
  if (process.argv.includes('--svg')) writeFileSync(file.replace(/\.png$/, '.debug.svg'), svg);
  console.log('wrote', file, `${png.length} bytes`);
}
