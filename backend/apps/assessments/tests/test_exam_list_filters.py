"""Learner exam list: search, "in my account" scope, open/upcoming/closed and paging."""

from datetime import timedelta
from decimal import Decimal

import pytest
from django.utils import timezone

from apps.assessments import access
from apps.learning.services import enroll_free

pytestmark = pytest.mark.django_db
URL = "/api/v1/exams/"


def titles(client, **params):
    res = client.get(URL, params)
    assert res.status_code == 200
    return [row["title"] for row in res.json()["results"]]


def test_scope_mine_lists_course_granted_and_attempted_exams_only(client_for, make_exam, make_course, make_user):
    learner = client_for()
    course = make_course()
    enroll_free(learner.user, course)
    from_course = make_exam(course=course, title="From my course")
    granted = make_exam(price=Decimal("200"), title="Given by staff")
    access.grant(learner.user, granted, actor=make_user("support_staff"))
    tried = make_exam(title="Tried once")
    assert learner.post(f"/api/v1/exams/{tried.slug}/attempts/").status_code == 201
    make_exam(title="Free in the catalog")
    make_exam(price=Decimal("300"), title="Paid in the catalog")

    assert sorted(titles(learner, scope="mine")) == sorted([from_course.title, granted.title, tried.title])
    assert len(titles(learner)) == 5  # default "all" is unchanged


def test_state_filters_and_open_exams_come_first(client_for, make_exam):
    now = timezone.now()
    learner = client_for()
    make_exam(title="Closed by staff", status="closed")
    make_exam(title="Ended", closes_at=now - timedelta(days=1), opens_at=now - timedelta(days=3))
    make_exam(title="Opens next week", opens_at=now + timedelta(days=7))
    make_exam(title="Closes soon", closes_at=now + timedelta(hours=2))
    make_exam(title="Always open")

    assert titles(learner) == ["Closes soon", "Always open", "Opens next week", "Ended", "Closed by staff"]
    assert titles(learner, state="open") == ["Closes soon", "Always open"]
    assert titles(learner, state="upcoming") == ["Opens next week"]
    assert sorted(titles(learner, state="closed")) == ["Closed by staff", "Ended"]


def test_search_kind_and_bad_values(client_for, make_exam, make_course):
    learner = client_for()
    course = make_course(title="Loksewa Preparation")
    enroll_free(learner.user, course)
    make_exam(title="Physics mock", kind="practice")
    make_exam(title="Chemistry final", kind="formal", course=course)

    assert titles(learner, search="physics") == ["Physics mock"]
    assert titles(learner, search="loksewa") == ["Chemistry final"]  # matches the course title
    assert titles(learner, kind="formal") == ["Chemistry final"]
    for bad in ({"state": "soon"}, {"scope": "everyone"}, {"kind": "quiz"}):
        assert learner.get(URL, bad).status_code == 400


def test_every_exam_is_reachable_page_by_page(client_for, make_exam):
    learner = client_for()
    for _ in range(25):
        make_exam(questions=1)
    first = learner.get(URL, {"page_size": 12}).json()
    assert first["count"] == 25 and first["total_pages"] == 3
    pages = [learner.get(URL, {"page_size": 12, "page": page}).json()["results"] for page in (1, 2, 3)]
    seen = {row["id"] for rows in pages for row in rows}
    assert len(seen) == 25
