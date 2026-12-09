# Adds larger Big Shoulders 900 glyph atlases to src/lib/chart/glyphs.gen.ts without rebuilding the others (build-glyph-atlas.py needs
# the full font files; this needs only the site's own font in public/fonts). Used for the share cards' large titles.
#   python3 -I scripts/add-display-atlas.py 128
# Same packing as build-glyph-atlas.py: per glyph "<HHhh" (w, h, left, top) + 8-bit alpha, in GLYPH_CHARS order, deflated, base64;
# advances in 1/16 px. A character the site font lacks takes "?" as there. Run again with the same size to replace that atlas.
import sys, re, io, zlib, base64, struct, os
from PIL import Image, ImageDraw, ImageFont
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GEN = os.path.join(ROOT, "src/lib/chart/glyphs.gen.ts")
FONT = os.path.join(ROOT, "public/fonts/big-shoulders-_Nahg9UYQMhm.woff2")
WEIGHT = 900


def mask(font, ch):
    l, t, r, b = font.getbbox(ch)
    if r <= l or b <= t:
        return 0, 0, 0, 0, b""
    im = Image.new("L", (r - l, b - t), 0)
    ImageDraw.Draw(im).text((-l, -t), ch, font=font, fill=255)
    return r - l, b - t, l, t, im.tobytes()


def main(sizes):
    src = open(GEN, encoding="utf-8").read()
    m = re.search(r"export const GLYPH_CHARS = ('(?:[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\");", src)
    chars = eval(m.group(1))
    f = TTFont(FONT)
    f.flavor = None
    cmap = f.getBestCmap()
    inst = instancer.instantiateVariableFont(f, {"wght": WEIGHT})
    buf = io.BytesIO()
    inst.save(buf)
    for size in sizes:
        buf.seek(0)
        font = ImageFont.truetype(io.BytesIO(buf.getvalue()), size)
        blob = bytearray()
        for c in chars:
            w, h, l, t, data = mask(font, c if ord(c) in cmap else "?")
            blob += struct.pack("<HHhh", w, h, l, t) + data
        atlas = base64.b64encode(zlib.compress(bytes(blob), 9)).decode()
        adv = [round(font.getlength(c if ord(c) in cmap else "?") * 16) for c in chars]
        key = f"display-{WEIGHT}-{size}"
        src = re.sub(rf'\n  "{key}": [^\n]*', "", src)  # replace an earlier run
        a = src.index("export const FACE_ADVANCES")
        a = src.index("\n};", a)
        src = src[:a] + f'\n  "{key}": [{",".join(map(str, adv))}],' + src[a:]
        b = src.index("export const FACE_ATLASES")
        b = src.index("\n};", b)
        src = src[:b] + f'\n  "{key}": "{atlas}",' + src[b:]
        print(key, len(atlas) // 1024, "KB")
    open(GEN, "w", encoding="utf-8").write(src)


if __name__ == "__main__":
    main([int(a) for a in sys.argv[1:]])
