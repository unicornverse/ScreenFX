"""Christmas edition store images from the ChatGPT art in art/chatgpt/.

ChatGPT paints the scene and the headline only. Everything that shows the
product is put in here: real effect captures from art/fx/, the sticker icons
from icons/fx/, and effect names and tints read from effects.js.

    python tools/store/compose-xmas.py
"""
import re
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
ART = HERE / 'art'
OUT = ROOT / 'store' / 'xmas'
SHOT = (1280, 800)
INK = (20, 20, 22)
S = 2  # panels are drawn at 2x and scaled down


def fit_cover(img, size, bias=0.5):
    """Scale to cover size, crop the overflow (bias picks where on the long axis)."""
    W, H = size
    k = max(W / img.width, H / img.height)
    img = img.resize((round(img.width * k), round(img.height * k)), Image.LANCZOS)
    x = round((img.width - W) * 0.5)
    y = round((img.height - H) * bias)
    return img.crop((x, y, x + W, y + H))


# ---------- drawing the product panels --------------------------------------

def font(size, weight):
    f = ImageFont.truetype(str(ROOT / 'fonts' / 'PlusJakartaSans.woff2'), round(size * S))
    f.set_variation_by_axes([weight])
    return f


def text_width(s, f, track=0.0):
    # tight tracking closes up the word gaps, so each space gets a little back
    return sum(f.getlength(c) + (0.05 if c == ' ' and track else track) * f.size for c in s) - track * f.size


def text(d, xy, s, f, fill, track=0.0, anchor='ls'):
    """Text on a baseline with letter-spacing (track, in em). xy in 2x px."""
    x, y = xy
    if anchor[0] == 'm':
        x -= text_width(s, f, track) / 2
    for c in s:
        d.text((x, y), c, font=f, fill=fill, anchor='ls')
        x += f.getlength(c) + (0.05 if c == ' ' and track else track) * f.size


def rgb(hex_):
    return tuple(int(hex_[i:i + 2], 16) for i in (1, 3, 5))


def rounded(size, radius):
    m = Image.new('L', size, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), radius, fill=255)
    return m


def icon(id_, px):
    im = Image.open(ROOT / 'icons' / 'fx' / f'{id_}.png').convert('RGBA')
    return im.resize((px, px), Image.LANCZOS)


def place(scene, panel, xy, shadow=(20, 8, 4), strength=0.5, blur=26, drop=22):
    """Scale a 2x RGBA panel down onto the scene at xy, with a soft drop shadow."""
    panel = panel.resize((panel.width // S, panel.height // S), Image.LANCZOS)
    a = Image.new('L', scene.size, 0)
    a.paste(panel.getchannel('A'), (xy[0], xy[1] + drop))
    a = a.filter(ImageFilter.GaussianBlur(blur)).point(lambda v: round(v * strength))
    scene.paste(Image.new('RGB', scene.size, shadow), (0, 0), a)
    scene.paste(panel, xy, panel)
    return scene


def effects():
    """(id, tint, label) for every effect, in the extension's own order."""
    src = (ROOT / 'effects.js').read_text(encoding='utf8')
    block = src[src.index('const SFX_EFFECTS'):src.index('const SFX_RANDOM')]
    return re.findall(r"id: '(\w+)', tint: '(#\w{6})', label: '([^']+)'", block)


def browser_window(cap, width):
    """The real capture inside a plain browser frame."""
    w = width * S
    bar = 38 * S
    cap = cap.resize((w, round(cap.height * w / cap.width)), Image.LANCZOS)
    win = Image.new('RGB', (w, bar + cap.height), (245, 243, 240))
    d = ImageDraw.Draw(win)
    for i, c in enumerate(((255, 95, 87), (254, 188, 46), (40, 200, 64))):
        cx, r = (22 + i * 19) * S, 6 * S
        d.ellipse((cx - r, bar // 2 - r, cx + r, bar // 2 + r), fill=c)
    d.rounded_rectangle((92 * S, 8 * S, w - 24 * S, bar - 8 * S), 11 * S, fill=(229, 226, 222))
    text(d, (108 * S, bar // 2 + 4.5 * S), 'Wander Weekly', font(12.5, 500), (110, 106, 102))
    win.paste(cap, (0, bar))
    win.putalpha(rounded(win.size, 14 * S))
    return win


def lineup_card(w, h):
    """Every effect as its popup tile: tint, sticker and name."""
    fx = effects()
    cols, pad, gap = 4, 18, 11
    rows = -(-len(fx) // cols)
    card = Image.new('RGB', (w * S, h * S), (255, 253, 250))
    d = ImageDraw.Draw(card)
    tw = (w - 2 * pad - (cols - 1) * gap) / cols
    th = (h - 2 * pad - (rows - 1) * gap) / rows
    f = font(14.5, 750)
    art = round(min(tw - 22, th - 46))
    for i, (id_, tint, label) in enumerate(fx):
        x = pad + (i % cols) * (tw + gap)
        y = pad + (i // cols) * (th + gap)
        d.rounded_rectangle((x * S, y * S, (x + tw) * S, (y + th) * S), 22 * S, fill=rgb(tint))
        ic = icon(id_, art * S)
        card.paste(ic, (round((x + (tw - art) / 2) * S), round((y + 11) * S)), ic)
        text(d, ((x + tw / 2) * S, (y + th - 15) * S), label, f, INK, -0.025, 'ms')
    card.putalpha(rounded(card.size, 36 * S))
    return card


# Times and notes are worded the way the settings page words them
# (timeLabel and scheduleNote in options.js). There is no date picker, so
# never write a calendar date here.
SCHEDULES = [
    ('christmas', '7:00 AM', 'Once, tomorrow', '#E0524F'),
    ('confetti', '9:30 AM', 'Every day', '#F0843C'),
    ('ghost', '11:00 PM', 'Weekends', '#4F8577'),
]


def schedule_card(w):
    """The settings page's schedule list, scaled up."""
    pad, gap, rh, foot = 18, 12, 122, 46
    h = pad + len(SCHEDULES) * (rh + gap) - gap + foot + 6
    card = Image.new('RGB', (w * S, h * S), (255, 253, 250))
    d = ImageDraw.Draw(card)
    meta = {i: (t, l) for i, t, l in effects()}
    for n, (id_, time, note, knob) in enumerate(SCHEDULES):
        tint, label = meta[id_]
        x0, x1, y = pad, w - pad, pad + n * (rh + gap)
        mid = y + rh / 2
        d.rounded_rectangle((x0 * S, y * S, x1 * S, (y + rh) * S), 26 * S, fill=rgb(tint))
        ic = icon(id_, 92 * S)
        card.paste(ic, ((x0 + 14) * S, round((mid - 46) * S)), ic)
        text(d, ((x0 + 120) * S, (mid + 13) * S), time, font(37, 800), INK, -0.045)
        text(d, ((x0 + 306) * S, (mid - 3) * S), label, font(21, 750), INK, -0.02)
        soft = tuple(round(c * 0.38 + i * 0.62) for c, i in zip(rgb(tint), INK))
        text(d, ((x0 + 306) * S, (mid + 21) * S), note, font(15.5, 550), soft, -0.01)
        sx, sy = x1 - 24 - 60, mid - 17
        d.rounded_rectangle((sx * S, sy * S, (sx + 60) * S, (sy + 34) * S), 17 * S, fill=(255, 255, 255))
        d.ellipse(((sx + 30) * S, (sy + 4) * S, (sx + 56) * S, (sy + 30) * S), fill=rgb(knob))
    text(d, ((pad + 10) * S, (h - 21) * S), f'Next one goes off tomorrow at {SCHEDULES[0][1]}.',
         font(15.5, 600), (112, 106, 100), -0.01)
    card.putalpha(rounded(card.size, 40 * S))
    return card


def art(name):
    return Image.open(ART / 'chatgpt' / f'sfx-xmas-{name}.png').convert('RGB')


def headline(img, xy, s, size, anchor='ls', fill=(255, 255, 255)):
    """Big store headline, drawn at 2x, with a soft shadow so it holds on any sky."""
    layer = Image.new('L', (img.width * S, img.height * S), 0)
    text(ImageDraw.Draw(layer), (xy[0] * S, xy[1] * S), s, font(size, 800), 255, -0.04, anchor)
    layer = layer.resize(img.size, Image.LANCZOS)
    glow = layer.filter(ImageFilter.GaussianBlur(14)).point(lambda v: round(v * 0.45))
    img.paste(Image.new('RGB', img.size, (0, 4, 20)), (0, 5), glow)
    img.paste(Image.new('RGB', img.size, fill), (0, 0), layer)


def bumps(n, seed, amps):
    """A smooth, snow-like random edge n px long, as offsets in px."""
    r = np.random.default_rng(seed)
    out = np.zeros(n)
    for step, amp in amps:
        pts = r.uniform(-amp, amp, n // step + 3)
        t = np.arange(n) / step
        i = t.astype(int)
        f = (1 - np.cos((t - i) * np.pi)) / 2
        out += pts[i] * (1 - f) + pts[i + 1] * f
    return out


def mascot(img, width, x, ground, shade):
    """The mascot cut out of the banner, standing on y=ground with a contact shadow."""
    m = Image.open(ART / 'chatgpt' / 'sfx-xmas-mascot.png').convert('RGBA')
    m = m.resize((width, round(m.height * width / m.width)), Image.LANCZOS)
    y = ground - round(m.height * 0.955)
    sh = Image.new('L', img.size, 0)
    d = ImageDraw.Draw(sh)
    k = width / 800
    for cx in (165, 408):
        d.ellipse((x + (cx - 95) * k, ground - 18 * k, x + (cx + 95) * k, ground + 20 * k), fill=230)
    d.ellipse((x + 60 * k, ground - 14 * k, x + 560 * k, ground + 30 * k), fill=150)
    sh = sh.filter(ImageFilter.GaussianBlur(11 * k + 2)).point(lambda v: round(v * 0.7))
    img.paste(Image.new('RGB', img.size, shade), (0, 0), sh)
    img.paste(m, (x, y), m)


def christmas_shot():
    """A giant web page standing in the snow, with the real effect playing on it."""
    scene = art('night')
    plate = scene.copy()
    cap = Image.open(ART / 'fx' / 'christmas-2x.png').convert('RGB')
    win = browser_window(cap, 860)
    wx, wy, ww, wh = 70, 170, win.width // S, win.height // S
    # the page lights the night around it
    glow = Image.new('L', SHOT, 0)
    ImageDraw.Draw(glow).rounded_rectangle((wx, wy, wx + ww, wy + wh), 20, fill=120)
    scene.paste(Image.new('RGB', SHOT, (255, 214, 170)), (0, 0), glow.filter(ImageFilter.GaussianBlur(60)))
    place(scene, win, (wx, wy), (4, 10, 40), 0.6, 24, 14)

    # fresh snow piled along its top edge, textured with the scene's own snow
    tex = np.asarray(plate.crop((0, 690, 1280, 780)).resize((1280, 90))).astype(float)
    n = ww + 24
    x0 = wx - 12
    u = np.linspace(-1, 1, n)
    end = np.clip((1 - np.abs(u)) * n / 2 / 46, 0, 1) ** 0.5
    top = (25 + bumps(n, 4, ((150, 9), (48, 3)))) * end
    low = (7 + bumps(n, 9, ((70, 7), (26, 3)))) * end
    yy = np.arange(90)[:, None] - 50.0
    a = np.clip(yy + top + 0.5, 0, 1) * np.clip(low - yy + 0.5, 0, 1)
    h = np.clip((yy + top) / np.maximum(top + low, 1), 0, 1)
    snow = 0.35 * tex[:, :n] + 0.65 * 255 * np.array([0.97, 0.98, 1.0])
    snow = snow * (1 - 0.42 * h[..., None] ** 2.2 * np.array([1.0, 0.8, 0.45]))
    pile = np.dstack([snow, a * 255]).clip(0, 255).astype(np.uint8)
    pile = Image.fromarray(pile, 'RGBA').filter(ImageFilter.GaussianBlur(0.6))
    under = Image.new('L', SHOT, 0)
    under.paste(pile.getchannel('A'), (x0, wy - 50 + 7))
    inside = Image.new('L', SHOT, 0)
    ImageDraw.Draw(inside).rounded_rectangle((wx, wy, wx + ww, wy + wh), 14, fill=110)
    under = under.filter(ImageFilter.GaussianBlur(5))
    under = Image.fromarray((np.asarray(under) / 255.0 * np.asarray(inside)).astype(np.uint8))
    scene.paste(Image.new('RGB', SHOT, (30, 40, 80)), (0, 0), under)
    scene.paste(pile, (x0, wy - 50), pile)

    # the ground snow drifts up over its bottom edge
    edge = 716 + bumps(1280, 21, ((210, 13), (64, 4), (14, 1.2)))
    yy = np.arange(800)[:, None]
    drift = Image.fromarray((np.clip((yy - edge) / 3, 0, 1) * 255).astype(np.uint8))
    sh = Image.new('L', SHOT, 0)
    sh.paste(drift, (0, -7))
    sh = sh.filter(ImageFilter.GaussianBlur(7))
    sh = Image.fromarray((np.asarray(sh) * 0.35 * (np.asarray(inside) > 0)).astype(np.uint8))
    scene.paste(Image.new('RGB', SHOT, (30, 40, 90)), (0, 0), sh)
    scene.paste(plate, (0, 0), drift)

    mascot(scene, 440, 836, 762, (40, 60, 130))
    headline(scene, (640, 104), 'Christmas crashes any tab.', 78, 'ms')
    return scene


def tilt(win, deg):
    """Rotate a 2x panel, keeping its transparent corners."""
    return win.rotate(deg, Image.BICUBIC, expand=True)


def dust(cap, width):
    """The specks of the real Snap capture as a light, transparent layer, to blow on past the window."""
    a = np.asarray(cap.resize((width, round(cap.height * width / cap.width)), Image.LANCZOS)).astype(float)
    dist = np.abs(a - np.array([251, 248, 240])).max(axis=2)
    h, w = dist.shape
    u = np.linspace(0, 1, w)[None, :]
    v = np.linspace(0, 1, h)[:, None]
    soft = np.clip(u / 0.2, 0, 1) * np.clip((1 - u) / 0.3, 0, 1)
    soft = soft * np.clip(v / 0.15, 0, 1) * np.clip((1 - v) / 0.2, 0, 1)
    alpha = np.clip((dist - 22) / 60, 0, 1) * soft
    lit = np.clip(a * 0.45 + np.array([255, 214, 165]) * 0.72, 0, 255)
    return Image.fromarray(np.dstack([lit, alpha * 255]).astype(np.uint8), 'RGBA')


def vanish_shot():
    """Black hole and Snap: two pages in a dark winter night, one real capture on each."""
    plate = art('night')
    p = np.asarray(plate).astype(float)
    lum = p.mean(axis=2, keepdims=True)
    p = (p * 0.6 + lum * 0.4) * np.array([0.36, 0.36, 0.44])
    warm = np.asarray(plate).astype(float)
    bulbs = np.clip((warm[..., 0] - warm[..., 2] - 40) / 120, 0, 1)[..., None]
    p = p * (1 - bulbs) + warm * bulbs
    img = Image.fromarray(p.clip(0, 255).astype(np.uint8))
    ground = img.copy()

    def glow(box, color, blur, k):
        g = Image.new('L', SHOT, 0)
        ImageDraw.Draw(g).ellipse(box, fill=round(255 * k))
        img.paste(Image.new('RGB', SHOT, color), (0, 0), g.filter(ImageFilter.GaussianBlur(blur)))

    glow((-60, 170, 660, 800), (255, 96, 20), 90, 0.75)
    glow((700, 260, 1330, 800), (255, 196, 120), 90, 0.45)

    sn = Image.open(ART / 'fx' / 'snap-2x.png').convert('RGB')
    page = sn.crop((0, 0, 2120, 1500))
    w2 = tilt(browser_window(page, 570), -5)
    place(img, w2, (612, 246), (0, 0, 0), 0.75, 30, 20)
    bh = Image.open(ART / 'fx' / 'blackhole-2x.png').convert('RGB').crop((60, 60, 2460, 1560))
    w1 = tilt(browser_window(bh, 664), 4)
    place(img, w1, (14, 178), (0, 0, 0), 0.8, 34, 22)

    # the dust keeps blowing, out of the window and into the night
    d = dust(sn.crop((900, 0, 2560, 1120)), 760).rotate(14, Image.BICUBIC, expand=True)
    out = Image.new('L', SHOT, 0)
    out.paste(d.getchannel('A'), (720, 96))
    page_a = Image.new('L', SHOT, 0)
    page_a.paste(w2.getchannel('A').resize((w2.width // S, w2.height // S), Image.LANCZOS), (612, 246))
    page_b = Image.new('L', SHOT, 0)
    page_b.paste(w1.getchannel('A').resize((w1.width // S, w1.height // S), Image.LANCZOS), (14, 178))
    keep = 1 - np.maximum(np.asarray(page_a), np.asarray(page_b)) / 255.0
    sky = np.clip((np.arange(800)[:, None] - 120) / 60, 0, 1)   # stay clear of the headline
    out = Image.fromarray((np.asarray(out) * keep * sky).astype(np.uint8))
    specks = Image.new('RGB', SHOT)
    specks.paste(d.convert('RGB'), (720, 96))
    img.paste(specks, (0, 0), out)

    edge = 742 + bumps(1280, 33, ((230, 12), (70, 4), (15, 1.2)))
    yy = np.arange(800)[:, None]
    drift = Image.fromarray((np.clip((yy - edge) / 3, 0, 1) * 255).astype(np.uint8))
    g = np.asarray(ground).astype(float)
    xs = np.arange(1280)[None, :, None]
    heat = np.exp(-((xs - 320) / 300.0) ** 2) * np.array([0.6, 0.22, 0.05]) \
        + np.exp(-((xs - 960) / 260.0) ** 2) * np.array([0.35, 0.25, 0.14])
    g = g * (1.1 + heat)
    img.paste(Image.fromarray(g.clip(0, 255).astype(np.uint8)), (0, 0), drift)

    headline(img, (640, 112), 'Swallow it. Or snap it.', 88, 'ms')
    return img


def save(img, name):
    img.save(OUT / name, optimize=True)
    print('wrote', name, img.size)


def main():
    OUT.mkdir(parents=True, exist_ok=True)

    save(christmas_shot(), 'screenshot-1-christmas.png')
    save(vanish_shot(), 'screenshot-2-black-hole-and-snap.png')
    save(fit_cover(art('scare'), SHOT, 0.3), 'screenshot-3-ghost.png')

    scene = fit_cover(art('lineup'), SHOT)
    save(place(scene, lineup_card(528, 700), (718, 50), (50, 0, 4), 0.6), 'screenshot-4-16-pranks.png')

    scene = fit_cover(art('morning'), SHOT)
    card = schedule_card(640)
    save(place(scene, card, (592, 130), (90, 60, 35), 0.4), 'screenshot-5-schedules.png')

    save(fit_cover(art('small'), (440, 280)), 'promo-small-440x280.png')
    save(fit_cover(art('banner'), (1400, 560)), 'promo-marquee-1400x560.png')


if __name__ == '__main__':
    main()
