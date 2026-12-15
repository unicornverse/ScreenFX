/* ============================================================================
 * Screenick effect sticker generator
 * ----------------------------------------------------------------------------
 * Draws the vector "clay" effect stickers and writes 192x192 transparent PNGs
 * into icons/fx/, matching the soft 3D look of the existing stickers there.
 *
 *   npm install       (dev only: pulls @resvg/resvg-js)
 *   npm run icons:fx  (or: node tools/make-fx-stickers.mjs)
 *
 *   christmas.png   wrapped red gift box, gold ribbon and bow
 *   hair.png        a single curly dark hair on a pale rounded screen tile
 *   ghost.png       a soft white sheet ghost with a scalloped hem
 *
 * Clay softness comes from gradients plus blurred inner shading/highlights
 * clipped to each shape, and a blurred contact shadow under the object.
 * Only these stickers are generated here; the other icons/fx art is
 * hand-made raster and is left untouched.
 * ========================================================================== */
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const FX = join(dirname(fileURLToPath(import.meta.url)), '..', 'icons', 'fx');
const SIZE = 192;

const svg = body => `<svg xmlns="http://www.w3.org/2000/svg" width="${SIZE}" height="${SIZE}" viewBox="0 0 ${SIZE} ${SIZE}">
<defs>
  <filter id="b2" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2"/></filter>
  <filter id="b4" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="4"/></filter>
  <filter id="b6" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="6"/></filter>
</defs>
${body}
</svg>`;

/* Clay treatment for one shape: gradient fill, then (clipped to the shape) a
   blurred dark rim toward the bottom-right and a blurred light rim toward the
   top-left, which reads as a soft, puffy surface. */
let clipId = 0;
function clay(shape, fill, { dark = '#000', darkOp = 0.28, light = '#fff', lightOp = 0.55, w = 10 } = {}) {
  const id = `c${clipId++}`;
  return `
<clipPath id="${id}">${shape}</clipPath>
<g fill="${fill}">${shape}</g>
<g clip-path="url(#${id})">
  <g transform="translate(-${w * 0.5} -${w * 0.6})" fill="none" stroke="${dark}" stroke-width="${w * 1.6}" opacity="${darkOp}" filter="url(#b4)">${shape}</g>
  <g transform="translate(${w * 0.45} ${w * 0.5})" fill="none" stroke="${light}" stroke-width="${w * 1.2}" opacity="${lightOp}" filter="url(#b4)">${shape}</g>
</g>`;
}

/* ---------------------------------------------------------------- gift box */
function gift() {
  const box = '<rect x="36" y="88" width="120" height="78" rx="16"/>';
  const lid = '<rect x="27" y="68" width="138" height="32" rx="14"/>';
  const ribbonBox = '<rect x="84" y="96" width="24" height="70"/>';
  const ribbonLid = '<rect x="82" y="68" width="28" height="32" rx="3"/>';
  const loopL = '<path d="M96 66 C84 44 60 30 49 42 C40 52 50 68 70 70 C80 71 90 69 96 66 Z"/>';
  const loopR = '<path d="M96 66 C108 44 132 30 143 42 C152 52 142 68 122 70 C112 71 102 69 96 66 Z"/>';
  const knot = '<rect x="84" y="56" width="24" height="20" rx="9"/>';
  return `
<defs>
  <linearGradient id="red" x1="36" y1="0" x2="156" y2="0" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#ff5560"/><stop offset=".55" stop-color="#e3283a"/><stop offset="1" stop-color="#b3172a"/>
  </linearGradient>
  <linearGradient id="lid" x1="0" y1="68" x2="0" y2="100" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#ff6d76"/><stop offset="1" stop-color="#e0283a"/>
  </linearGradient>
  <linearGradient id="gold" x1="82" y1="0" x2="110" y2="0" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#ffe58a"/><stop offset=".5" stop-color="#ffc634"/><stop offset="1" stop-color="#e09a12"/>
  </linearGradient>
  <radialGradient id="bow" cx="80" cy="44" r="60" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#ffe892"/><stop offset=".6" stop-color="#ffc232"/><stop offset="1" stop-color="#d88f0e"/>
  </radialGradient>
</defs>
<!-- contact shadow -->
<ellipse cx="98" cy="168" rx="64" ry="9" fill="#2a0a10" opacity=".28" filter="url(#b4)"/>
<!-- box -->
${clay(box, 'url(#red)', { dark: '#5a0612', darkOp: 0.4, lightOp: 0.25, w: 12 })}
${clay(ribbonBox, 'url(#gold)', { dark: '#7a4a00', darkOp: 0.0, lightOp: 0.0, w: 6 })}
<!-- lid shadow on box -->
<g clip-path="url(#c0)"><rect x="30" y="92" width="132" height="12" rx="6" fill="#5a0612" opacity=".45" filter="url(#b4)"/></g>
<!-- lid -->
${clay(lid, 'url(#lid)', { dark: '#6a0715', darkOp: 0.32, lightOp: 0.5, w: 8 })}
${clay(ribbonLid, 'url(#gold)', { dark: '#7a4a00', darkOp: 0.25, lightOp: 0.3, w: 5 })}
<!-- bow shadow on lid -->
<ellipse cx="96" cy="74" rx="38" ry="6" fill="#5a0612" opacity=".35" filter="url(#b2)"/>
<!-- bow -->
${clay(loopL, 'url(#bow)', { dark: '#7a4300', darkOp: 0.35, lightOp: 0.6, w: 7 })}
${clay(loopR, 'url(#bow)', { dark: '#7a4300', darkOp: 0.35, lightOp: 0.6, w: 7 })}
<path d="M88 64 C78 54 66 48 60 52 C66 58 76 63 88 66 Z" fill="#b8740a" opacity=".55" filter="url(#b2)"/>
<path d="M104 64 C114 54 126 48 132 52 C126 58 116 63 104 66 Z" fill="#b8740a" opacity=".55" filter="url(#b2)"/>
${clay(knot, 'url(#gold)', { dark: '#7a4300', darkOp: 0.35, lightOp: 0.6, w: 5 })}
<!-- glossy highlights -->
<ellipse cx="54" cy="76" rx="14" ry="4" fill="#fff" opacity=".55" filter="url(#b2)"/>
<ellipse cx="50" cy="112" rx="5" ry="14" fill="#fff" opacity=".28" filter="url(#b2)"/>
<ellipse cx="64" cy="44" rx="6" ry="3.5" fill="#fff" opacity=".7" filter="url(#b2)" transform="rotate(-25 64 44)"/>
<ellipse cx="91" cy="61" rx="4" ry="2.5" fill="#fff" opacity=".75" filter="url(#b2)"/>
<!-- sparkles -->
${sparkle(160, 40, 9, '#ffd84a')}
${sparkle(30, 46, 6, '#ffffff')}
${sparkle(172, 104, 5, '#ffffff')}`;
}

function sparkle(cx, cy, r, color) {
  const q = r * 0.22;
  return `<path d="M${cx} ${cy - r} Q${cx + q} ${cy - q} ${cx + r} ${cy} Q${cx + q} ${cy + q} ${cx} ${cy + r} Q${cx - q} ${cy + q} ${cx - r} ${cy} Q${cx - q} ${cy - q} ${cx} ${cy - r} Z" fill="${color}" stroke="${color}" stroke-width="1" stroke-linejoin="round"/>`;
}

/* ----------------------------------------------------------- hair on tile */
function hair() {
  /* Tile: pale slab with a thicker underside so it reads as a 3D clay tile. */
  const tile = '<rect x="26" y="24" width="140" height="136" rx="32"/>';
  const base = '<rect x="26" y="34" width="140" height="136" rx="32"/>';
  const screen = '<rect x="40" y="38" width="112" height="106" rx="22"/>';
  /* One curly strand: a lazy S with two loose loops, ending in a tight curl. */
  const strand =
    'M44 132 C60 140 78 130 78 113 C78 98 60 96 58 109 C56 122 74 128 88 117 ' +
    'C102 106 98 86 113 77 C128 68 143 80 138 95 C133 108 115 105 118 91 ' +
    'C121 78 136 62 150 55';
  return `
<defs>
  <linearGradient id="tile" x1="0" y1="24" x2="0" y2="160" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e6ecf6"/>
  </linearGradient>
  <linearGradient id="base" x1="0" y1="100" x2="0" y2="170" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#c6d1e2"/><stop offset="1" stop-color="#a9b6cc"/>
  </linearGradient>
  <linearGradient id="screen" x1="40" y1="38" x2="152" y2="144" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#f7faff"/><stop offset="1" stop-color="#e3eaf6"/>
  </linearGradient>
  <linearGradient id="strand" x1="46" y1="128" x2="144" y2="62" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#3a2a22"/><stop offset=".5" stop-color="#241812"/><stop offset="1" stop-color="#3d2c22"/>
  </linearGradient>
</defs>
<!-- contact shadow -->
<ellipse cx="98" cy="172" rx="66" ry="8" fill="#1e2a44" opacity=".25" filter="url(#b4)"/>
<!-- tile underside + face -->
<g fill="url(#base)">${base}</g>
${clay(tile, 'url(#tile)', { dark: '#5b6f93', darkOp: 0.22, lightOp: 0.9, w: 10 })}
<!-- recessed screen -->
${clay(screen, 'url(#screen)', { dark: '#ffffff', darkOp: 0.0, light: '#7d8fb0', lightOp: 0.0, w: 6 })}
<g transform="translate(2 3)" fill="none" stroke="#8a9bbb" stroke-width="5" opacity=".28" filter="url(#b2)"><g>${screen}</g></g>
<!-- tile gloss -->
<path d="M48 34 C80 30 120 30 146 34" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".9" filter="url(#b2)"/>
<!-- hair shadow on screen -->
<path d="${strand}" transform="translate(3 5)" fill="none" stroke="#3a4a6a" stroke-width="9" stroke-linecap="round" opacity=".3" filter="url(#b2)"/>
<!-- hair strand -->
<path d="${strand}" fill="none" stroke="url(#strand)" stroke-width="8.5" stroke-linecap="round" stroke-linejoin="round"/>
<path d="${strand}" transform="translate(-1 -1.2)" fill="none" stroke="#a88672" stroke-width="2" stroke-linecap="round" opacity=".55"/>
<!-- tapered root bulb -->
<ellipse cx="44" cy="132" rx="5.6" ry="5" fill="#2a1c15"/>`;
}

/* ------------------------------------------------------------ sheet ghost */
function ghost() {
  /* A soft white sheet ghost, leaning a little, with a scalloped hem and two
     stubby arms. Cute on purpose: the effect is the scary part. */
  const body = 'M44 104 C44 58 66 30 98 30 C130 30 152 58 152 104 L152 150 ' +
    'C147 163 135 166 127 156 C121 148 111 148 105 158 C99 167 87 167 81 158 ' +
    'C75 148 65 148 59 157 C52 166 42 162 44 148 Z';
  const armL = '<path d="M47 102 C34 96 22 104 25 114 C28 122 40 120 48 114 Z"/>';
  const armR = '<path d="M149 98 C162 90 175 96 173 106 C171 115 159 115 150 110 Z"/>';
  return `
<defs>
  <linearGradient id="sheet" x1="0" y1="30" x2="0" y2="166" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#f1f3fb"/><stop offset="1" stop-color="#d9def0"/>
  </linearGradient>
  <radialGradient id="eye" cx="0" cy="0" r="1" gradientUnits="objectBoundingBox">
    <stop offset="0" stop-color="#3b3456"/><stop offset="1" stop-color="#231d38"/>
  </radialGradient>
</defs>
<!-- floating shadow: small and soft, it hovers -->
<ellipse cx="98" cy="181" rx="46" ry="6" fill="#2a2f4a" opacity=".22" filter="url(#b4)"/>
<g transform="rotate(-6 98 104)">
  ${clay(armL, 'url(#sheet)', { dark: '#5b6290', darkOp: 0.3, lightOp: 0.8, w: 5 })}
  ${clay(armR, 'url(#sheet)', { dark: '#5b6290', darkOp: 0.3, lightOp: 0.8, w: 5 })}
  ${clay(`<path d="${body}"/>`, 'url(#sheet)', { dark: '#4f5788', darkOp: 0.34, lightOp: 0.9, w: 12 })}
  <!-- eyes and an "oh" mouth -->
  <ellipse cx="80" cy="88" rx="8.5" ry="12" fill="url(#eye)"/>
  <ellipse cx="114" cy="88" rx="8.5" ry="12" fill="url(#eye)"/>
  <ellipse cx="77.5" cy="83" rx="3" ry="3.6" fill="#fff" opacity=".9"/>
  <ellipse cx="111.5" cy="83" rx="3" ry="3.6" fill="#fff" opacity=".9"/>
  <ellipse cx="97" cy="117" rx="7" ry="9" fill="#2c2545"/>
  <ellipse cx="97" cy="121" rx="4" ry="3" fill="#e86f8f" opacity=".7"/>
  <!-- blush -->
  <ellipse cx="65" cy="106" rx="9" ry="5" fill="#ff9fb8" opacity=".45" filter="url(#b2)"/>
  <ellipse cx="129" cy="106" rx="9" ry="5" fill="#ff9fb8" opacity=".45" filter="url(#b2)"/>
  <!-- gloss on the crown -->
  <ellipse cx="78" cy="50" rx="16" ry="7" fill="#fff" opacity=".85" filter="url(#b2)" transform="rotate(-24 78 50)"/>
</g>
${sparkle(158, 40, 8, '#c9d4ff')}
${sparkle(32, 54, 5.5, '#ffffff')}`;
}

for (const [name, body] of [['christmas', gift()], ['hair', hair()], ['ghost', ghost()]]) {
  const png = new Resvg(svg(body), { background: 'rgba(0,0,0,0)' }).render().asPng();
  const file = join(FX, `${name}.png`);
  writeFileSync(file, png);
  console.log('wrote', file, `${png.length} bytes`);
}
