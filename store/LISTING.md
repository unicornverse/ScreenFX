# Screenick — Chrome Web Store submission sheet

Copy each block into the matching field of the Developer Dashboard.
Images for every slot are in this folder (see "Graphic assets" at the bottom).

---

## Package tab (read-only, comes from `manifest.json`)

| Field | Value | Limit |
|---|---|---|
| Name | `Screenick` | — |
| Summary (manifest `description`) | `Click when bored. Sixteen full-screen visual pranks for whatever tab you are on, on demand or on a timer.` | 132 chars (this is 105) |
| Version | `2.1.1` | must go up on every upload |

---

## Store listing tab

### Category

**Just for Fun**

### Language

**English**

### Description

```
Screenick turns whatever tab you're on into a two-second prank. Click the toolbar icon, pick an effect, and a full-screen animation plays over the real page, then cleans itself up. Nothing on the page is changed.

SIXTEEN EFFECTS
• Christmas: snow, twinkling lights and gifts to pop open. Santa may fly by.
• Black hole: bends the page around it, then swallows it whole.
• Snap: one snap, and the page crumbles to dust and blows away.
• Prison bars: rusted steel bars slam down and cast shadows on the page.
• Screen crack: the glass shatters and bends the page through every crack.
• Glitch: the page corrupts like a failing video signal.
• Confetti: paper flutters down and piles up on the page's own edges.
• Fireworks: night falls and every burst lights up the page.
• Bug invasion: ladybirds and ants explore the layout. Click one to squash it.
• Web slinger: a masked hero swings across the page and never stops.
• Web shooter: click anything on the page to web it.
• Underwater: water rises and the page wobbles under caustics and fish.
• Deep freeze: frost grows over the glass and blurs the page behind it.
• Thunderstorm: rain runs down the glass and lightning lights the page.
• Stray hair: a hair lands on the screen. Good luck brushing it off.
• Ghost: something is watching. Then it isn't. (A sudden, loud jumpscare.)

Or hit Surprise me for a random one.

WITH SOUND
Most effects come with sound, from cracking glass to rolling thunder. One click on the speaker button, or the M key, mutes them.

YOU CHOOSE HOW LONG
Effects last 3, 6, 12 or 30 seconds. Each one plays its intro at full speed, holds, and finishes exactly on time. A countdown ring on the close button shows what's left, and Esc ends any effect early.

BOOK ONE FOR LATER
Schedules play an effect at a time and on the days you pick, on whichever tab you're looking at. Friday at 4 PM, every weekday at 9:30, whatever helps.

KEYBOARD FRIENDLY
Number keys 1 to = play the first twelve effects straight from the popup, R plays a random one, and you can assign a Chrome shortcut that plays Surprise me without opening the popup.

PRIVATE BY DESIGN
• No accounts, no analytics, no network requests. Screenick never sends anything anywhere.
• Effects read a screenshot of the visible tab so they can bend and relight it. That image stays in your browser's memory and is discarded when the effect ends.
• By default Screenick only touches the one tab you clicked it on. Schedules need broader tab access because they fire without a click, so that permission is optional, asked for only when you turn schedules on, and can be switched off from the same place.

ACCESSIBLE
Respects reduced motion (no camera shake, softer glitch, fewer particles, no lightning flash), reduced transparency and high-contrast settings. Glitch caps its strobing at three short cycles and Thunderstorm keeps its flashes well below full white.

Screenick can't run on Chrome's own pages (chrome://, the Chrome Web Store, other extensions, the built-in PDF viewer). The popup tells you when that's the case.
```

> About 3,000 characters. The dashboard allows far more; no keyword is repeated more than five times.

### Graphic assets

| Slot | File |
|---|---|
| Store icon (128×128) | `store-icon-128.png` |
| Screenshot 1 | `screenshot-1-hero.png` |
| Screenshot 2 | `screenshot-2-flood-freeze-crack.png` |
| Screenshot 3 | `screenshot-3-snap-bars-bugs.png` |
| Screenshot 4 | `screenshot-4-lineup.png` |
| Screenshot 5 | `screenshot-5-schedules.png` |
| Small promo tile (440×280) | `promo-small-440x280.png` |
| Marquee promo tile (1400×560) | `promo-marquee-1400x560.png` |

### Christmas edition images (`store/xmas/`)

A seasonal Christmas set. The scenes and headlines are ChatGPT art (`tools/store/art/chatgpt/`); everything that shows the product is composited in from the real effect captures, sticker icons and `effects.js`. Rebuild with `npm run store:xmas` (Python with Pillow and NumPy). The regular images above stay as they are, so you can swap back.

| Slot | File | Scene |
|---|---|---|
| Screenshot 1 | `xmas/screenshot-1-christmas.png` | A giant page in the snow with the Christmas effect on it, "Christmas crashes any tab." |
| Screenshot 2 | `xmas/screenshot-2-black-hole-and-snap.png` | Black hole and Snap side by side at night, "Swallow it. Or snap it." |
| Screenshot 3 | `xmas/screenshot-3-ghost.png` | The ghost bursting out of a friend's laptop, "Silent night? Scare your friends." |
| Screenshot 4 | `xmas/screenshot-4-16-pranks.png` | Santa-hat mascot on red, all 16 effects |
| Screenshot 5 | `xmas/screenshot-5-schedules.png` | Christmas morning, three booked schedules |
| Small promo tile (440×280) | `xmas/promo-small-440x280.png` | Emerald, the logo hanging from a candy cane |
| Marquee promo tile (1400×560) | `xmas/promo-marquee-1400x560.png` | Mascot in the snow at dusk, "Prank the holidays." |

- **Swap in** around 1 December. Store image changes go through review, so upload them a few days early.
- **Swap out** in early January (after 6 January at the latest), back to the regular images above.
- The effect frames are `tools/store/art/fx/{christmas,blackhole,snap}-2x.png`: the same captures as `tools/store/capture.mjs` takes, at `dpr: 2`. `sfx-xmas-night.png` (backdrop) and `sfx-xmas-mascot.png` (cutout) were made from the marquee art `sfx-xmas-banner.png`.
- Schedules have no date picker, so the schedule card must not show calendar dates.

### Additional fields

| Field | Value |
|---|---|
| Homepage URL | *(optional — your GitHub repo or landing page)* |
| Support URL | *(optional — e.g. the repo's Issues page)* |
| Mature content | **No** |

---

## Privacy tab

### Single purpose

```
Screenick plays short, full-screen visual prank animations over the tab the user is looking at, either when the user picks one from the toolbar popup or keyboard shortcut, or at a time the user has scheduled.
```

### Permission justifications

**activeTab**
```
When the user clicks the toolbar icon or presses the keyboard shortcut, activeTab grants temporary access to that one tab so the chosen effect can be shown on it and a screenshot of the visible area can be taken. The screenshot is used only to draw the effect over the page (for example bending it into the black hole) and is never stored or transmitted.
```

**scripting**
```
Used to inject the extension's own bundled effect code (content.js and the fx/ modules shipped in the package) into the active tab, start the effect the user selected, and stop it again. No remote code is loaded and the page's content is not read or modified.
```

**storage**
```
Saves the user's preferences in chrome.storage.sync: effect duration, sound on or off, appearance, which effects are included in Surprise me, the last effect played, and the user's schedules. Nothing else is stored.
```

**alarms**
```
Schedules are implemented with chrome.alarms, one alarm per schedule the user creates, so the chosen effect plays at the time and on the days the user picked.
```

**offscreen**
```
Used to play the sound effects that go with the visual effects. An effect started from the popup or a schedule gets no click inside the page, so audio there would be blocked; an offscreen document (reason AUDIO_PLAYBACK) plays it instead. All sounds are synthesised in the extension's own code. Nothing is recorded and no audio is downloaded.
```

**Host permission (optional_host_permissions: <all_urls>)**
```
Optional, and requested only when the user turns on "Allow scheduled effects" in the settings page. A scheduled effect fires without a user click, so activeTab cannot cover it; this permission lets the effect play on whichever tab is in front at that moment. It can be removed with the same switch. Without it, everything except schedules works on activeTab alone. Screenick never reads page content and makes no network requests.
```

### Remote code

**No, I am not using remote code.**

### Data usage

**What user data do you plan to collect from users now or in the future?** — leave every box **unchecked**.

Reasoning, in case a reviewer asks: Screenick makes no network requests, so nothing leaves the user's device. The tab screenshot is processed in memory inside the page and discarded when the effect ends. Settings live in `chrome.storage.sync`, which Chrome syncs through the user's own Google account; the developer never receives them.

**Certifications** — tick all three:

- [x] I do not sell or transfer user data to third parties, outside of the approved use cases
- [x] I do not use or transfer user data for purposes that are unrelated to my item's single purpose
- [x] I do not use or transfer user data to determine creditworthiness or for lending purposes

### Privacy policy URL

Not strictly required when no data is collected, but recommended. Publish `PRIVACY.md` (next to this file) somewhere public — a GitHub Pages page or the raw file in a public repo — and paste that URL.

---

## Distribution tab

| Field | Value |
|---|---|
| Payments | Free |
| Visibility | **Public** (or **Unlisted** first if you want a soft launch) |
| Regions | All regions |

---

## Test instructions tab (optional, helps the reviewer)

```
No account or login is needed.
1. Open any normal https website (effects cannot run on chrome:// pages or the Web Store).
2. Click the Screenick toolbar icon and pick any effect, or press a number key 1 to = while the popup is open. Esc or the close button ends an effect early.
3. Schedules: open Settings (slider icon in the popup), switch on "Allow scheduled effects" (this requests the optional all-sites permission), add a schedule a minute or two in the future, and keep a website tab in front.
```

---

## Before you hit submit

- [x] Upload package built: `screenick-2.1.1.zip` (69 runtime files, `manifest.json` at the root, forward-slash paths). Rebuild with `npm run pack`; it reads the version from `manifest.json`.
- [x] Christmas store images made for 2.1 (`store/xmas/`, all 16 effects). Upload these now.
- [ ] Regular store images still date from 2.0.2 (13 effects). Redo them before swapping back in January: `npm run store:capture`, then `npm run store`.
- [ ] Fill in the new **offscreen** justification on the Privacy tab, and republish the updated `PRIVACY.md`.
- [ ] **Snap** shows a gauntlet with coloured stones that closely resembles Marvel's Infinity Gauntlet (`icons/fx/snap-frame-*.webp`). Replace it with an original hand to avoid a takedown.
- [ ] Listen to the sounds once on real speakers.
- [ ] Unzip it, load the folder unpacked at `chrome://extensions` once, and play a couple of effects.
- [x] **Web slinger** redesigned as an original masked hero (graphite suit, teal visor, orange gloves and boots, chevron chest mark; no spider motif) with a new icon. The same hero appears in Web shooter. Re-check the store images before submitting.
- [ ] One-time developer registration fee paid, publisher name and contact email verified.
