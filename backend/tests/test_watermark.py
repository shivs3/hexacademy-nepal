from io import BytesIO

from django.contrib.auth.models import AnonymousUser
from PIL import Image

from apps.catalog.resources import watermark_text
from common.watermark import stamp_image


def _white_page(size=(800, 1131)) -> bytes:
    buf = BytesIO()
    Image.new("RGB", size, "white").save(buf, format="WEBP")
    return buf.getvalue()


def test_stamp_covers_the_whole_page_faintly():
    out = Image.open(BytesIO(stamp_image(_white_page(), "Asha Rai · asha@example.com\nHexacademy Nepal")))
    assert out.format == "WEBP" and out.size == (800, 1131)
    gray = out.convert("L")
    # Marked in every quarter of the page, so cropping a corner doesn't remove it...
    for box in [(0, 0, 400, 565), (400, 0, 800, 565), (0, 565, 400, 1131), (400, 565, 800, 1131)]:
        assert gray.crop(box).getextrema()[0] < 250
    # ...but faint: nothing near black, so the page stays readable.
    assert gray.getextrema()[0] > 150


def test_watermark_names_the_viewer(make_user):
    user = make_user()
    text = watermark_text(user)
    assert user.email in text and f"#{user.pk}" in text and "NPT" in text
    assert "free preview" in watermark_text(AnonymousUser())
