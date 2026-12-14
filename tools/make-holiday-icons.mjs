/* ============================================================================
 * Screenick holiday icon generator
 * ----------------------------------------------------------------------------
 * Puts a vector Santa hat on the existing logo PNGs (icons/icon{16,32,48,128})
 * and writes icons/holiday/icon{16,32,48,128}.png at the same canvas sizes.
 *
 *   npm install            (dev only: pulls @resvg/resvg-js)
 *   npm run icons:holiday  (or: node tools/make-holiday-icons.mjs [--svg])
 *
 * Every size is composed in the same 128-unit viewBox: the size-specific PNG
 * is stretched over the full viewBox (so it maps back 1:1 when rasterized at
 * its native size) and the hat is drawn on top. --svg also dumps the composed
 * SVGs next to the PNGs for debugging.
 *
 *   16, 32   simplified hat: bold outline, flat two-tone red, plain rounded
 *            trim, oversized pom-pom, no fur bumps or soft highlights
 *   48, 128  full hat: shading gradient, highlight, bumpy fur trim, pom shading
 *
 * The logo is nearly full-bleed (alpha bounds 4..123 x 9..118 at 128px) and
 * the window is tilted about -9deg with its top-left corner near (10,22), so
 * there is little room above it. The hat is therefore a low, wide slouch: the
 * fur trim lies along the top-left of the title bar (covering the traffic
 * light dots) and the tip flops right so the pom rests on the bar.
 * ========================================================================== */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const ICONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'icons');
const OUT = join(ICONS, 'holiday');
mkdirSync(OUT, { recursive: true });

const INK = '#1c2033'; // matches the logo's navy outline

/* Hat in local coordinates: trim centred on the origin, opening facing down.
   The crown rises left of centre, then slouches right and droops to the pom. */
const BODY =
  'M-31 -2 C-31 -19 -19 -31 0 -32 C21 -33 44 -28 55 -12 ' +
  'C59 -6 60 -1 59 1 C53 -6 46 -10 33 -10 ' +
  'C28 -8 27 -4 29 -2 Z';
/* Shadow where the drooping tip folds over the crown. */
const FOLD = 'M33 -10 C46 -10 53 -6 59 1 C50 -4 40 -5 29 -4 C28 -7 30 -9 33 -10 Z';
const POM = [59, 1];

/* Bumpy fur band: a row of overlapping puffs plus a filler rect. */
function furPuffs(n, x0, x1, r, jitter = 0) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const x = x0 + ((x1 - x0) * i) / (n - 1);
    const y = (i % 2 ? 1 : -1) * jitter;
    out.push(`<circle cx="${x.toFixed(2)}" cy="${y.toFixed(2)}" r="${r}"/>`);
  }
  return out.join('');
}

function fullHat() {
  const band = `<rect x="-34" y="-6.5" width="68" height="13" rx="6.5"/>${furPuffs(8, -33, 33, 7.4, 0.9)}`;
  return `
<defs>
  <linearGradient id="red" x1="-20" y1="-32" x2="30" y2="0" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#ff5d5d"/><stop offset=".55" stop-color="#e5232f"/><stop offset="1" stop-color="#a80f1d"/>
  </linearGradient>
  <radialGradient id="fur" cx="-8" cy="-9" r="40" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#ffffff"/><stop offset=".7" stop-color="#f3f5fa"/><stop offset="1" stop-color="#cdd6e5"/>
  </radialGradient>
  <radialGradient id="pom" cx="-2.5" cy="-3" r="10" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#ffffff"/><stop offset=".65" stop-color="#f1f4fa"/><stop offset="1" stop-color="#c9d3e3"/>
  </radialGradient>
  <filter id="soft" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.6"/></filter>
  <filter id="drop" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="1.8"/></filter>
  <clipPath id="bodyClip"><path d="${BODY}"/></clipPath>
</defs>
<!-- soft contact shadow on the window -->
<g transform="translate(1.5 3)" opacity=".35" filter="url(#drop)" fill="#000">
  <path d="${BODY}"/><g>${band}</g><circle cx="${POM[0]}" cy="${POM[1]}" r="9"/>
</g>
<!-- body: outline pass, fill, then clipped shading -->
<path d="${BODY}" fill="${INK}" stroke="${INK}" stroke-width="6" stroke-linejoin="round"/>
<path d="${BODY}" fill="url(#red)"/>
<g clip-path="url(#bodyClip)">
  <path d="${FOLD}" fill="#6e0812" opacity=".6" filter="url(#soft)"/>
  <path d="M-22 -7 C-20 -18 -11 -25 2 -26" fill="none" stroke="#ffb8b8" stroke-width="4.5" stroke-linecap="round" opacity=".6" filter="url(#soft)"/>
  <path d="M-28 -3 C-10 -9 12 -9 30 -3" fill="none" stroke="#6e0812" stroke-width="7" opacity=".45" filter="url(#soft)"/>
</g>
<!-- fur trim: outline pass then fill pass -->
<g fill="${INK}" stroke="${INK}" stroke-width="6">${band}</g>
<g fill="url(#fur)">${band}</g>
<path d="M-29 -4.5 C-16 -8 8 -8.5 28 -5" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" opacity=".9"/>
<!-- pom-pom -->
<g transform="translate(${POM[0]} ${POM[1]})">
  <circle r="9.2" fill="${INK}" stroke="${INK}" stroke-width="6"/>
  <g fill="url(#pom)">
    <circle r="8.6"/>
    ${[0, 60, 120, 180, 240, 300].map(a => {
      const r = (a * Math.PI) / 180;
      return `<circle cx="${(Math.cos(r) * 5.4).toFixed(2)}" cy="${(Math.sin(r) * 5.4).toFixed(2)}" r="4.4"/>`;
    }).join('')}
  </g>
  <circle cx="-3" cy="-3.4" r="2.6" fill="#fff"/>
</g>`;
}

function smallHat() {
  /* Bolder, simpler silhouette for the toolbar sizes. */
  const band = '<rect x="-35" y="-8" width="70" height="16" rx="8"/>';
  return `
<path d="${BODY}" fill="${INK}" stroke="${INK}" stroke-width="12" stroke-linejoin="round"/>
<g fill="${INK}" stroke="${INK}" stroke-width="12">${band}<circle cx="${POM[0]}" cy="${POM[1]}" r="13"/></g>
<path d="${BODY}" fill="#ec2630"/>
<path d="${FOLD}" fill="#a50f1c"/>
<g fill="#ffffff">${band}</g>
<circle cx="${POM[0]}" cy="${POM[1]}" r="13" fill="#ffffff"/>`;
}

/* Placement per variant (in the 128 viewBox). */
const PLACE = {
  full: 'translate(38 33) rotate(-10) scale(.82)',
  small: 'translate(38 33) rotate(-10) scale(.82)',
};

function compose(size) {
  const png = readFileSync(join(ICONS, `icon${size}.png`)).toString('base64');
  const small = size <= 32;
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="128" height="128" viewBox="0 0 128 128">
<image x="0" y="0" width="128" height="128" preserveAspectRatio="none" xlink:href="data:image/png;base64,${png}"/>
<g transform="${small ? PLACE.small : PLACE.full}">${small ? smallHat() : fullHat()}</g>
</svg>`;
}

for (const size of [16, 32, 48, 128]) {
  const svg = compose(size);
  const png = new Resvg(svg, {
    fitTo: { mode: 'width', value: size },
    background: 'rgba(0,0,0,0)',
  }).render().asPng();
  const file = join(OUT, `icon${size}.png`);
  writeFileSync(file, png);
  if (process.argv.includes('--svg')) writeFileSync(file.replace(/\.png$/, '.debug.svg'), svg);
  console.log('wrote', file, `${png.length} bytes`);
}
