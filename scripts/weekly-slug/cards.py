"""The Weekly Slug: 1600x900 picture cards for X, drawn in slug's own kit (Big Shoulders, Newsreader, IBM Plex Mono; ink on a brand ground).

One card = one number, said large, with one line of what it counts. Needs only Python 3 and Pillow.
    python3 -I scripts/weekly-slug/cards.py spec.json out_dir
spec.json (see example.json): {"edition": 1, "date": "9 DEC 2026", "cards": [{"id", "ground", "figure", "unit", "headline", "detail", "link"}]}
  ground    paper | pink | yellow | green (the grounds the mark may sit on directly; vary them across a set)
  figure    the number, short: "34", "131", "24.8"
  unit      what follows it, smaller: "OF 470", "%", "HOMEPAGES"
  headline  what the number counts, 34 characters or fewer so it stays on one line and the number gets the room
  detail    one sentence, 75 characters or fewer
  link      where it came from, without https://
fonts/ holds static cuts of the site's own fonts (public/fonts); mark.png is the wordmark from src/components/brand/mark.ts, always ink.
"""
import json, sys, os
from PIL import Image, ImageDraw, ImageFont

W, H, M = 1600, 900, 88
INK = (10, 10, 10)
GROUND = {"paper": (241, 236, 224), "pink": (255, 143, 196), "yellow": (255, 230, 0), "green": (25, 181, 96)}


def font(fonts, name, size):
    return ImageFont.truetype(os.path.join(fonts, name + ".ttf"), size)


def tracked(d, xy, text, f, track, fill=INK, anchor="l"):
    """Caps with letter-spacing (em). anchor "l" starts at x, "r" ends at x. Returns the width."""
    gap = f.size * track
    widths = [d.textlength(c, font=f) for c in text]
    total = sum(widths) + gap * (len(text) - 1)
    x, y = xy
    if anchor == "r":
        x -= total
    for c, w in zip(text, widths):
        d.text((x, y), c, font=f, fill=fill)
        x += w + gap
    return total


def wrap(d, text, f, width):
    lines, cur = [], ""
    for word in text.split():
        t = (cur + " " + word).strip()
        if d.textlength(t, font=f) <= width or not cur:
            cur = t
        else:
            lines.append(cur)
            cur = word
    if cur:
        lines.append(cur)
    return lines


def balance(d, text, f, width):
    """Two lines of about the same length when one will not do, so no line ends on a lone word."""
    lines = wrap(d, text, f, width)
    if len(lines) != 2:
        return lines
    words, best = text.split(), None
    for i in range(1, len(words)):
        a, b = " ".join(words[:i]), " ".join(words[i:])
        wa, wb = d.textlength(a, font=f), d.textlength(b, font=f)
        if wa <= width and wb <= width and (best is None or abs(wa - wb) < best[0]):
            best = (abs(wa - wb), [a, b])
    return best[1] if best else lines


def card(spec, c, fonts, mark_path, out):
    im = Image.new("RGB", (W, H), GROUND[c["ground"]])
    d = ImageDraw.Draw(im)
    inner = W - 2 * M

    # top line: the series and its number on the left, the date on the right, a rule under both
    k = font(fonts, "BigShoulders-700", 38)
    tracked(d, (M, 64), f"THE WEEKLY SLUG · NO. {spec['edition']}", k, 0.12)
    tracked(d, (W - M, 64), spec["date"], k, 0.12, anchor="r")
    d.rectangle([M, 128, W - M, 131], fill=INK)

    # bottom line: a rule, where it came from, the mark
    d.rectangle([M, H - 150, W - M, H - 147], fill=INK)
    mono = font(fonts, "PlexMono-600", 30)
    d.text((M, H - 98), c["link"], font=mono, fill=INK, anchor="lm")
    mark = Image.open(mark_path).convert("RGBA")
    mh = 78
    mark = mark.resize((round(mark.width * mh / mark.height), mh), Image.LANCZOS)
    im.paste(mark, (W - M - mark.width + 2, H - 98 - mh // 2), mark)

    # the words under the number are set first, from the bottom up, so the number gets every pixel that is left
    detail_f = font(fonts, "Newsreader-400", 44)
    detail = wrap(d, c["detail"], detail_f, inner)
    dy = H - 150 - 38 - len(detail) * 56
    for i, line in enumerate(detail):
        d.text((M, dy + i * 56), line, font=detail_f, fill=INK)
    # one line if it fits at 72 px or more (the number then gets the room), otherwise two balanced lines
    text = c["headline"].upper()
    for hs in (84, 80, 76, 72):
        head_f = font(fonts, "BigShoulders-900", hs)
        if d.textlength(text, font=head_f) <= inner:
            head = [text]
            break
    else:
        hs = 84
        while True:
            head_f = font(fonts, "BigShoulders-900", hs)
            head = balance(d, text, head_f, inner)
            if len(head) <= 2 or hs <= 60:
                break
            hs -= 4
    lead = round(hs * 0.94)
    hy = dy - 40 - len(head) * lead
    for i, line in enumerate(head):
        d.text((M, hy + i * lead), line, font=head_f, fill=INK)

    # the number: as tall as the space between the top rule and the headline allows, and no wider than the card
    top, bottom = 131 + 36, hy - 22
    size = 620
    unit = c.get("unit", "")
    while True:
        fig_f = font(fonts, "BigShoulders-900", size)
        unit_f = font(fonts, "BigShoulders-700", round(size * 0.40))
        b = d.textbbox((0, 0), c["figure"], font=fig_f, anchor="ls")
        fw, fh = b[2] - b[0], -b[1]
        uw = d.textlength(unit, font=unit_f) if unit else 0
        gapw = round(size * 0.07) if unit else 0
        if fh <= bottom - top and fw + gapw + uw <= inner:
            break
        size -= 6
    base = top + (bottom - top + fh) // 2
    d.text((M - b[0], base), c["figure"], font=fig_f, fill=INK, anchor="ls")
    if unit:
        d.text((M + fw + gapw, base), unit, font=unit_f, fill=INK, anchor="ls")

    path = os.path.join(out, f"weekly-slug-{spec['edition']}-{c['id']}.png")
    im.save(path, optimize=True)
    return path, size, hs


if __name__ == "__main__":
    here = os.path.dirname(os.path.abspath(__file__))
    spec_path, out = sys.argv[1], sys.argv[2]
    fonts = sys.argv[sys.argv.index("--fonts") + 1] if "--fonts" in sys.argv else os.path.join(here, "fonts")
    mark = sys.argv[sys.argv.index("--mark") + 1] if "--mark" in sys.argv else os.path.join(here, "mark.png")
    spec = json.load(open(spec_path, encoding="utf-8"))
    os.makedirs(out, exist_ok=True)
    for c in spec["cards"]:
        print(*card(spec, c, fonts, mark, out))
