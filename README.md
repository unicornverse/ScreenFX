# Screenick

A "click when bored" Chrome extension. Hit the toolbar icon, pick one of sixteen effects, and
a full-screen animation plays over whatever tab you're on, then cleans itself up. You
choose how long it lasts, and you can book one in advance so it ambushes you at 4pm on a
Tuesday.

Manifest V3. No build step, no runtime dependencies, no remote assets — every effect is
plain CSS, SVG, canvas and vanilla JS.

## Install (load unpacked)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder.
4. Pin Screenick to the toolbar, open any normal web page, and click the icon.

Reload the extension from `chrome://extensions` after editing any file.

Chrome blocks script injection on its own pages, so nothing will fire on `chrome://`
URLs, the Chrome Web Store, other extensions' pages, or the built-in PDF viewer. The
popup says so under the grid instead of failing silently.

## The effects

| Key | Effect | What happens to the real page |
|-----|--------|-------------------------------|
| 1 | Christmas | Dusk falls, a string of lights drops in along the top, snow falls and settles, and presents pile up in the bottom corners. Click one and something pops out. Santa may fly past |
| 2 | Black hole | Schwarzschild lensing of the page (Einstein ring, shadow), a Doppler-beamed accretion disk, then a sink-vortex that spaghettifies and swallows the page before it evaporates |
| 3 | Snap | A golden glove rises and snaps its fingers. The page is cut into ~180k cells that crumble along a noisy front, char to ash, and blow away as GPU particles with wind drag, buoyancy and turbulence. Then the dust blows back in and the page reassembles |
| 4 | Prison bars | Rusted, brushed-steel bars (Fresnel metal shading) drop under gravity and bounce. They cast shadows and ambient occlusion onto the page and reflect it in their rims |
| 5 | Screen crack | The fracture is rasterised once, then the page is refracted across each crack with chromatic dispersion and glints. LCD ink, driver lines and mura sit underneath |
| 6 | Glitch | The page snapshot is re-encoded like a failing video decoder: 8×8 DCT block quantisation, datamosh along motion vectors, chroma bleed, sync tearing, a vertical roll |
| 7 | Confetti | Andersen–Pesavento–Wang falling-plate aerodynamics (flutter and tumble). Paper lands and piles on the top edges of the page's own elements, then a gust clears it |
| 8 | Fireworks | The page is relit for night. Each burst is a point light that illuminates the page; stars follow drag ballistics |
| 9 | Bug invasion | Ladybirds, beetles and ants walk with a real tripod gait and follow the page's element edges. Ants follow a pheromone trail; bugs flee the pointer and squash on click |
| 0 | Web slinger | An original masked hero swings across the page without ever stopping: lines fixed under the page's own header bar, mid-air catches, flips and dives, turns at the edges, then swings off screen |
| - | Web shooter | Click anything on the page: a glob of web fluid bursts into a splat on that element, wraps its corners, then the cord is cut at the wrist and dangles |
| = | Underwater | Snell refraction through dispersive waves, caustics, Beer–Lambert (Jerlov) absorption, a rising waterline with a meniscus, and lensing bubbles. Fish swim inside the water and catch the caustics; your pointer stirs ripples and scatters them. The water drains by Torricelli's law |
| – | Deep freeze | Dendritic frost grows over the glass and refracts and scatters the page, so it reads on white and black alike. Snow settles on elements; wipe it with the pointer; the thaw leaves drips |
| – | Thunderstorm | Raindrops on the glass act as lenses onto the page under an overcast relight. Stepped-leader lightning lights up the actual page |
| – | Stray hair | One short hair (now and then two) lies flat on the glass. It ignores the pointer completely, so it reads as a real hair on the screen |
| – | Ghost | A sudden jumpscare with no warning. The page stays completely normal for a short random wait, then most runs cut to her running down a dark corridor in stutter-steps and lunging at the lens, and the rest cut straight to her face. Then black, and the page is back |

Keys work while the popup is open. Effects past the twelfth have no key.

**Surprise me** (or **R** in the popup, or the keyboard shortcut) plays a random effect.
The settings page lets you switch effects out of that mix and preview any of them.

Every overlay has a dismiss button in the top-right whose ring counts the remaining time
down, and **Esc** ends an effect early.

## Sound

Most effects have sound, on by default. The speaker button in the popup (or **M**) turns it
off, and the choice is saved in `chrome.storage.sync`.

There are no audio files. `sounds.js` synthesises every sound with Web Audio, with fresh
random variation on each play. An `AudioContext` inside the page would stay suspended until
the page is clicked, so sound plays in an offscreen document instead: an effect calls
`ctx.sound(name, opts)`, the runtime messages `background.js`, and that creates
`offscreen.html` on demand and forwards the request. Sounds stop when the overlay does.

## Holiday icon

From 1 December to 6 January the toolbar icon wears a Santa hat (`icons/holiday/`).
`background.js` picks the icon each time the service worker starts.

## Time on screen

The popup's segmented control sets how long an effect stays up: **3s / 6s / 12s / 30s**.
It is stored in `chrome.storage.sync`, so it follows your Chrome profile.

Longer does not mean slower. Each effect plays its intro at natural speed, sits in a
**hold** phase for the remaining budget, then plays its outro — a slam is a slam whether
you asked for 3 seconds or 30. When intro + outro do not fit the budget, they compress
proportionally (`ctx.fit`) instead of overrunning. **Every effect ends exactly on the chosen
duration**, and the countdown ring drains over the effect's real reported length.

One deliberate exception in character, not in length: **Glitch caps its strobing at 3
cycles (~4.7s)**, then settles into a non-strobing dead-signal wash for the rest. A
30-second strobe is a photosensitivity hazard. Thunderstorm likewise keeps its sky flash
well under full white, at most twice per strike, strikes ~1.8s+ apart.

Under `prefers-reduced-motion: reduce` camera shakes are dropped, Glitch becomes a soft
wash, the web slinger skips his somersault, the underwater pointer stops making ripples, the cracked panel stops flickering, Thunderstorm
loses its flash and flicker, Ghost cuts straight to the face with no rush, lunge, shake or dropped frames, and particle counts drop across the canvas effects.

## Where the effects get their behaviour

All sixteen are built on measured physics or on reference photography rather than on
hand-tuned keyframes, because the details that make something read as real are exactly the
ones intuition gets wrong:

- **Web slinger** is one live simulation that never pauses: a point mass on an
  inextensible line at a fixed 240 Hz, g scaled so the figure is 1.8 m tall. A small
  controller plays the swinger. He releases 35–50° past vertical on the upswing and fires the
  next line just after the apex, placed so the arc bottoms out in the lower part of the
  screen and its far end stays on screen. The catch keeps his speed, a boost through the
  bottom of each arc keeps it lively, and gravity is lighter on the way up than on the way
  down so he never floats. He turns round in the air when the next jump would leave the
  screen, throws a tuck somersault or a dive on roughly one jump in three, and swings off
  screen when the time runs out. The body never jumps between poses: its angle follows a
  critically damped spring, and every pose parameter eases toward its target. Lines he lets
  go of stay pinned and fall slack as verlet ropes. The hero, his suit and the icon are an
  original design (graphite, teal visor, orange gloves and boots), shared with Web shooter.
- **Web shooter** fires a glob that trails a cord of twisted fibres. Each splat is rendered
  once, with its soft shadow baked in, then only blitted: a lumpy glob in the middle, cords
  that curve, taper and fork, and sagging cross-links at irregular radii. Silk is white on
  every page and reads on white through its shadow and a faint grey rim.
- **Underwater** sells depth through parallax rather than through blue. Three layers: the far
  one small, low-resolution (so it is soft), more hazed and more refracted; the near one
  large and sharp. All three are composited inside the water shader, so caustics play over
  the fish and fish cast soft shadows on the page. Tail beat scales with fish size, which
  is most of what separates a shoal from a set of clones. The shader runs at a capped pixel
  budget that a governor lowers further if frames run long; no canvas filters are used.
- **Screen crack** is two damaged layers, and the second is the one people actually name. The
  glass: a fracture is a sub-micron air gap, so it is an optical element, not a pen stroke —
  silver and bright on a dark page, mid-grey with a specular flank on a bright one, alpha
  wandering along its length, tapering where it arrests. Radials form first and all launch at
  once; concentric cracks form on the rebound as straight chords between adjacent radials, so
  the result is a mesh of panes whose size grows with distance from a pulverised core. The
  panel: liquid crystal bled out of ruptured cells as an opaque amoeba with a violet and amber
  fringe, driver damage as hard saturated bands that ignore the crack geometry entirely,
  pressure mura, backlight blowout, and an irregular flicker. Modern panels are laminated to
  the cover glass with about 0.2mm of adhesive, so the fragments cannot move — offsetting
  shards of content reads as a broken mirror, not a broken phone, and this deliberately
  does not do it.

## Schedules

Open the popup's **Schedules** row, or its settings button (or right-click the icon →
Options). Pick an
effect — including *Random effect* — a time, and which days it repeats on. At that time,
the effect plays on whichever tab you happen to be looking at.

Schedules are `chrome.alarms`, one per entry, each firing once and then scheduling its
own successor (a repeating alarm cannot express "09:30 on Mon/Wed/Fri"). They are
rebuilt from storage on install, on browser start, and whenever the schedule list
changes — including a change synced from another machine. Nothing fires while Chrome is
closed.

### Why scheduling asks for an extra permission

By default Screenick requests only `activeTab` — access to one tab, granted because you
clicked the toolbar icon, expiring when you navigate away. There is no install-time
"read and change all your data on all websites" warning.

A scheduled effect fires when you are not clicking anything, so `activeTab` cannot cover
it. `<all_urls>` is therefore declared as an **optional** host permission and requested
from the options page only when you turn scheduling on — and revocable from the same
button. The extension never reads page content and nothing leaves your browser.

The keyboard shortcut is the exception: a `commands` shortcut *is* a direct user gesture,
so it works on `activeTab` alone with no extra permission. It is unassigned by default —
assign it from the options page, which links to `chrome://extensions/shortcuts`.

## Files

```
manifest.json          MV3 manifest — activeTab, scripting, storage, alarms, offscreen
                       + optional_host_permissions: <all_urls>
background.js          service worker: alarms, keyboard shortcut, permission flow, holiday icon,
                       sound routing
sounds.js              every sound, synthesised with Web Audio
offscreen.html/.js     the offscreen document that plays them
content.js             the injected core: overlay lifecycle, timing, kit helpers,
                       WebGL (gl + GLSL_LIB), lockScroll, blocks, play()
fx/*.js                one module per effect, registered into the core
fx/ghost/*.webp        the Ghost effect's images (built by tools/make-ghost-assets.py)
theme.css              design system: font, pastel/ink colour, spring easings, type roles,
                       and the shared primitives (grouped list, segmented control,
                       switch, buttons)
effects.js             the effect catalogue (ids, labels, blurbs, key order) shared by
                       popup and settings
popup.html/.css/.js    the toolbar popup: featured effect, effect list, Surprise me, duration, keys
options.html/.css/.js  full-tab settings: schedules, effect gallery, defaults, theme
icons/brand.svg        brand mark master; icon16/32/48/128.png are rendered from it
fonts/                 Plus Jakarta Sans (variable, latin) and its SIL OFL licence
icons/fx/<id>.png      clay sticker icon per effect (192px), plus random, schedule,
                       settings; snap-frame-1..3.webp are the three frames of the snapping hand
icons/holiday/         the Santa-hat toolbar icon (npm run icons:holiday)
store/                 Web Store listing text, privacy policy, images and the release zip
tools/pack.ps1         builds store/screenick-<version>.zip (npm run pack)
tools/make-icons.mjs   regenerates the PNGs (npm install && npm run icons)
```

There is no `effects.css`: each effect emits its own CSS at runtime through the `css()`
callback it is handed, into a `<style>` tag that lives inside the overlay. When the
overlay is removed the styles go with it, so nothing can leak into the host page. Every
selector is scoped under `#__screenick_root`.

## Design

`theme.css` carries the whole system; `popup.css` and `options.css` add layout and
nothing else.

**Colour** is OKLCH, one meaning per colour. The neutrals are a single hue at near-zero
chroma, so the ramp has no hue drift across steps or between themes. Colour is not
decoration: the accent marks a selected state and exactly one primary action per view,
red means destructive and nothing else, and everything else is neutral. `--accent` and
`--accent-fill` are separate tokens because the bright tint that reads well as text on a
dark surface is too light to carry white text as a button. Every foreground/background
pair was measured in both appearances and clears WCAG AA.

**Motion** is springs, not durations. The easings are real critically-damped springs
sampled into CSS `linear()`, parameterised the way Apple parameterises them — a damping
ratio and a response time. Damping 1.0 (no overshoot) is the default for everything;
bounce is reserved for motion that followed a physical gesture, of which this interface
has none. Press feedback lands on pointer-down at 110ms, which is the only timing allowed
to be faster than the springs.

**Type** is the platform font with size-specific tracking: negative on the large title,
near zero on body, positive on small caps. Times use tabular figures so a row never
shifts as the clock changes.

**Surfaces** carry no shadows. The only two in the system are the segmented-control thumb,
which has to read as lifted, and the floating toast. Everything else separates with a
hairline or a fill step. The one translucent material is the dismiss control on the
overlay, because that is the only surface with live page content moving underneath it.

`prefers-reduced-motion`, `prefers-reduced-transparency` and `prefers-contrast: more` are
all honoured.

## How it works

**Acting on the real page.** Before an effect plays, the caller (popup, keyboard
shortcut or schedule) takes a screenshot of the visible tab with
`chrome.tabs.captureVisibleTab`. That is allowed by the same `activeTab` grant the
click already gave, or by the optional schedule permission, so it adds no install
warning. The screenshot goes into `play()` as `opts.snapshot`. Effects render it through
WebGL shaders (`kit.gl()`), so they bend, refract, relight, corrupt or swallow the
site's own pixels without touching a single node of the host page. While an effect
redraws the page, scrolling is locked so the image stays lined up with what is
underneath. Every effect also has a fallback for when there is no snapshot or no WebGL.
The settings-page preview is the common case: Chrome won't let an extension screenshot
its own page without that grant.

**Injection.** `sfxPlayInTab()` in `effects.js` runs the whole sequence. It injects
`SFX_FILES` (the `content.js` core, then every `fx/*.js` module, each registering itself),
stops any live effect, captures the tab, then calls
`window.__screenick.play(name, { duration, pool, snapshot })`. `play()` is async and
resolves to whether the effect started. The core guards against double-definition by
`RUNTIME` version, so a newer build replaces an older one in a tab that is already open.

`play()` tears down any live overlay before mounting a new one, so effects can never
stack. The overlay is a single `position: fixed` element at `z-index: 2147483600`
with `pointer-events: none`. Clicks pass straight through to the page; only the
dismiss button, and effects that are interactive on purpose, opt back in. Teardown is
scheduled from the duration the effect returns, with the requested duration + 2.5s as a
backstop.

The service worker keeps no state in variables — Chrome tears it down after ~30s idle, so
every handler reads `chrome.storage` fresh and every listener is registered synchronously
at the top level.

Screen crack samples the page's background luminance and picks its line colour from it, so
it stays legible on light and dark pages alike. The web effects keep their silk white and
rely on a cast shadow and a faint grey rim to read on white pages.

## Adding an effect

1. Create `fx/<id>.js`. Copy the opening lines of an existing module to get the helpers from
   `window.__screenick.kit`, then write the effect:

```js
function myEffect(stage, css, ctx) {
  const f = ctx.fit(400, 400, 300);           // {intro, outro, hold, k}
  const total = f.intro + f.hold + f.outro;   // always === ctx.duration

  css(`${R} .sfx-thing{position:absolute;inset:0;background:rgba(220,242,75,.2);}`);
  const thing = div('sfx-thing');
  breathe(thing, total, f.intro, f.outro);    // fade in at the start, out at the end
  stage.appendChild(thing);

  return total;                               // the ring drains over this; teardown after
}
```

   `stage` is an empty full-viewport div you own. `css(text)` appends scoped CSS that is
   discarded with the overlay. `ctx` gives you:

   | | |
   |---|---|
   | `ctx.duration` | what the user asked for, in ms |
   | `ctx.reduced` | true under `prefers-reduced-motion` |
   | `ctx.fit(intro, outro, min)` | `{intro, outro, hold, k}` that sum to exactly `duration`; `k` < 1 when intro/outro had to compress |
   | `ctx.hold(intro, outro, min)` | just the `hold` from `fit()` |
   | `ctx.sound(name, opts)` | plays a sound from `sounds.js`; returns a handle with `stop(fadeMs)`. Silent when sound is off |

   Helpers in scope: `canvasLayer(stage)` (DPR-aware full-viewport 2D canvas),
   `loop(step)` (rAF tied to the overlay's lifetime), `later(fn, ms)`,
   `listen(target, type, fn)` (host-page listeners removed on teardown), `envelope()`.

   Prefix every selector with `${R}`, animate only `transform` / `opacity` / `filter`, and
   keep `linear` for genuinely constant motion only.

2. End the module with `sfx.register('<id>', myEffect)`, add the file to `SFX_FILES` in
   `effects.js`, and bump `RUNTIME` in `content.js`.

3. Add the id to `$fxIcons` in `tools/pack.ps1`, and add `{ id, tint, label, blurb }` to `SFX_EFFECTS` in `effects.js` (`tint` is the
   effect's pastel card colour), and a 192×192 transparent
   clay-style icon at `icons/fx/<id>.png` to match the others. Popup tiles, keys, settings
   gallery and schedule picker all follow from that.

## Regenerating the icons

```
npm install
npm run icons
```

`tools/make-icons.mjs` rasterizes `icons/brand.svg` with resvg (a dev-only dependency;
the extension itself loads nothing from `node_modules`). 16 and 32px use a simplified
mark with heavier strokes so it stays crisp in the toolbar.

## Releasing

1. Bump `version` in `manifest.json` and `package.json`. The Web Store refuses a version it
   has already seen.
2. Run `npm run pack`. It writes `store/screenick-<version>.zip` with only the runtime files.
3. Upload the zip and copy the fields from `store/LISTING.md`.

`npm run store` rebuilds the regular store images and `npm run store:xmas` the Christmas set.
