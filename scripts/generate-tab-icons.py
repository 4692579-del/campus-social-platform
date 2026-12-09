"""Export the personal profile and inbox placeholder PNG icons (Pillow)."""
from pathlib import Path
from math import cos, sin, radians
from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[1] / 'miniprogram/images/tab-bar'
OUT.mkdir(parents=True, exist_ok=True)
SCALE = 6


def export(name, color, suffix=''):
    image = Image.new('RGBA', (64 * SCALE, 64 * SCALE))
    draw = ImageDraw.Draw(image)
    width = 4.5 * SCALE

    def line(points, closed=False):
        points = [(round(x * SCALE), round(y * SCALE)) for x, y in points]
        draw.line(points + ([points[0]] if closed else []), fill=color, width=round(width), joint='curve')
        for x, y in points:
            r = width / 2
            draw.ellipse((x-r, y-r, x+r, y+r), fill=color)

    def arc(cx, cy, rx, ry, start, end):
        return [(cx + rx*cos(radians(a)), cy + ry*sin(radians(a)))
                for a in range(start, end + 1, 5)]

    if name == 'messages':
        line([(15, 10), (49, 10)] + arc(49, 17, 7, 7, 270, 360) +
             [(56, 39)] + arc(49, 39, 7, 7, 0, 90) +
             [(27, 46), (15, 56), (15, 46)] + arc(15, 39, 7, 7, 90, 180) +
             [(8, 17)] + arc(15, 17, 7, 7, 180, 270), closed=True)
        for x in (23, 32, 41):
            r = 2 * SCALE
            draw.ellipse((x*SCALE-r, 28*SCALE-r, x*SCALE+r, 28*SCALE+r), fill=color)
    elif name == 'posts':
        draw.rounded_rectangle((10*SCALE, 8*SCALE, 54*SCALE, 56*SCALE), radius=9*SCALE, outline=color, width=round(width))
        line([(22, 24), (42, 24)])
        line([(22, 36), (35, 36)])
    image.resize((128, 128), Image.Resampling.LANCZOS).save(OUT / f'{name}{suffix}.png')


export('posts', '#777C88')
export('posts', '#4775FA', '-active')
export('messages', '#4775FA', '-active')
