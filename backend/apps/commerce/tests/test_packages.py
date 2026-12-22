"""Offer packages: admin authoring, public listing, checkout requests and approval."""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.core.management import call_command
from django.core.management.base import CommandError
from django.utils import timezone
from rest_framework.test import APIClient

from apps.accounts import roles
from apps.assessments.models import Exam, ExamAccess
from apps.audit.models import AuditLog
from apps.cms.models import Page
from apps.commerce.models import AccessRequest, Package
from apps.learning.models import Enrollment

pytestmark = pytest.mark.django_db

ADMIN = "/api/v1/admin/commerce/packages/"
FORM = {"full_name": "Sita Sharma", "phone": "+977 9800000000", "payment_reference": "eSewa 12345"}


@pytest.fixture
def make_exam(db):
    counter = iter(range(1, 1000))

    def _make(status="published", price="200", **extra):
        n = next(counter)
        return Exam.objects.create(
            title=extra.pop("title", f"Mock exam {n}"), slug=f"mock-{n}", duration_minutes=30, status=status,
            published_at=timezone.now() if status == "published" else None, price=Decimal(price), **extra,
        )  # fmt: skip

    return _make


@pytest.fixture
def editor(client_for):
    return client_for(roles.CONTENT_EDITOR)


@pytest.fixture
def items(make_course, make_exam):
    return {
        "courses": [make_course(price=Decimal("1500")), make_course(price=Decimal("1000"))],
        "exams": [make_exam(price="300")],
    }


def create(client, items, expect=201, **extra):
    body = {
        "title": "Engineering starter pack",
        "summary": "Two courses and a mock exam.",
        "price": "2500.00",
        "courses": [c.pk for c in items["courses"]],
        "exams": [e.pk for e in items["exams"]],
        **extra,
    }
    res = client.post(ADMIN, body, format="json")
    assert res.status_code == expect, res.content
    return res.json()


def request_package(client, slug, expect=201, **extra):
    res = client.post("/api/v1/access-requests/", {**FORM, "package": slug, **extra}, format="json")
    assert res.status_code == expect, res.content
    data = res.json()
    if expect == 201:
        data["id"] = AccessRequest.objects.get(number=data["number"]).pk
    return data


def test_editor_creates_and_publishes_a_package(editor, items):
    data = create(editor, items, offer_price="1999.00", badge="New year offer")
    assert data["slug"] == "engineering-starter-pack"
    assert data["status"] == "draft"
    assert [c["id"] for c in data["course_items"]] == [c.pk for c in items["courses"]]
    assert data["separate_value"] == "2800.00"
    assert data["current_price"] == "1999.00" and data["offer_is_live"] is True
    assert AuditLog.objects.filter(action="commerce.package_created").exists()

    res = editor.patch(f"{ADMIN}{data['id']}/", {"status": "published"}, format="json")
    assert res.status_code == 200, res.content
    assert res.json()["status"] == "published"
    assert Package.objects.get(pk=data["id"]).published_at is not None
    assert AuditLog.objects.filter(action="commerce.package_published").exists()


@pytest.mark.parametrize("role,allowed", [(roles.FINANCE_MANAGER, True), (roles.SUPPORT_STAFF, False), (None, False)])
def test_package_admin_permissions(client_for, items, role, allowed):
    client = client_for(role) if role else client_for()
    assert client.get(ADMIN).status_code == (200 if allowed else 403)
    create(client, items, expect=201 if allowed else 403)


def test_publish_needs_items_and_published_items(editor, items, make_course):
    empty = create(editor, {"courses": [], "exams": []})
    res = editor.patch(f"{ADMIN}{empty['id']}/", {"status": "published"}, format="json")
    assert res.status_code in (400, 409) and res.json()["error"]["code"] == "package_empty"

    draft_course = make_course(status="draft", price=Decimal("500"))
    mixed = create(editor, {**items, "courses": [draft_course]}, title="Mixed")
    res = editor.patch(f"{ADMIN}{mixed['id']}/", {"status": "published"}, format="json")
    assert res.status_code in (400, 409) and res.json()["error"]["code"] == "package_items_unpublished"


def test_price_and_offer_validation(editor, items):
    res = editor.post(ADMIN, {"title": "Bad", "price": "0", "courses": [items["courses"][0].pk]}, format="json")
    assert res.status_code == 400
    create(editor, items, expect=400, offer_price="2500.00")  # offer must be below the price
    create(editor, items, expect=400, offer_ends_at=(timezone.now() + timedelta(days=1)).isoformat())
    create(editor, items, expect=400, courses=[items["courses"][0].pk, items["courses"][0].pk])


def test_slug_conflict(editor, items):
    create(editor, items)
    res = editor.post(ADMIN, {"title": "Other", "slug": "engineering-starter-pack", "price": "10"}, format="json")
    assert res.status_code in (400, 409)


def test_public_list_hides_drafts_and_filters_placement(editor, items):
    published = create(editor, items, status="published")
    create(editor, items, title="Hidden draft")
    noticed = create(editor, items, title="Notice pack", status="published", show_in_slider=False, show_in_notices=True)

    anon = APIClient()
    slugs = [p["slug"] for p in anon.get("/api/v1/packages/").json()]
    assert set(slugs) == {published["slug"], noticed["slug"]}
    assert [p["slug"] for p in anon.get("/api/v1/packages/?placement=slider").json()] == [published["slug"]]
    assert [p["slug"] for p in anon.get("/api/v1/packages/?placement=notices").json()] == [noticed["slug"]]
    assert anon.get("/api/v1/packages/hidden-draft/").status_code == 404

    detail = anon.get(f"/api/v1/packages/{published['slug']}/").json()
    assert detail["course_count"] == 2 and detail["exam_count"] == 1
    assert len(detail["course_cards"]) == 2 and detail["exam_details"][0]["slug"] == items["exams"][0].slug


def test_expired_offer_falls_back_to_full_price(editor, items):
    data = create(
        editor, items, status="published", offer_price="1999.00",
        offer_ends_at=(timezone.now() + timedelta(days=1)).isoformat(),
    )  # fmt: skip
    Package.objects.filter(pk=data["id"]).update(offer_ends_at=timezone.now() - timedelta(minutes=1))
    card = APIClient().get(f"/api/v1/packages/{data['slug']}/").json()
    assert card["current_price"] == "2500.00" and card["offer_ends_at"] is None


def test_checkout_item_and_request_use_server_price(editor, client_for, items):
    data = create(editor, items, status="published", offer_price="1999.00")
    learner = client_for()
    item = learner.get(f"/api/v1/checkout/item/?package={data['slug']}").json()
    assert item["kind"] == "package" and item["price"] == "1999.00"
    assert len(item["includes"]) == 3 and item["has_everything"] is False

    req = request_package(learner, data["slug"], price="1")
    assert req["price"] == "1999.00" and req["kind"] == "package"
    request_package(learner, data["slug"], expect=409)  # one pending request per package


def test_draft_package_cannot_be_requested(editor, client_for, items):
    data = create(editor, items)
    request_package(client_for(), data["slug"], expect=404)


def test_approval_grants_every_course_and_exam(editor, client_for, items):
    data = create(editor, items, status="published")
    learner = client_for()
    req = request_package(learner, data["slug"])
    finance = client_for(roles.FINANCE_MANAGER)
    res = finance.post(f"/api/v1/admin/commerce/requests/{req['id']}/approve/", {"note": "Paid"}, format="json")
    assert res.status_code == 200, res.content
    for course in items["courses"]:
        assert Enrollment.objects.filter(user=learner.user, course=course).exists()
    assert ExamAccess.objects.filter(user=learner.user, exam=items["exams"][0]).exists()
    assert AuditLog.objects.filter(action="commerce.package_granted").exists()

    item = learner.get(f"/api/v1/checkout/item/?package={data['slug']}").json()
    assert item["has_everything"] is True
    # Now the learner holds everything, so a second request is refused.
    request_package(learner, data["slug"], expect=409)


def test_unpublished_item_blocks_approval(editor, client_for, items):
    data = create(editor, items, status="published")
    learner = client_for()
    req = request_package(learner, data["slug"])
    Exam.objects.filter(pk=items["exams"][0].pk).update(status="closed")
    finance = client_for(roles.FINANCE_MANAGER)
    res = finance.post(f"/api/v1/admin/commerce/requests/{req['id']}/approve/", {}, format="json")
    assert res.status_code in (400, 409)
    assert AccessRequest.objects.get(pk=req["id"]).status == "pending"
    assert not Enrollment.objects.filter(user=learner.user).exists()


def test_delete_blocked_while_requests_exist(editor, client_for, items):
    data = create(editor, items, status="published")
    request_package(client_for(), data["slug"])
    res = editor.delete(f"{ADMIN}{data['id']}/")
    assert res.status_code == 409 and res.json()["error"]["code"] == "package_in_use"

    spare = create(editor, items, title="Spare")
    assert editor.delete(f"{ADMIN}{spare['id']}/").status_code == 204
    assert AuditLog.objects.filter(action="commerce.package_deleted").exists()


def slider_page(editor, sections, publish=True):
    from apps.cms.tests.conftest import HERO

    res = editor.post(
        "/api/v1/admin/cms/pages/", {"title": "Home", "slug": "home", "sections": [HERO, *sections]}, format="json"
    )
    assert res.status_code == 201, res.content
    page_id = res.json()["id"]
    if publish:
        assert editor.post(f"/api/v1/admin/cms/pages/{page_id}/publish/", {}, format="json").status_code == 200
    Page.objects.filter(pk=page_id).update(is_home=True)
    return page_id


def test_slider_section_resolves_published_packages_only(editor, items):
    live = create(editor, items, status="published")
    create(editor, items, title="Draft pack")
    slider_page(editor, [{"type": "package_slider", "data": {"heading": "Offers", "source": "slider"}}])
    body = APIClient().get("/api/v1/pages/home/").json()
    section = next(s for s in body["sections"] if s["type"] == "package_slider")
    assert [p["slug"] for p in section["data"]["packages"]] == [live["slug"]]
    card = section["data"]["packages"][0]
    # Money must arrive as strings, like the packages API; the page crashed on floats.
    assert card["price"] == "2500.00" and card["current_price"] == "2500.00"
    assert card["separate_value"] == "2800.00"


def test_add_package_slider_command(editor):
    page_id = slider_page(editor, [])
    call_command("add_package_slider")
    page = Page.objects.get(pk=page_id)
    assert [s["type"] for s in page.sections] == ["hero", "package_slider"]
    body = APIClient().get("/api/v1/pages/home/").json()
    assert [s["type"] for s in body["sections"]] == ["hero", "package_slider"]
    call_command("add_package_slider")  # idempotent
    assert len(Page.objects.get(pk=page_id).sections) == 2


def test_add_package_slider_refuses_unpublished_edits(editor):
    page_id = slider_page(editor, [])
    editor.patch(f"/api/v1/admin/cms/pages/{page_id}/", {"title": "Home (draft)"}, format="json")
    with pytest.raises(CommandError):
        call_command("add_package_slider")


def test_package_holds_more_than_fifty_items(editor, make_exam, monkeypatch):
    from apps.commerce import packages

    assert packages.MAX_ITEMS == 1000
    exams = [make_exam() for _ in range(60)]
    data = create(editor, {"courses": [], "exams": exams})
    assert len(data["exam_items"]) == 60
    monkeypatch.setattr(packages, "MAX_ITEMS", 59)
    res = editor.patch(f"{ADMIN}{data['id']}/", {"exams": [e.pk for e in exams]}, format="json")
    assert res.status_code == 400
    assert res.json()["error"]["code"] == "package_too_big"


def test_options_carry_each_items_category(editor, make_exam):
    from apps.assessments.models import ExamCategory

    parent = ExamCategory.objects.create(name="NRB", slug="nrb")
    section = ExamCategory.objects.create(name="Paper I", slug="nrb-paper-1", parent=parent)
    make_exam(title="Filed exam", category=section)
    make_exam(title="Loose exam")
    exams = {e["title"]: e for e in editor.get("/api/v1/admin/commerce/package-options/").json()["exams"]}
    assert exams["Filed exam"]["category"] == "NRB › Paper I"
    assert exams["Loose exam"]["category"] == ""
