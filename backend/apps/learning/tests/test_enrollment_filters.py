"""My courses: search, progress filter, sorting and paging."""

import pytest

from apps.catalog.models import Lesson
from apps.learning.services import enroll_free

pytestmark = pytest.mark.django_db
URL = "/api/v1/me/enrollments/"


def titles(client, **params):
    res = client.get(URL, params)
    assert res.status_code == 200
    return [row["course"]["title"] for row in res.json()["results"]]


def complete(client, course):
    for lesson in Lesson.objects.filter(course=course).order_by("position"):
        res = client.post(f"/api/v1/lessons/{lesson.pk}/progress/", {"completed": True}, format="json")
        assert res.status_code == 200


def test_progress_filter_search_and_sort(client_for, make_course):
    student = client_for()
    fresh, started, done = (make_course(title=t) for t in ("Python Basics", "Machine Learning", "Advanced Python"))
    for course in (fresh, started, done):
        enroll_free(student.user, course)
    first = Lesson.objects.filter(course=started).order_by("position").first()
    student.post(f"/api/v1/lessons/{first.pk}/progress/", {"completed": True}, format="json")
    complete(student, done)

    assert titles(student, progress="not_started") == ["Python Basics"]
    assert titles(student, progress="in_progress") == ["Machine Learning"]
    assert titles(student, progress="completed") == ["Advanced Python"]
    assert sorted(titles(student, search="python")) == ["Advanced Python", "Python Basics"]
    assert titles(student, ordering="title") == ["Advanced Python", "Machine Learning", "Python Basics"]
    assert student.get(URL, {"progress": "half"}).status_code == 400
    assert student.get(URL, {"ordering": "price"}).status_code == 400


def test_all_enrollments_reachable_and_private(client_for, make_course):
    student, other = client_for(), client_for()
    for _ in range(15):
        enroll_free(student.user, make_course(lessons=1))
    enroll_free(other.user, make_course(lessons=1))
    pages = [student.get(URL, {"page_size": 12, "page": p}).json() for p in (1, 2)]
    assert pages[0]["count"] == 15 and pages[0]["total_pages"] == 2
    assert len({row["id"] for page in pages for row in page["results"]}) == 15
    assert other.get(URL).json()["count"] == 1
