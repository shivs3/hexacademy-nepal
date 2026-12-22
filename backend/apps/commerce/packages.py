"""Offer packages: several courses and exams sold together at one price.

Staff build a package from existing courses and exams, set its price (and an
optional offer price) and publish it. Visitors only ever see published
packages, and inside them only published courses and exams. A learner asks
for a package through the access-request form; approving that request grants
every course and exam in it (see access_requests.approve). The price is read
from the server at request time, never from the browser.
"""

from __future__ import annotations

from decimal import Decimal

from django.db import IntegrityError, transaction
from django.db.models import Prefetch, Q, QuerySet
from django.utils import timezone

from apps.assessments.models import Exam, ExamAccess
from apps.audit import services as audit
from apps.catalog.models import Course
from apps.cms.media import media_payload
from apps.learning.models import Enrollment
from common.exceptions import ConflictError, DomainError

from .models import ZERO, Package, PackageCourse, PackageExam

MAX_ITEMS = 1000

CONTENT_FIELDS = (
    "title", "slug", "summary", "description", "image", "badge", "price", "offer_price", "offer_ends_at",
    "show_in_slider", "show_in_notices", "position",
)  # fmt: skip


def with_items(qs: QuerySet[Package]) -> QuerySet[Package]:
    return qs.select_related("image").prefetch_related(
        Prefetch("course_links", queryset=PackageCourse.objects.select_related("course", "course__thumbnail")),
        Prefetch("exam_links", queryset=PackageExam.objects.select_related("exam")),
    )


def published_packages() -> QuerySet[Package]:
    return with_items(Package.objects.filter(status=Package.Status.PUBLISHED))


def placement(qs: QuerySet[Package], where: str) -> QuerySet[Package]:
    if where == "slider":
        return qs.filter(show_in_slider=True)
    if where == "notices":
        return qs.filter(show_in_notices=True)
    return qs


# --- Items -----------------------------------------------------------------------------


def courses_of(package: Package) -> list[Course]:
    return [link.course for link in package.course_links.all()]


def exams_of(package: Package) -> list[Exam]:
    return [link.exam for link in package.exam_links.all()]


def public_courses(package: Package) -> list[Course]:
    return [c for c in courses_of(package) if c.status == Course.Status.PUBLISHED]


def public_exams(package: Package) -> list[Exam]:
    return [e for e in exams_of(package) if e.status == Exam.Status.PUBLISHED]


def unavailable_items(package: Package) -> list[str]:
    """Titles of items a learner could not be given right now."""
    return [c.title for c in courses_of(package) if c.status != Course.Status.PUBLISHED] + [
        e.title for e in exams_of(package) if e.status != Exam.Status.PUBLISHED
    ]


def separate_value(package: Package, now=None) -> Decimal:
    """What the published items cost bought one by one today (0 for items not
    sold on their own). Shown as "worth" only when it is above the package price."""
    now = now or timezone.now()
    total = sum((c.current_price(now) for c in public_courses(package)), ZERO)
    return total + sum((e.current_price(now) for e in public_exams(package) if e.offered_on_its_own), ZERO)


def card(package: Package, now=None) -> dict:
    now = now or timezone.now()
    courses, exams = public_courses(package), public_exams(package)
    value = separate_value(package, now)
    current = package.current_price(now)
    return {
        "id": package.pk,
        "slug": package.slug,
        "title": package.title,
        "summary": package.summary,
        "badge": package.badge,
        "image": media_payload(package.image) if package.image_id else None,
        "currency": "NPR",
        "price": package.price,
        "current_price": current,
        "offer_ends_at": package.offer_ends_at if package.offer_is_live(now) else None,
        "separate_value": value if value > current else None,
        "course_count": len(courses),
        "exam_count": len(exams),
        "courses": [{"slug": c.slug, "title": c.title} for c in courses],
        "exams": [{"slug": e.slug, "title": e.title} for e in exams],
    }


def missing_for(user, package: Package) -> tuple[list[Course], list[Exam]]:
    """Published items in the package the user does not hold yet. An exam that
    belongs to a course the user is enrolled in counts as held."""
    courses, exams = public_courses(package), public_exams(package)
    enrolled = set(
        Enrollment.objects.filter(
            user=user, status=Enrollment.Status.ACTIVE, course_id__in=[c.pk for c in courses]
            + [e.course_id for e in exams if e.course_id]
        ).values_list("course_id", flat=True)
    )  # fmt: skip
    granted = set(
        ExamAccess.objects.filter(
            user=user, status=ExamAccess.Status.ACTIVE, exam_id__in=[e.pk for e in exams]
        ).values_list("exam_id", flat=True)
    )
    return (
        [c for c in courses if c.pk not in enrolled],
        [e for e in exams if e.pk not in granted and e.course_id not in enrolled],
    )


# --- Staff -----------------------------------------------------------------------------


def _check_publishable(package: Package, courses: list[Course], exams: list[Exam]) -> None:
    if not courses and not exams:
        raise DomainError("Add at least one course or exam before publishing.", code="package_empty")
    drafts = [c.title for c in courses if c.status != Course.Status.PUBLISHED]
    drafts += [e.title for e in exams if e.status != Exam.Status.PUBLISHED]
    if drafts:
        raise DomainError(
            "Publish these first, or take them out of the package: " + ", ".join(drafts[:5]),
            code="package_items_unpublished",
        )


def _set_items(package: Package, courses: list[Course], exams: list[Exam]) -> None:
    PackageCourse.objects.filter(package=package).delete()
    PackageExam.objects.filter(package=package).delete()
    PackageCourse.objects.bulk_create(
        PackageCourse(package=package, course=c, position=i) for i, c in enumerate(courses)
    )
    PackageExam.objects.bulk_create(PackageExam(package=package, exam=e, position=i) for i, e in enumerate(exams))


@transaction.atomic
def save_package(
    package: Package,
    *,
    data: dict,
    courses: list[Course] | None,
    exams: list[Exam] | None,
    status: str | None,
    actor,
    request=None,
) -> Package:
    """Create or update a package. `courses`/`exams` None keeps the current
    items; `status` None keeps the current status. Publishing checks that
    every item is published."""
    creating = package.pk is None
    if not creating:
        package = Package.objects.select_for_update().get(pk=package.pk)
    for key, value in data.items():
        if key in CONTENT_FIELDS:
            setattr(package, key, value)
    if creating:
        package.created_by = actor
    package.updated_by = actor
    if courses is None:
        courses = courses_of(package) if not creating else []
    if exams is None:
        exams = exams_of(package) if not creating else []
    if len(courses) + len(exams) > MAX_ITEMS:
        raise DomainError(f"A package can hold at most {MAX_ITEMS} courses and exams.", code="package_too_big")
    before = package.status
    new_status = status or package.status
    if new_status == Package.Status.PUBLISHED:
        _check_publishable(package, courses, exams)
        if package.published_at is None:
            package.published_at = timezone.now()
    package.status = new_status
    try:
        with transaction.atomic():
            package.save()
    except IntegrityError as exc:
        raise ConflictError("A package with this link (slug) already exists.", code="slug_taken") from exc
    _set_items(package, courses, exams)
    action = "created" if creating else "updated"
    audit.record(
        f"commerce.package_{action}",
        actor=actor,
        target=package,
        request=request,
        status=package.status,
        courses=len(courses),
        exams=len(exams),
        price=str(package.price),
        offer_price=str(package.offer_price) if package.offer_price is not None else "",
    )
    if before != package.status and not creating:
        audit.record(f"commerce.package_{package.status}", actor=actor, target=package, request=request)
    return package


@transaction.atomic
def delete_package(package: Package, *, actor, request=None) -> None:
    if package.requests.filter(status__in=["approved", "pending"]).exists():
        raise ConflictError(
            "Learners have requested or bought this package. Archive it instead, so their records keep pointing at it.",
            code="package_in_use",
        )
    audit.record("commerce.package_deleted", actor=actor, target=package, request=request, title=package.title)
    package.delete()


def search_filter(qs: QuerySet[Package], term: str) -> QuerySet[Package]:
    term = term.strip()[:100]
    return qs.filter(Q(title__icontains=term) | Q(slug__icontains=term) | Q(summary__icontains=term)) if term else qs
