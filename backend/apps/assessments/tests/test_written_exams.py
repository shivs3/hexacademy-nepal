"""Written exams: PDF answer sheets, the upload window, reviewer assignment,
marking, result release and bulk category changes."""

import json
from datetime import timedelta
from decimal import Decimal

import pytest
from django.core.files.uploadedfile import SimpleUploadedFile
from django.utils import timezone

from apps.accounts import roles
from apps.assessments.models import (
    AnswerSheet,
    AttemptAnswer,
    Exam,
    ExamAttempt,
    ExamCategory,
    ExamQuestion,
    WrittenReview,
)
from apps.audit.models import AuditLog
from apps.notifications.models import Notification

pytestmark = pytest.mark.django_db

REVIEWS = "/api/v1/admin/assessments/reviews/"


@pytest.fixture
def make_written_exam(make_question):
    def _make(*, questions=2, marks="5", course=None, **config):
        exam = Exam.objects.create(
            title=config.pop("title", "Essay paper"),
            slug=config.pop("slug", f"essay-{ExamQuestion.objects.count()}-{Exam.objects.count()}"),
            format=Exam.Format.WRITTEN,
            duration_minutes=config.pop("duration_minutes", 60),
            upload_minutes=config.pop("upload_minutes", 15),
            status=Exam.Status.PUBLISHED,
            published_at=timezone.now(),
            course=course,
            instructions="<p>Write on paper, scan and upload one PDF.</p>",
            **config,
        )
        for i in range(questions):
            q = make_question(kind="written", options=(), correct=(), marks=marks)
            ExamQuestion.objects.create(exam=exam, question=q, position=i, marks=Decimal(marks))
        return exam

    return _make


def start(client, exam):
    res = client.post(f"/api/v1/exams/{exam.slug}/attempts/")
    assert res.status_code == 201, res.content
    return res.json()


def upload(client, attempt_id, content, name="answers.pdf"):
    return client.put(
        f"/api/v1/attempts/{attempt_id}/answer-sheet/",
        {"file": SimpleUploadedFile(name, content, content_type="application/pdf")},
        format="multipart",
    )


def submitted_attempt(client, exam, pdf, capture):
    body = start(client, exam)
    with capture(execute=True):
        assert upload(client, body["id"], pdf).status_code == 200
    assert client.post(f"/api/v1/attempts/{body['id']}/submit/").status_code == 200
    return ExamAttempt.objects.get(pk=body["id"])


# --- Learner side --------------------------------------------------------------------


def test_written_attempt_adds_the_upload_window_and_hides_the_marking_guide(client_for, make_written_exam):
    exam = make_written_exam(duration_minutes=60, upload_minutes=20)
    body = start(client_for(), exam)
    started = timezone.datetime.fromisoformat(body["started_at"])
    assert timezone.datetime.fromisoformat(body["deadline"]) - started == timedelta(minutes=80)
    assert timezone.datetime.fromisoformat(body["writing_ends_at"]) - started == timedelta(minutes=60)
    assert body["exam"]["format"] == "written" and body["answer_sheet"] is None
    assert {q["content"]["kind"] for q in body["questions"]} == {"written"}
    assert all(q["content"]["options"] == [] for q in body["questions"])
    raw = json.dumps(body)
    assert "explanation" not in raw and "Because" not in raw and "answer_key" not in raw


def test_learner_uploads_a_pdf_that_is_turned_into_page_images(
    client_for, make_written_exam, make_pdf, django_capture_on_commit_callbacks
):
    exam = make_written_exam()
    learner = client_for()
    attempt_id = start(learner, exam)["id"]
    with django_capture_on_commit_callbacks(execute=True):
        res = upload(learner, attempt_id, make_pdf(3), name="my answers.pdf")
    assert res.status_code == 200, res.content
    sheet = AnswerSheet.objects.get(attempt_id=attempt_id)
    assert sheet.render_status == "ready" and sheet.page_count == 3
    assert sheet.optimized_bytes == sum(p.size_bytes for p in sheet.pages.all()) > 0
    data = learner.get(f"/api/v1/attempts/{attempt_id}/answer-sheet/").json()
    assert data["render_status"] == "ready" and [p["number"] for p in data["pages"]] == [1, 2, 3]
    page = learner.get(f"/api/v1/attempts/{attempt_id}/answer-sheet/pages/2/")
    assert page.status_code == 200 and page["Content-Type"] == "image/webp"
    assert learner.get(f"/api/v1/attempts/{attempt_id}/answer-sheet/pages/9/").status_code == 404
    # Nobody else can see the learner's pages, or upload over them.
    other = client_for()
    assert other.get(f"/api/v1/attempts/{attempt_id}/answer-sheet/pages/1/").status_code == 404
    assert upload(other, attempt_id, make_pdf(1)).status_code == 404
    assert AuditLog.objects.filter(action="assessments.answer_sheet_uploaded").count() == 1

    # Replacing the sheet swaps the pages.
    with django_capture_on_commit_callbacks(execute=True):
        assert upload(learner, attempt_id, make_pdf(1)).status_code == 200
    sheet.refresh_from_db()
    assert sheet.page_count == 1 and sheet.pages.count() == 1


def test_only_real_pdfs_are_accepted_and_only_for_written_exams(client_for, make_written_exam, make_exam, make_pdf):
    learner = client_for()
    attempt_id = start(learner, make_written_exam())["id"]
    assert upload(learner, attempt_id, b"MZ\x90 not a pdf").status_code == 400
    assert upload(learner, attempt_id, b"").status_code == 400
    assert upload(learner, attempt_id, b"%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF").status_code == 400
    assert not AnswerSheet.objects.exists()

    mcq = start(learner, make_exam())["id"]
    res = upload(learner, mcq, make_pdf(1))
    assert res.status_code == 400 and res.json()["error"]["code"] == "not_written"


def test_uploads_after_the_deadline_are_refused_and_end_the_attempt(client_for, make_written_exam, make_pdf):
    learner = client_for()
    attempt_id = start(learner, make_written_exam())["id"]
    ExamAttempt.objects.filter(pk=attempt_id).update(deadline=timezone.now() - timedelta(minutes=10))
    res = upload(learner, attempt_id, make_pdf(1))
    assert res.status_code == 409 and res.json()["error"]["code"] == "attempt_closed"
    attempt = ExamAttempt.objects.get(pk=attempt_id)
    assert attempt.status == "expired" and not AnswerSheet.objects.exists()
    # Without a sheet there is nothing to mark: the attempt is graded zero at once.
    assert attempt.graded_at is not None and attempt.score == 0
    assert not WrittenReview.objects.exists()


def test_submitting_with_a_sheet_waits_for_marking(
    client_for, make_written_exam, make_pdf, django_capture_on_commit_callbacks
):
    learner = client_for()
    attempt = submitted_attempt(learner, make_written_exam(), make_pdf(2), django_capture_on_commit_callbacks)
    assert attempt.status == "submitted" and attempt.graded_at is None and attempt.score is None
    review = WrittenReview.objects.get(attempt=attempt)
    assert review.status == "pending" and review.reviewer is None

    result = learner.get(f"/api/v1/attempts/{attempt.pk}/result/").json()
    assert result["released"] is False and result["summary"] is None and result["review"] == []
    assert result["attempt"]["awaiting_review"] is True and "being marked" in result["release_note"]
    # The learner can still look at what they handed in.
    assert result["answer_sheet"]["page_count"] == 2
    assert learner.get(f"/api/v1/attempts/{attempt.pk}/answer-sheet/pages/1/").status_code == 200
    # Uploading after submitting is refused.
    assert upload(learner, attempt.pk, make_pdf(1)).status_code == 409


# --- Assigning and marking -----------------------------------------------------------


@pytest.fixture
def marked_setup(client_for, make_written_exam, make_pdf, django_capture_on_commit_callbacks):
    exam = make_written_exam(questions=2, marks="5", pass_marks=Decimal("6"))
    learners = [client_for() for _ in range(2)]
    attempts = [submitted_attempt(c, exam, make_pdf(1), django_capture_on_commit_callbacks) for c in learners]
    return exam, learners, attempts


def test_coordinator_assigns_many_sheets_and_the_reviewer_only_sees_theirs(
    client_for, marked_setup, django_capture_on_commit_callbacks
):
    exam, _, attempts = marked_setup
    coordinator = client_for(roles.EXAM_COORDINATOR)
    assistant = client_for(roles.TEACHING_ASSISTANT)
    other_assistant = client_for(roles.TEACHING_ASSISTANT)

    queue = coordinator.get(REVIEWS, {"state": "unassigned"}).json()
    assert queue["count"] == 2 and all(r["abilities"]["assign"] for r in queue["results"])
    options = coordinator.get("/api/v1/admin/assessments/reviewer-options/").json()
    assert assistant.user.pk in {o["id"] for o in options}

    ids = [r["id"] for r in queue["results"]]
    with django_capture_on_commit_callbacks(execute=True):
        res = coordinator.post(f"{REVIEWS}assign/", {"reviews": ids, "reviewer": assistant.user.pk}, format="json")
    assert res.status_code == 200 and res.json() == {"updated": 2}
    assert set(WrittenReview.objects.values_list("reviewer_id", flat=True)) == {assistant.user.pk}
    assert AuditLog.objects.filter(action="assessments.review_assigned").count() == 2
    note = Notification.objects.get(user=assistant.user, kind="review_assigned")
    assert note.title == "2 answer sheets to mark"

    mine = assistant.get(REVIEWS, {"reviewer": "me"}).json()
    assert mine["count"] == 2
    row = mine["results"][0]
    assert row["learner"]["email"] == ""  # reviewers who only mark don't see emails
    assert row["abilities"] == {"assign": False, "mark": True, "reopen": False}
    assert other_assistant.get(REVIEWS).json()["count"] == 0
    assert other_assistant.get(f"{REVIEWS}{ids[0]}/").status_code == 404
    assert other_assistant.get(f"{REVIEWS}{ids[0]}/pages/1/").status_code == 404
    # Reviewers can't hand work on to someone else.
    res = assistant.post(f"{REVIEWS}assign/", {"reviews": ids, "reviewer": other_assistant.user.pk}, format="json")
    assert res.status_code == 403

    # The reviewer sees the marking guide and the pages, and may download the original.
    detail = assistant.get(f"{REVIEWS}{ids[0]}/").json()
    assert [q["marking_guide"] for q in detail["questions"]] == ["<p>Because.</p>"] * 2
    assert detail["answer_sheet"]["pages"][0]["number"] == 1
    assert assistant.get(f"{REVIEWS}{ids[0]}/pages/1/")["Content-Type"] == "image/webp"
    original = assistant.get(f"{REVIEWS}{ids[0]}/original/")
    assert original.status_code == 200 and original["Content-Type"] == "application/pdf"


def test_assignment_is_all_or_nothing(client_for, marked_setup, make_written_exam, make_course, make_pdf):
    exam, _, attempts = marked_setup
    teacher = client_for(roles.INSTRUCTOR)
    course = make_course(instructor=teacher.user)
    assistant = client_for(roles.TEACHING_ASSISTANT)
    ids = list(WrittenReview.objects.values_list("pk", flat=True))
    # The instructor doesn't teach this exam's course: its sheets don't exist for them.
    res = teacher.post(f"{REVIEWS}assign/", {"reviews": ids, "reviewer": assistant.user.pk}, format="json")
    assert res.status_code == 404
    assert not WrittenReview.objects.filter(reviewer__isnull=False).exists()
    # Not everyone can be a reviewer.
    student = client_for()
    coordinator = client_for(roles.EXAM_COORDINATOR)
    res = coordinator.post(f"{REVIEWS}assign/", {"reviews": ids, "reviewer": student.user.pk}, format="json")
    assert res.status_code == 400 and res.json()["error"]["code"] == "not_a_reviewer"
    assert teacher.get(REVIEWS).json()["count"] == 0
    assert course  # an instructor of some other course


def _marks(detail, values, feedback="Good working"):
    return [
        {"question": q["id"], "awarded_marks": v, "feedback": feedback}
        for q, v in zip(detail["questions"], values, strict=True)
    ]


def test_marking_grades_the_attempt_once_and_releases_the_result(
    client_for, marked_setup, django_capture_on_commit_callbacks
):
    exam, learners, attempts = marked_setup
    coordinator = client_for(roles.EXAM_COORDINATOR)
    assistant = client_for(roles.TEACHING_ASSISTANT)
    review = WrittenReview.objects.get(attempt=attempts[0])
    coordinator.post(f"{REVIEWS}assign/", {"reviews": [review.pk], "reviewer": assistant.user.pk}, format="json")
    url = f"{REVIEWS}{review.pk}/"
    detail = assistant.get(url).json()

    # Marks stay within each question's marks.
    res = assistant.put(f"{url}marks/", {"marks": _marks(detail, ["6", None])}, format="json")
    assert res.status_code == 400 and res.json()["error"]["code"] == "invalid_marks"
    # A draft can leave questions unmarked; the learner sees nothing yet.
    res = assistant.put(f"{url}marks/", {"marks": _marks(detail, ["4", None]), "feedback": "Draft"}, format="json")
    assert res.status_code == 200 and res.json()["questions"][0]["awarded_marks"] == "4.00"
    assert learners[0].get(f"/api/v1/attempts/{attempts[0].pk}/result/").json()["released"] is False
    res = assistant.post(f"{url}complete/", {"marks": []}, format="json")
    assert res.status_code == 400 and res.json()["error"]["code"] == "marks_missing"

    with django_capture_on_commit_callbacks(execute=True):
        res = assistant.post(
            f"{url}complete/", {"marks": _marks(detail, ["4", "2.5"]), "feedback": "Well argued."}, format="json"
        )
    assert res.status_code == 200 and res.json()["state"] == "completed"
    attempt = ExamAttempt.objects.get(pk=attempts[0].pk)
    assert attempt.score == Decimal("6.5") and attempt.passed is True and attempt.graded_at is not None
    assert AttemptAnswer.objects.filter(attempt_question__attempt=attempt, awarded_marks__isnull=False).count() == 2
    # Completing twice is refused, so the attempt is never graded twice.
    res = assistant.post(f"{url}complete/", {"marks": _marks(detail, ["5", "5"])}, format="json")
    assert res.status_code == 409
    assert ExamAttempt.objects.get(pk=attempt.pk).score == Decimal("6.5")

    assert Notification.objects.filter(user=learners[0].user, kind="exam_marked").exists()
    result = learners[0].get(f"/api/v1/attempts/{attempt.pk}/result/").json()
    assert result["released"] is True and result["review_feedback"] == "Well argued."
    assert result["summary"]["score"] == "6.50" and result["summary"]["passed"] is True
    assert [r["awarded_marks"] for r in result["review"]] == ["4.00", "2.50"]
    assert result["review"][0]["feedback"] == "Good working"
    analytics = coordinator.get(f"/api/v1/admin/assessments/exams/{exam.pk}/analytics/").json()
    assert analytics["awaiting_review"] == 1 and analytics["attempts"] >= 1

    # Only exam editors reopen; reopening ungrades the attempt so it can be corrected.
    assert assistant.post(f"{url}reopen/").status_code == 403
    res = coordinator.post(f"{url}reopen/")
    assert res.status_code == 200 and res.json()["state"] == "assigned"
    attempt.refresh_from_db()
    assert attempt.graded_at is None and attempt.score is None
    assert learners[0].get(f"/api/v1/attempts/{attempt.pk}/result/").json()["released"] is False


def test_written_questions_stay_out_of_mcq_exams(client_for, make_exam, make_question, make_written_exam):
    coordinator = client_for(roles.EXAM_COORDINATOR)
    written = make_question(kind="written", options=(), correct=())
    mcq_exam = make_exam(questions=1, status="draft")
    res = coordinator.put(
        f"/api/v1/admin/assessments/exams/{mcq_exam.pk}/questions/",
        {"questions": [{"question": written.pk, "marks": "1"}]},
        format="json",
    )
    assert res.status_code == 400 and res.json()["error"]["code"] == "wrong_question_kind"

    res = coordinator.post(
        "/api/v1/admin/assessments/questions/",
        {"subject": written.subject_id, "kind": "written", "prompt": "<p>Derive it.</p>", "options": []},
        format="json",
    )
    assert res.status_code == 201, res.content
    res = coordinator.post(
        "/api/v1/admin/assessments/questions/",
        {"subject": written.subject_id, "kind": "written", "prompt": "<p>Derive it.</p>",
         "options": [{"text": "<p>A</p>", "is_correct": True}]},
        format="json",
    )  # fmt: skip
    assert res.status_code == 400


def test_question_bank_filters_by_answer_format(client_for, make_question):
    coordinator = client_for(roles.EXAM_COORDINATOR)
    written = make_question(kind="written", options=(), correct=())
    mcq = make_question()
    url = "/api/v1/admin/assessments/questions/"
    ids = lambda fmt: {q["id"] for q in coordinator.get(url, {"answer_format": fmt}).json()["results"]}  # noqa: E731
    assert written.pk in ids("written") and mcq.pk not in ids("written")
    assert mcq.pk in ids("mcq") and written.pk not in ids("mcq")
    assert {written.pk, mcq.pk} <= ids("")


def test_exam_list_filters_by_format(client_for, make_exam, make_written_exam):
    coordinator = client_for(roles.EXAM_COORDINATOR)
    mcq, written = make_exam(questions=1), make_written_exam(questions=1)
    url = "/api/v1/admin/assessments/exams/"
    listed = {e["id"]: e for e in coordinator.get(url, {"answer_format": "written"}).json()["results"]}
    assert set(listed) == {written.pk} and listed[written.pk]["format"] == "written"
    assert {e["id"] for e in coordinator.get(url, {"answer_format": "mcq"}).json()["results"]} == {mcq.pk}


# --- Categories in bulk --------------------------------------------------------------


def test_exams_move_to_a_category_in_bulk(client_for, make_exam, make_course):
    coordinator = client_for(roles.EXAM_COORDINATOR)
    loksewa = ExamCategory.objects.create(name="Loksewa", slug="loksewa")
    paper = ExamCategory.objects.create(name="Paper I", slug="paper-i", parent=loksewa)
    exams = [make_exam(questions=1) for _ in range(3)]
    url = "/api/v1/admin/assessments/exams/bulk-category/"
    res = coordinator.post(url, {"exams": [e.pk for e in exams[:2]], "category": paper.pk}, format="json")
    assert res.status_code == 200 and res.json() == {"updated": 2}
    assert AuditLog.objects.filter(action="assessments.exam_category_changed").count() == 2
    listed = coordinator.get("/api/v1/admin/assessments/exams/", {"category": loksewa.pk}).json()
    assert {e["id"] for e in listed["results"]} == {exams[0].pk, exams[1].pk}
    uncategorised = coordinator.get("/api/v1/admin/assessments/exams/", {"category": "none"}).json()
    assert {e["id"] for e in uncategorised["results"]} == {exams[2].pk}

    # An instructor can only move exams of courses they teach; one stranger stops the lot.
    teacher = client_for(roles.INSTRUCTOR)
    own = make_exam(questions=1, course=make_course(instructor=teacher.user))
    res = teacher.post(url, {"exams": [own.pk, exams[2].pk], "category": loksewa.pk}, format="json")
    assert res.status_code == 404
    own.refresh_from_db()
    assert own.category_id is None
    assert teacher.post(url, {"exams": [own.pk], "category": loksewa.pk}, format="json").status_code == 200

    res = coordinator.post(url, {"exams": [exams[0].pk], "category": None}, format="json")
    assert res.status_code == 200
    assert Exam.objects.get(pk=exams[0].pk).category_id is None
    assert coordinator.post(url, {"exams": [exams[0].pk], "category": 999999}, format="json").status_code == 404
    assert (
        client_for(roles.FINANCE_MANAGER)
        .post(url, {"exams": [exams[0].pk], "category": None}, format="json")
        .status_code
        == 403
    )


def test_access_options_list_exam_categories(client_for, make_exam):
    staff = client_for(roles.SUPER_ADMIN)
    loksewa = ExamCategory.objects.create(name="Loksewa", slug="loksewa")
    paper = ExamCategory.objects.create(name="Paper I", slug="paper-i", parent=loksewa)
    exam = make_exam(questions=1)
    exam.category = paper
    exam.save()
    data = staff.get("/api/v1/admin/access/options/").json()
    row = next(e for e in data["exams"] if e["id"] == exam.pk)
    assert sorted(row["categories"]) == sorted([paper.pk, loksewa.pk])
    assert {"id": paper.pk, "name": "Loksewa › Paper I", "parent": loksewa.pk} in data["exam_categories"]


def test_written_questions_can_be_imported_without_options(client_for, subject):
    client = client_for(roles.EXAM_COORDINATOR)
    text = (
        "subject,kind,question,option_a,option_b,correct,marks,explanation\n"
        f"{subject.slug},written,Derive the equation of motion,,,,10,Award 5 for the setup\n"
        f"{subject.slug},written,Has options by mistake,Yes,No,A,5,\n"
    )
    file = SimpleUploadedFile("q.csv", text.encode(), content_type="text/csv")
    report = client.post(
        "/api/v1/admin/assessments/questions/import/", {"file": file, "dry_run": False}, format="multipart"
    ).json()
    assert report["created"] == 0 and report["valid"] == 1
    assert [(e["row"], e["field"]) for e in report["errors"]] == [(3, "options")]
