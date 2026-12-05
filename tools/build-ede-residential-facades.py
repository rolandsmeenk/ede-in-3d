#!/usr/bin/env python3
"""Bake original repeatable Dutch facade bays, a night glazing mask, and runtime profiles (Pillow)."""

from dataclasses import dataclass
from math import ceil, cos, pi
from pathlib import Path
import json

from PIL import Image, ImageColor, ImageDraw, ImageFont, ImageOps, ImageStat

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "assets/ede-residential-facades"
SWATCHES = ROOT / "tools/data/ede-residential-swatches"
CELL, GUTTER, CONTENT = 128, 4, 120
SCALE = 3  # Draw narrow sash bars and sills before downsampling.
SIZE = CONTENT * SCALE
RESAMPLE = Image.Resampling.LANCZOS


@dataclass(frozen=True)
class Window:
    left: int
    top: int
    right: int
    bottom: int
    mullions: tuple = ()
    transom: float = 0


@dataclass(frozen=True)
class Facade:
    key: str
    place: str
    subject: str
    layout: tuple  # Bay width and floor height (metres), typical glazing fractions.
    wall: str
    frame: str
    door: str
    lower: tuple
    upper: tuple
    details: tuple = ()


# Each window is specified in a 120-unit square, measured from the top left.
# Four atlas columns per design: ground window, upper window, front door, garden door.
W = Window
FACADES = [
    Facade("centrum", "Centrum", "Shop-house frontage", (3.15, 3.25, .65, .67), "#af8865", "#e7d8b8", "#334338",
           (W(7, 23, 113, 99, (.24, .76), .22),), (W(16, 17, 52, 94, (), .29), W(69, 17, 105, 94, (), .29)), ("cornice", "header")),
    Facade("edeOost", "Ede-Oost", "Rendered Stationsweg villa", (2.9, 3.2, .53, .68), "#d8d1b9", "#eee9d9", "#414e48",
           (W(24, 15, 96, 95, (.5,), .33),), (W(29, 15, 91, 92, (.5,), .46),), ("render", "architrave", "cornice")),
    Facade("veluwsePoort", "Veluwse Poort", "Vertical apartment bays", (2.7, 3.1, .52, .72), "#a27c65", "#524c47", "#494640",
           (W(25, 16, 95, 105, (.5,), .22),), (W(29, 15, 91, 100, (.5,), .65),), ("pier", "canopy")),
    Facade("enka", "ENKA", "Industrial brick openings", (2.85, 3.1, .60, .70), "#955d49", "#797c76", "#485451",
           (W(19, 17, 101, 100, (.5,), .29),), (W(27, 16, 93, 97, (.5,), .29),), ("arch",)),
    Facade("edeWest", "Ede-West", "Indische buurt terrace", (3.45, 2.85, .67, .55), "#ac7052", "#e5dfcf", "#4d6058",
           (W(11, 24, 109, 91, (.72,), .20),), (W(12, 24, 74, 86, (.46,)), W(87, 24, 108, 86)), ("header",)),
    Facade("veldhuizen", "Ede-Veldhuizen", "Low-rise brick frontage", (3.5, 2.8, .70, .52), "#966e5c", "#e1ddc9", "#76544d",
           (W(8, 24, 112, 90, (.26, .77)),), (W(11, 25, 109, 84, (.36, .72)),), ("spandrel",)),
    Facade("veldhuizenFlats", "Ede-Veldhuizen", "Gallery flats", (3.7, 2.85, .83, .60), "#958575", "#d9d4c6", "#6f4943",
           (W(9, 19, 111, 95, (.31, .70)),), (W(8, 16, 112, 95, (.26, .69)),), ("red-balcony", "canopy")),
    Facade("kernhem", "Kernhem", "Decorative brick courses", (2.95, 2.90, .60, .63), "#955c47", "#ddd4c1", "#494a42",
           (W(17, 19, 103, 95, (.67,), .24),), (W(22, 18, 98, 91, (.5,), .25),), ("recessed", "header")),
    Facade("edeZuid", "Ede-Zuid", "Uitvindersbuurt housing", (3.3, 2.9, .70, .61), "#9c6a55", "#e7e1d3", "#5a5d53",
           (W(13, 17, 107, 92, (.28,)),), (W(13, 17, 107, 92, (.30, .72)),), ("pale-base", "surround")),
    Facade("maandereng", "Maandereng", "Elskamp brick bays", (3.3, 2.8, .61, .57), "#956d56", "#e5e0d2", "#5a5a4a",
           (W(18, 22, 102, 91, (.36,)),), (W(23, 21, 97, 88, (.50,)),), ("pier", "recessed")),
    Facade("rietkampen", "Rietkampen", "Waterside terrace", (3.6, 2.78, .68, .55), "#b39373", "#e1dbcc", "#425455",
           (W(9, 26, 111, 93, (.26,)),), (W(14, 23, 69, 84, (.5,)), W(78, 23, 106, 84)), ("canopy",)),
    Facade("bennekom", "Bennekom", "Fluitakker boarded terrace", (3.5, 2.82, .70, .57), "#a18a77", "#dedbce", "#354d42",
           (W(13, 23, 107, 93, (.68,), .20),), (W(12, 18, 108, 91, (.40, .61)),), ("boards",)),
    Facade("lunteren", "Lunteren", "Postweg infill panels", (3.5, 2.83, .73, .52), "#ad9274", "#e2d9c7", "#605e4e",
           (W(9, 24, 111, 92, (.29,)),), (W(9, 22, 76, 80, (.62,)), W(86, 22, 108, 80)), ("infill",)),
    Facade("ederveen", "Ederveen", "Smidstraat semi-detached", (3.7, 2.83, .74, .55), "#a38174", "#e5dfcf", "#45564d",
           (W(9, 24, 111, 90, (.71,)),), (W(20, 23, 49, 88), W(70, 23, 99, 88)), ("canopy",)),
    Facade("deKlomp", "De Klomp", "Stationsweg dwelling", (3.65, 2.84, .64, .48), "#9d856d", "#dcd5c3", "#524b42",
           (W(11, 32, 109, 90, (.21, .76)),), (W(12, 26, 34, 79), W(49, 26, 71, 79), W(86, 26, 108, 79)), ("header",)),
    Facade("harskamp", "Harskamp", "Boven Engweg banded brick", (3.55, 2.84, .67, .56), "#9b795e", "#e2ddcc", "#5b5248",
           (W(10, 23, 110, 93, (.73,)),), (W(12, 24, 51, 86), W(67, 24, 108, 86, (.61,))), ("dark-infill", "cream-bands")),
    Facade("wekerom", "Wekerom", "De Schans brick terrace", (3.25, 2.82, .68, .58), "#a16b52", "#e4dcca", "#434844",
           (W(10, 23, 110, 94, (.75,), .19),), (W(19, 22, 54, 91), W(66, 22, 101, 91)), ("dark-plinth", "header")),
    Facade("otterlo", "Otterlo", "Mosselsepad terrace", (3.5, 2.78, .66, .52), "#9c806b", "#e0d8c6", "#506052",
           (W(13, 23, 107, 91, (.24, .72)),), (W(14, 23, 39, 80), W(58, 23, 107, 80, (.57,))), ()),
    Facade("edeZuidFlats", "Ede-Zuid", "Hoogbouw-Zuid balcony slab", (3.65, 2.85, .82, .62), "#9a8271", "#dedbd1", "#525655",
           (W(9, 18, 111, 101, (.33, .71)),), (W(8, 15, 112, 98, (.28, .65)),), ("pale-base", "pale-balcony")),
    Facade("rietkampenFlats", "Rietkampen", "Waterside apartment slab", (3.8, 2.85, .83, .60), "#c3b9a2", "#e9e4d6", "#64675e",
           (W(11, 20, 109, 94, (.5,), .21),), (W(9, 16, 111, 95, (.34, .68)),), ("open-balcony", "canopy")),
]


def rgb(value):
    return ImageColor.getrgb(value) if isinstance(value, str) else value


def shade(value, delta):
    return tuple(max(0, min(255, v + delta)) for v in rgb(value))


def coords(box):
    return tuple(round(v * SCALE) for v in box)


def paint(image, box, fill):
    ImageDraw.Draw(image).rectangle(coords(box), fill=fill)


def brickwork(swatch, color, width, storey):
    # The source swatch spans seven stretchers and 26 courses. Fit whole repeats to each bay.
    tint = rgb(color)
    mean = ImageStat.Stat(swatch).mean
    surface = Image.merge("RGB", [ch.point([max(0, min(255, round(tint[i] + (v - mean[i]) * .85)))
                                            for v in range(256)]) for i, ch in enumerate(swatch.split())])
    horizontal = max(1, round(width / (7 * .22)))
    vertical = max(1, round(storey / (26 * .068)))
    result = Image.new("RGB", (SIZE, SIZE))
    for j in range(vertical):
        for i in range(horizontal):
            x0, y0 = round(i * SIZE / horizontal), round(j * SIZE / vertical)
            x1, y1 = round((i+1) * SIZE / horizontal), round((j+1) * SIZE / vertical)
            result.paste(surface.resize((x1-x0, y1-y0), RESAMPLE), (x0, y0))
    return result


def make_bay(face, role, brick, glazing, seed):
    ground = role != 1
    acc = face.details
    background = "#c9beaa" if ground and "pale-base" in acc else face.wall
    wall = brickwork(brick, background, *face.layout[:2])
    if "render" in acc:
        wall = Image.blend(Image.new("RGB", wall.size, background), wall, .13)
    mask = Image.new("L", wall.size)
    def solid(box, fill):
        paint(wall, box, fill)
        paint(mask, box, 0)
    def fill_glass(box):
        x0, y0, x1, y1 = coords(box)
        # Take a continuous view across the mullions. Every style/role samples a different crop.
        crop_w = min(glazing.width, max(48, round((x1-x0)/(y1-y0) * glazing.height)))
        start = (seed * 79 + role * 47 + x0) % (glazing.width - crop_w + 1)
        pane = glazing.crop((start, 0, start+crop_w, glazing.height))
        if (seed + role) % 2:
            pane = ImageOps.mirror(pane)
        wall.paste(pane.resize((x1-x0, y1-y0), RESAMPLE), (x0, y0))
        ImageDraw.Draw(mask).rectangle((x0, y0, x1-1, y1-1), fill=255)

    if ground:
        plinth = 12 if "dark-plinth" in acc else 6
        strip = wall.crop(coords((0, 120-plinth, 120, 120))).point(lambda v: round(v*.76))
        wall.paste(strip, coords((0, 120-plinth)))
    if "pier" in acc:
        for x in (4, 113):
            solid((x, 0, x+1, 120), shade(background, -28))
            solid((x+1, 0, x+1.6, 120), shade(background, 10))
    if "recessed" in acc:
        for y in (8, 11, 99):
            solid((0, y, 120, y+.7), shade(background, -25))
            solid((0, y+.8, 120, y+1.1), shade(background, 15))
    if "cream-bands" in acc:
        for y in (14, 96):
            solid((0, y, 120, y+2.2), "#dfd7bf")
    if "cornice" in acc:
        for y, h, tone in ((3, 1, -22), (4.4, 2, 14), (7, .8, -14)):
            solid((0, y, 120, y+h), shade(background, tone))
    if not ground and "boards" in acc:
        solid((3, 0, 117, 120), "#dad8c9")
        for y in range(5, 120, 6):
            solid((3, y, 117, y+.55), "#b4b1a3")
    if not ground and "infill" in acc:
        solid((7, 14, 111, 108), "#c3bba4")
        for x in range(11, 111, 5):
            solid((x, 83, x+.45, 107), "#aaa48e")
    if not ground and "dark-infill" in acc:
        solid((9, 21, 111, 89), "#594d41")
        for x in range(11, 110, 3):
            solid((x, 21, x+.45, 89), "#463d36")
    if not ground and "spandrel" in acc:
        solid((11, 82, 109, 100), "#a69a82")

    def header(l, t, r):
        # A shallow soldier course, with a lightly cambered head on the ENKA bays.
        for x in range(round(l)-1, round(r)+1, 3):
            curve = 2.7*cos(pi*((x-l)/(r-l)-.5)) if "arch" in acc else 0
            solid((x, t-4.8-curve, x+2.4, t-1), shade(background, -8 + (x % 5)*3))

    def window(w):
        l,t,r,b = w.left,w.top,w.right,w.bottom
        if "surround" in acc or "architrave" in acc:
            surround = "#e0dcd1" if "surround" in acc else "#bbb7a7"
            solid((l-3, t-3, r+3, b+2), surround)
        if "arch" in acc or "header" in acc:
            header(l,t,r)
        solid((l-.9,t-.9,r+1,b+1.4), "#49473e")
        frame = "#514e46" if not ground and "boards" in acc else face.frame
        solid((l,t,r,b), frame)
        fill_glass((l+2.0,t+2.2,r-2,b-2.3))
        for fraction in w.mullions:
            x=l+(r-l)*fraction
            solid((x-.65,t+1,x+.85,b-1), frame)
        if w.transom:
            y=t+(b-t)*w.transom
            solid((l+1,y-.6,r-1,y+.75), frame)
        solid((l-1.6,b+1,r+1.6,b+2.9), "#9a9585")
        solid((l-1.6,b+1,r+1.6,b+1.6), "#c2bca9")

    if role == 2:
        door_w = round(120 * .95 / face.layout[0])
        l, r = (120 - door_w)//2, (120 + door_w)//2
        t = 120 - round(120 * 2.28 / face.layout[1])
        if "header" in acc or "arch" in acc:
            header(l-2, t-2, r+2)
        solid((l-2.8,t-2.8,r+2.8,120), "#5b5549")
        solid((l-1.8,t-1.8,r+1.8,118), face.frame)
        solid((l+.5,t+.5,r-.5,117), face.door)
        fill_glass((l+2,t+1,r-2,t+8))
        solid((l,t+8,r,t+9.4), face.frame)
        if "render" in acc or "cornice" in acc or "arch" in acc:
            fill_glass((l+4,t+14,r-4,t+38))
            solid((l+4,t+25,r-4,t+26), face.door)
            for x in (l+4,(l+r)//2+1):
                solid((x, t+46, x+door_w*.34, 111), shade(face.door, -14))
                solid((x+1, t+47, x+door_w*.34-1, 110), shade(face.door, 7))
        else:
            fill_glass((l+3,t+14,l+door_w*.39,103))
        solid((r-5.0,78,r-3.0,83), "#a29983")
        solid((r-7.5,78,r-3.2,79), "#ded7bf")
        solid((l+door_w*.47,91,r-4,92.5), "#302e2a")
        solid((l-3,117.6,r+3,120), "#aaa79c")
        if "canopy" in acc:
            solid((l-10,t-7,r+10,t-4), "#c9c4b8")
            solid((l-10,t-4,r+10,t-2.6), "#6d6659")
    elif role == 3:
        # A full-height glazed garden opening with a hinged leaf and matching sidelight.
        width = 120 * 1.78 / face.layout[0]
        l, r = (120-width)/2, (120+width)/2
        t = 120 - 120 * 2.15 / face.layout[1]
        middle = l + width * .51
        solid((l-2, t-2, r+2, 120), "#57534b")
        solid((l, t, r, 118), face.frame)
        fill_glass((l+2.8, t+3.3, r-2.8, 111))
        solid((middle-1.6, t+1, middle+1.6, 116), face.frame)
        if "arch" in acc or "render" in acc or "cornice" in acc:
            solid((l+1, t+18, r-1, t+19.5), face.frame)
        solid((l+2, 112, middle-1, 115), shade(face.frame, -25))
        solid((middle+.3, 74, middle+1.7, 81), "#57534b")
        solid((middle-3.1, 75.5, middle+1.2, 77), "#b4ae9e")
        solid((l-2, 117, r+2, 120), "#a5a298")
    else:
        for w in face.lower if ground else face.upper:
            window(w)
    if not ground and any(v.endswith("balcony") for v in acc):
        if "open-balcony" in acc:
            for x in range(4, 120, 5):
                solid((x, 65, x+.7, 108), "#726f61")
            solid((0, 65, 120, 67), "#635f52")
        else:
            color = "#995c50" if "red-balcony" in acc else "#c9c5b7"
            solid((0,76,120,107), color)
            for x in (5, 57, 110):
                solid((x,76,x+1,107), shade(color,-20))
            for x in (5, 110):
                solid((x,65,x+1.3,77), "#716e62")
            solid((0,65,120,66.6), "#66665c")
        solid((0,106,120,111), "#d4cfc0")
        solid((0,111,120,113), "#797567")
    return wall.resize((CONTENT, CONTENT), RESAMPLE), mask.resize((CONTENT, CONTENT), RESAMPLE)


def pad(tile):
    # Duplicate edge texels on all four sides to filter cleanly near a bay boundary.
    result = Image.new(tile.mode, (CELL, CELL))
    for x0, x1, left, right in ((0, GUTTER, 0, 1), (GUTTER, CELL-GUTTER, 0, CONTENT), (CELL-GUTTER, CELL, CONTENT-1, CONTENT)):
        for y0, y1, top, bottom in ((0, GUTTER, 0, 1), (GUTTER, CELL-GUTTER, 0, CONTENT), (CELL-GUTTER, CELL, CONTENT-1, CONTENT)):
            result.paste(tile.crop((left, top, right, bottom)).resize((x1-x0,y1-y0), Image.Resampling.NEAREST), (x0,y0))
    return result


def gallery(tiles):
    paper, ink, muted = "#f4f1e8", "#262b29", "#545e58"
    cols, col_w, row_h, margin = 4, 284, 192, 30
    page = Image.new("RGB", (margin*2+cols*col_w-12, 96+5*row_h+10), paper)
    draw = ImageDraw.Draw(page)
    def font(size):
        return ImageFont.load_default(size=size)
    draw.text((margin,18), "Ede  /  Residential facades", fill=ink, font=font(33))
    draw.text((margin,62), "20 local prototypes     ·     Street frontage (left) and garden entrance (right)", fill=muted, font=font(16))
    for i, (face, bays) in enumerate(zip(FACADES, tiles)):
        x, y = margin + (i % cols)*col_w, 99 + (i // cols)*row_h
        # The catalogue shows the same bays as the shader at their nominal physical aspect.
        floor_h = 63
        width = round(floor_h*face.layout[0]/face.layout[1])
        front_width = col_w - 21 - width
        count = ceil(front_width/width)
        front = Image.new("RGB", (width*count, floor_h*2))
        for col in range(count):
            front.paste(bays[1].resize((width, floor_h), RESAMPLE), (col*width, 0))
            lower = bays[2 if col == 1 else 0]
            front.paste(lower.resize((width, floor_h), RESAMPLE), (col*width, floor_h))
        left = (front.width - front_width)//2
        page.paste(front.crop((left, 0, left+front_width, front.height)), (x,y))
        for row, role in enumerate((1, 3)):
            page.paste(bays[role].resize((width, floor_h), RESAMPLE), (x+front_width+6, y+row*floor_h))
        draw.text((x,y+132), face.place, font=font(19), fill=ink)
        draw.text((x,y+157), face.subject, font=font(14), fill=muted)
    return page


def main():
    OUT.mkdir(exist_ok=True)
    colors = Image.new("RGB", (CELL*16,CELL*5))
    masks = Image.new("L", colors.size)
    profiles = ["// Generated by tools/build-ede-residential-facades.py. Pattern IDs are one-based.", "export const EDE_RESIDENTIAL_STYLES = {"]
    tiles = []
    with Image.open(SWATCHES/"brick.webp") as brick, Image.open(SWATCHES/"glass.webp") as glazing:
        for i, face in enumerate(FACADES):
            bays = []
            for role in range(4):
                color, mask = make_bay(face, role, brick, glazing, i)
                corner = (((i%4)*4+role)*CELL, (i//4)*CELL)
                colors.paste(pad(color),corner)
                masks.paste(pad(mask),corner)
                bays.append(color)
            tiles.append(bays)
            palette = ", ".join("0x%02x%02x%02x" % shade(face.wall,d) for d in (0,-6,5))
            profiles.append(f"  {face.key}: {{ pattern: {i+1}, palette: [{palette}], layout: {json.dumps(face.layout)} }},")
    (ROOT/"js/ede-residential-styles.js").write_text("\n".join([*profiles, "};", ""]))
    colors.save(OUT/"color.webp", quality=94, method=6)
    masks.save(OUT/"glass.png", optimize=True)
    gallery(tiles).save(OUT/"preview.webp", quality=92, method=6)


if __name__ == "__main__":
    main()
