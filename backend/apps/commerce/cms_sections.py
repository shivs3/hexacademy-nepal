"""Page-builder section for offer packages: the homepage slider. Registered
with the CMS when the app loads. The section stores package ids (or just "use
the packages marked for the slider"); package data is looked up when the page
is served, so only published packages ever appear."""

from django.db.models import Q

from apps.cms.sections import HEADING, INTRO, Field, Reference, SectionType, register_reference, register_section_type

from . import packages as service
from .models import Package

MAX_SLIDES = 12


def _package_options(search: str, ids: set[int] | None = None):
    qs = Package.objects.order_by("position", "title")
    if ids is not None:
        qs = qs.filter(pk__in=ids)
    else:
        qs = qs.exclude(status=Package.Status.ARCHIVED)
    if search:
        qs = qs.filter(Q(title__icontains=search) | Q(slug__icontains=search))
    return [{"id": p.pk, "label": p.title, "description": p.get_status_display()} for p in qs[:30]]


def _cards(rows) -> list[dict]:
    """Same shape as the public packages API: run through its serializer so
    money is a "2500.00" string (raw Decimals would reach the page as floats)."""
    from .package_api import PackageCardSerializer

    cards = [c for c in (service.card(p) for p in rows) if c["course_count"] + c["exam_count"] > 0]
    return list(PackageCardSerializer(cards, many=True).data)


def _resolve_slider(data: dict) -> dict:
    published = service.published_packages()
    if data.get("source") == "chosen":
        ids = data.get("packages") or []
        by_id = {p.pk: p for p in published.filter(pk__in=ids)}
        rows = [by_id[i] for i in ids if i in by_id]
    else:
        rows = list(service.placement(published, "slider")[:MAX_SLIDES])
    return {**data, "packages": _cards(rows)}


SLIDER = SectionType(
    "package_slider",
    "Offer packages slider",
    "A slider of published offer packages (courses and exams sold together).",
    (
        HEADING,
        INTRO,
        Field(
            "source",
            "select",
            "Show",
            choices=(
                ("slider", "Packages marked “Show in the homepage slider”"),
                ("chosen", "Packages I choose below"),
            ),  # fmt: skip
            default="slider",
        ),
        Field(
            "packages",
            "refs",
            "Packages",
            ref="package",
            max_items=MAX_SLIDES,
            help="Used when you choose the packages. Only published packages are shown to visitors.",
        ),  # fmt: skip
        Field("autoplay", "boolean", "Move to the next slide automatically", default=True),
        Field("interval", "integer", "Seconds per slide", default=6, min_value=3, max_value=20),
    ),
    resolve=_resolve_slider,
)


def register():
    register_reference(
        Reference(
            "package",
            existing_ids=lambda ids: set(Package.objects.filter(pk__in=ids).values_list("pk", flat=True)),
            options=_package_options,
        )
    )
    register_section_type(SLIDER)
