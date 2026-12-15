"""Stamp a viewer-specific watermark onto a page image as it is served.

A web page cannot stop the operating system taking a screenshot or a phone camera photographing
the screen. What it can do is make every copy traceable: each lesson-file page is stamped, at
request time, with the name and email of the person viewing it, so a shared screenshot shows
whose account it came from. The stamp is burned into the pixels, so it can't be removed in the
browser's developer tools. The stored page images stay clean.
"""

from __future__ import annotations

from functools import lru_cache
from io import BytesIO

from PIL import Image, ImageDraw, ImageFont

OPACITY = 40  # of 255: visible on a screenshot, faint enough to read through
ANGLE = 28
WEBP_QUALITY = 85
WEBP_METHOD = 2  # fast enough per request; ~the same size as the stored image


@lru_cache(maxsize=256)
def _stamp(text: str, font_size: int) -> Image.Image:
    """One rotated copy of the text on a transparent tile (small, so it's cheap to cache)."""
    font = ImageFont.load_default(size=font_size)
    lines = text.split("\n")
    probe = ImageDraw.Draw(Image.new("L", (1, 1)))
    boxes = [probe.textbbox((0, 0), line, font=font) for line in lines]
    width = max(b[2] - b[0] for b in boxes) + 8
    line_height = max(b[3] - b[1] for b in boxes) + font_size // 3
    tile = Image.new("RGBA", (width, line_height * len(lines) + 8), (0, 0, 0, 0))
    draw = ImageDraw.Draw(tile)
    for i, line in enumerate(lines):
        draw.text((4, 4 + i * line_height), line, font=font, fill=(90, 90, 90, OPACITY))
    return tile.rotate(ANGLE, expand=True, resample=Image.Resampling.BICUBIC)


def stamp_image(data: bytes, text: str) -> bytes:
    """Return `data` (any Pillow-readable image) as WebP with `text` tiled across it."""
    with Image.open(BytesIO(data)) as source:
        image = source.convert("RGBA")
    font_size = max(14, image.width // 50)
    stamp = _stamp(text, font_size)
    layer = Image.new("RGBA", image.size, (0, 0, 0, 0))
    step_x = stamp.width + font_size * 3
    step_y = stamp.height + font_size * 2
    for row, y in enumerate(range(-stamp.height // 2, image.height, step_y)):
        offset = (step_x // 2) * (row % 2)  # brick pattern, so no clean strip is left uncovered
        for x in range(-step_x + offset, image.width, step_x):
            layer.paste(stamp, (x, y))  # tiles never overlap, and paste clips at the edges
    out = BytesIO()
    stamped = Image.alpha_composite(image, layer).convert("RGB")
    stamped.save(out, format="WEBP", quality=WEBP_QUALITY, method=WEBP_METHOD)
    return out.getvalue()
