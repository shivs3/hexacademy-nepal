"""Marking written answer sheets.

    attempt ends with a sheet ──> review pending (no reviewer)
        ──assign──> pending (reviewer set) ──save marks──> … ──complete──> completed
                                                                   │
    attempt graded (score, passed, graded_at) <────────────────────┘
    completed ──reopen──> pending (attempt ungraded again)

Staff who can edit an exam assign its reviewers, one sheet or many at once,
to anyone holding `assessments.review_written_answers`. A reviewer sees only
the sheets assigned to them. Marks are awarded per question between 0 and
the question's marks; the server adds them up, so the browser never sends a
total. Completing locks the attempt row, so a second complete (or a reopen
racing it) cannot grade twice. Every assignment, completion and reopening is
audited.
"""

from decimal import Decimal

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Permission
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from apps.audit import services as audit
from apps.notifications.models import Notification
from apps.notifications.services import notify
from common.exceptions import ConflictError, DomainError

from . import policies
from .models import AttemptAnswer, ExamAttempt, WrittenReview

MAX_ASSIGN = 500
MAX_FEEDBACK = 5000


def open_review(attempt: ExamAttempt) -> WrittenReview:
    """Called when a written attempt with a sheet ends (inside its transaction)."""
    review, _ = WrittenReview.objects.get_or_create(attempt=attempt)
    return review


# --- Reviewers -----------------------------------------------------------------------


def reviewers():
    """Active staff who can be assigned answer sheets."""
    perms = Permission.objects.filter(
        content_type__app_label="assessments", codename__in=["review_written_answers", "manage_exams"]
    )
    return (
        get_user_model()
        .objects.filter(is_active=True)
        .filter(Q(is_superuser=True) | Q(groups__permissions__in=perms) | Q(user_permissions__in=perms))
        .distinct()
    )


@transaction.atomic
def assign(actor, review_ids: list[int], reviewer_id: int | None, *, request=None) -> list[WrittenReview]:
    """Give many sheets to one reviewer (or unassign with None). All or nothing."""
    ids = sorted(set(review_ids))
    if not ids:
        raise DomainError("Choose at least one answer sheet.", code="no_reviews")
    if len(ids) > MAX_ASSIGN:
        raise DomainError(f"Assign at most {MAX_ASSIGN} answer sheets at a time.", code="too_many")
    reviewer = None
    if reviewer_id is not None:
        reviewer = reviewers().filter(pk=reviewer_id).first()
        if reviewer is None:
            raise DomainError("That person cannot mark answer sheets.", code="not_a_reviewer")
    rows = list(
        WrittenReview.objects.select_for_update(of=("self",))
        .select_related("attempt__exam")
        .filter(pk__in=ids)
        .order_by("pk")
    )
    visible = set(policies.visible_reviews(actor).filter(pk__in=ids).values_list("pk", flat=True))
    if len(rows) != len(ids) or any(r.pk not in visible for r in rows):
        raise DomainError("Some answer sheets were not found.", code="not_found", status_code=404)
    for review in rows:
        if not policies.can_edit_exam(actor, review.attempt.exam):
            raise DomainError(
                f"You cannot assign reviewers for “{review.attempt.exam.title}”.", code="forbidden", status_code=403
            )
        if review.status == WrittenReview.Status.COMPLETED:
            raise ConflictError("Some of these answer sheets are already marked. Reopen them first.", code="completed")
    now = timezone.now()
    changed = [r for r in rows if r.reviewer_id != (reviewer.pk if reviewer else None)]
    for review in changed:
        review.reviewer = reviewer
        review.assigned_by = actor if reviewer else None
        review.assigned_at = now if reviewer else None
        review.save(update_fields=["reviewer", "assigned_by", "assigned_at", "updated_at"])
        audit.record("assessments.review_assigned", actor=actor, target=review.attempt, request=request,
                     review=review.pk, reviewer=reviewer.pk if reviewer else None)  # fmt: skip
    if reviewer and changed and reviewer.pk != actor.pk:
        count = len(changed)
        transaction.on_commit(
            lambda: notify(
                [reviewer],
                kind=Notification.Kind.REVIEW_ASSIGNED,
                title=f"{count} answer {'sheet' if count == 1 else 'sheets'} to mark",
                body="Written exam answers have been assigned to you.",
                link="/admin/assessments/reviews?reviewer=me",
            )
        )
    return rows


# --- Marking -------------------------------------------------------------------------


def _locked(review_id: int) -> tuple[WrittenReview, ExamAttempt]:
    review = WrittenReview.objects.select_for_update().get(pk=review_id)
    attempt = ExamAttempt.objects.select_for_update().select_related("exam").get(pk=review.attempt_id)
    review.attempt = attempt
    return review, attempt


def _write_marks(attempt: ExamAttempt, marks: list[dict]):
    questions = {aq.pk: aq for aq in attempt.questions.all()}
    seen = set()
    now = timezone.now()
    for item in marks:
        aq = questions.get(item["question"])
        if aq is None:
            raise DomainError("That question is not part of this attempt.", code="invalid_question")
        if aq.pk in seen:
            raise DomainError("A question is listed twice.", code="duplicate_question")
        seen.add(aq.pk)
        awarded = item.get("awarded_marks")
        if awarded is not None:
            awarded = Decimal(awarded)
            if awarded < 0 or awarded > aq.marks:
                raise DomainError(
                    f"Question {aq.position + 1} is out of {aq.marks}; give between 0 and {aq.marks}.",
                    code="invalid_marks",
                )
        AttemptAnswer.objects.update_or_create(
            attempt_question=aq,
            defaults={
                "awarded_marks": awarded,
                "is_correct": None if awarded is None else awarded == aq.marks,
                "feedback": (item.get("feedback") or "").strip()[:MAX_FEEDBACK],
                "saved_at": now,
            },
        )


def _check_markable(user, review: WrittenReview):
    if not policies.can_mark(user, review):
        raise DomainError("This answer sheet is not assigned to you.", code="forbidden", status_code=403)
    if review.status == WrittenReview.Status.COMPLETED:
        raise ConflictError("This answer sheet is already marked. Reopen it to change the marks.", code="completed")


@transaction.atomic
def save_marks(user, review_id: int, marks: list[dict], feedback: str | None, *, request=None) -> WrittenReview:
    """Save marks so far (a draft the learner cannot see)."""
    review, attempt = _locked(review_id)
    _check_markable(user, review)
    _write_marks(attempt, marks)
    if feedback is not None:
        review.feedback = feedback.strip()[:MAX_FEEDBACK]
        review.save(update_fields=["feedback", "updated_at"])
    return review


@transaction.atomic
def complete(user, review_id: int, marks: list[dict], feedback: str | None, *, request=None) -> WrittenReview:
    """Save the final marks and grade the attempt."""
    from .attempts import passed_for

    review, attempt = _locked(review_id)
    _check_markable(user, review)
    _write_marks(attempt, marks)
    if feedback is not None:
        review.feedback = feedback.strip()[:MAX_FEEDBACK]
    answers = {a.attempt_question_id: a for a in AttemptAnswer.objects.filter(attempt_question__attempt=attempt)}
    questions = list(attempt.questions.all())
    missing = [
        aq.position + 1 for aq in questions if answers.get(aq.pk) is None or answers[aq.pk].awarded_marks is None
    ]
    if missing:
        listed = ", ".join(str(n) for n in missing[:10])
        raise DomainError(f"Give marks for every question (missing: {listed}).", code="marks_missing")
    score = sum((answers[aq.pk].awarded_marks for aq in questions), Decimal("0"))
    now = timezone.now()
    attempt.score = score
    attempt.correct_count = sum(1 for aq in questions if answers[aq.pk].awarded_marks == aq.marks)
    attempt.incorrect_count = len(questions) - attempt.correct_count
    attempt.unanswered_count = 0
    attempt.passed = passed_for(attempt.exam, score)
    attempt.graded_at = now
    attempt.save()
    review.status = WrittenReview.Status.COMPLETED
    review.completed_by = user
    review.completed_at = now
    review.save()
    audit.record("assessments.review_completed", actor=user, target=attempt, request=request,
                 review=review.pk, score=str(score))  # fmt: skip
    if attempt.passed:
        from apps.certificates.services import check_after_commit

        check_after_commit(attempt.user_id, attempt.exam.course_id)
    from .results import results_released

    if results_released(attempt.exam):
        learner, title = attempt.user, attempt.exam.title
        transaction.on_commit(
            lambda: notify(
                [learner],
                kind=Notification.Kind.EXAM_MARKED,
                title=f"Your answers for “{title}” have been marked"[:160],
                body="Open the result to see your marks and the reviewer's comments.",
                link=f"/dashboard/exams/results/{attempt.pk}",
            )
        )
    return review


@transaction.atomic
def reopen(user, review_id: int, *, request=None) -> WrittenReview:
    """Undo a completed marking so it can be corrected (exam editors only)."""
    review, attempt = _locked(review_id)
    if not policies.can_edit_exam(user, attempt.exam):
        raise DomainError(
            "Only staff who can edit this exam can reopen its marking.", code="forbidden", status_code=403
        )
    if review.status != WrittenReview.Status.COMPLETED:
        return review
    review.status = WrittenReview.Status.PENDING
    review.completed_at = None
    review.completed_by = None
    review.save()
    attempt.graded_at = None
    attempt.score = None
    attempt.passed = None
    attempt.save()
    audit.record("assessments.review_reopened", actor=user, target=attempt, request=request, review=review.pk)
    return review
