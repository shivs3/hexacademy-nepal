"""Question bank, exams and attempts.

The answer key lives in `QuestionOption.is_correct` (bank) and
`AttemptQuestion.answer_key` (attempt snapshot). Neither is ever serialised by
a learner endpoint before the exam's results are released: learners only ever
read `AttemptQuestion.content`, which is built without the key.

An attempt copies every question it uses into `AttemptQuestion` when it
starts, so later edits to the bank or the exam never change an attempt that is
under way or already graded.
"""

import uuid
from decimal import Decimal

from django.conf import settings
from django.contrib.postgres.fields import ArrayField
from django.contrib.postgres.indexes import GinIndex
from django.core.validators import MaxValueValidator, MinValueValidator
from django.db import models
from django.db.models import Q
from django.utils import timezone

from apps.catalog.models import Course, private_storage
from apps.cms.models import MediaAsset
from common.models import TimeStampedModel

ZERO = Decimal("0")
MARKS = {"max_digits": 7, "decimal_places": 2}


class Difficulty(models.TextChoices):
    EASY = "easy", "Easy"
    MEDIUM = "medium", "Medium"
    HARD = "hard", "Hard"


class Subject(TimeStampedModel):
    name = models.CharField(max_length=120)
    slug = models.SlugField(max_length=140, unique=True)
    description = models.CharField(max_length=500, blank=True)
    position = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["position", "name"]
        permissions = [
            ("manage_question_bank", "Can manage every subject, topic and question, including answer keys"),
            ("manage_exams", "Can manage every exam and see every result"),
            ("author_course_assessments", "Can write questions and exams for the courses they teach"),
            ("review_written_answers", "Can mark the written answer sheets assigned to them"),
        ]

    def __str__(self):
        return self.name


class Topic(TimeStampedModel):
    """A topic, or a subtopic when `parent` is set (two levels only)."""

    subject = models.ForeignKey(Subject, on_delete=models.CASCADE, related_name="topics")
    parent = models.ForeignKey("self", null=True, blank=True, on_delete=models.CASCADE, related_name="children")
    name = models.CharField(max_length=120)
    slug = models.SlugField(max_length=140)
    position = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["position", "name"]
        constraints = [models.UniqueConstraint(fields=["subject", "slug"], name="assessments_topic_slug_unique")]

    def __str__(self):
        return self.name


class Question(TimeStampedModel):
    class Kind(models.TextChoices):
        SINGLE = "single", "Single choice"
        MULTIPLE = "multiple", "Multiple select"
        TRUE_FALSE = "true_false", "True or false"
        # Answered on paper and uploaded as a PDF; marked by a reviewer. No options.
        WRITTEN = "written", "Written answer"

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        ACTIVE = "active", "Ready to use"
        RETIRED = "retired", "Retired"

    subject = models.ForeignKey(Subject, on_delete=models.PROTECT, related_name="questions")
    topic = models.ForeignKey(Topic, null=True, blank=True, on_delete=models.SET_NULL, related_name="questions")
    # Questions owned by a course can be edited by its instructors; course-less
    # questions form the shared bank, edited by question-bank managers only.
    course = models.ForeignKey(Course, null=True, blank=True, on_delete=models.SET_NULL, related_name="questions")
    kind = models.CharField(max_length=20, choices=Kind.choices, default=Kind.SINGLE)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT, db_index=True)
    difficulty = models.CharField(max_length=20, choices=Difficulty.choices, default=Difficulty.MEDIUM)
    prompt = models.TextField(help_text="Sanitised rich text; formulas are stored as maths nodes.")
    image = models.ForeignKey(MediaAsset, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    explanation = models.TextField(blank=True)
    tags = ArrayField(models.CharField(max_length=40), default=list, blank=True)
    default_marks = models.DecimalField(**MARKS, default=Decimal("1"), validators=[MinValueValidator(Decimal("0.25"))])
    default_negative_marks = models.DecimalField(**MARKS, default=ZERO, validators=[MinValueValidator(ZERO)])
    version = models.PositiveIntegerField(default=1)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["-updated_at"]
        indexes = [
            models.Index(fields=["subject", "status"]),
            models.Index(fields=["topic", "status"]),
            GinIndex(fields=["tags"], name="assessments_question_tags"),
        ]
        constraints = [
            models.CheckConstraint(condition=Q(default_marks__gt=0), name="assessments_question_marks_positive"),
            models.CheckConstraint(
                condition=Q(default_negative_marks__gte=0), name="assessments_question_negative_nonneg"
            ),
        ]

    def __str__(self):
        return f"Question {self.pk}"


class QuestionOption(models.Model):
    question = models.ForeignKey(Question, on_delete=models.CASCADE, related_name="options")
    text = models.TextField()
    image = models.ForeignKey(MediaAsset, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    is_correct = models.BooleanField(default=False)  # the private answer key
    position = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["position", "id"]

    def __str__(self):
        return f"Option {self.pk} of {self.question_id}"


class QuestionVersion(models.Model):
    """Immutable copy of a question (including its key) after each content change."""

    question = models.ForeignKey(Question, on_delete=models.CASCADE, related_name="versions")
    version = models.PositiveIntegerField()
    snapshot = models.JSONField()
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-version"]
        constraints = [
            models.UniqueConstraint(fields=["question", "version"], name="assessments_questionversion_unique")
        ]


# Exams a learner can take without enrolling in a course (exam-only enrollment).
OFFERED_ON_ITS_OWN = Q(course__isnull=True) | Q(sold_separately=True)


class ExamCategory(TimeStampedModel):
    """Groups exams in the public Exams section (for example Loksewa, entrance
    preparation or engineering licence). Managed by exam managers.

    A category may sit inside one other category as a section (for example
    NRB › Paper I). Only one level deep: a section has no sections of its own."""

    parent = models.ForeignKey("self", null=True, blank=True, on_delete=models.PROTECT, related_name="children")
    name = models.CharField(max_length=120)
    slug = models.SlugField(max_length=140, unique=True)
    description = models.CharField(max_length=500, blank=True)
    position = models.PositiveIntegerField(default=0)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ["position", "name"]
        verbose_name_plural = "exam categories"

    def __str__(self):
        return self.path

    @property
    def path(self) -> str:
        """'NRB › Paper I' for a section, the plain name otherwise."""
        return f"{self.parent.name} › {self.name}" if self.parent_id else self.name


class Exam(TimeStampedModel):
    class Kind(models.TextChoices):
        PRACTICE = "practice", "Practice test"
        FORMAL = "formal", "Formal assessment"

    class Status(models.TextChoices):
        DRAFT = "draft", "Draft"
        PUBLISHED = "published", "Published"
        CLOSED = "closed", "Closed"

    class ResultRelease(models.TextChoices):
        IMMEDIATE = "immediate", "As soon as the attempt ends"
        AFTER_CLOSE = "after_close", "When the exam window closes"
        MANUAL = "manual", "When staff publish the results"

    class Format(models.TextChoices):
        MCQ = "mcq", "Multiple choice (marked automatically)"
        WRITTEN = "written", "Written answers (PDF upload, marked by a reviewer)"

    title = models.CharField(max_length=200)
    slug = models.SlugField(max_length=220, unique=True)
    instructions = models.TextField(blank=True)
    # A course exam is open to that course's active learners; an exam without a
    # course is open to every signed-in learner.
    course = models.ForeignKey(Course, null=True, blank=True, on_delete=models.PROTECT, related_name="exams")
    kind = models.CharField(max_length=20, choices=Kind.choices, default=Kind.PRACTICE)
    # A written exam holds only written questions: learners answer on paper and
    # upload one PDF, which an assigned reviewer marks.
    format = models.CharField(max_length=20, choices=Format.choices, default=Format.MCQ)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.DRAFT, db_index=True)
    category = models.ForeignKey(ExamCategory, null=True, blank=True, on_delete=models.SET_NULL, related_name="exams")
    summary = models.CharField(max_length=300, blank=True)  # plain text for the exam card

    duration_minutes = models.PositiveIntegerField(validators=[MinValueValidator(1), MaxValueValidator(600)])
    opens_at = models.DateTimeField(null=True, blank=True)
    closes_at = models.DateTimeField(null=True, blank=True)
    # Written exams only: extra minutes after the writing time to scan and upload the answer sheet.
    upload_minutes = models.PositiveIntegerField(default=15, validators=[MaxValueValidator(120)])

    # Number of questions drawn for each attempt; null uses every question.
    question_count = models.PositiveIntegerField(null=True, blank=True)
    shuffle_questions = models.BooleanField(default=False)
    shuffle_options = models.BooleanField(default=False)
    negative_marking = models.BooleanField(default=False)
    pass_marks = models.DecimalField(**MARKS, null=True, blank=True)
    max_attempts = models.PositiveIntegerField(null=True, blank=True, help_text="Leave empty for unlimited attempts.")
    allow_revisit = models.BooleanField(default=True)

    result_release = models.CharField(max_length=20, choices=ResultRelease.choices, default=ResultRelease.IMMEDIATE)
    results_published_at = models.DateTimeField(null=True, blank=True)
    show_answers = models.BooleanField(default=True, help_text="Show correct answers in the review once released.")
    show_explanations = models.BooleanField(default=True)
    ranking_enabled = models.BooleanField(default=False)
    # A course exam is included with the course. With `sold_separately` it is
    # also offered on its own (exam-only enrollment) at `price`. A standalone
    # exam is always on its own. A paid exam needs an ExamAccess grant, except
    # for learners enrolled in its course. Staff can also grant any published
    # exam, course-only ones included.
    sold_separately = models.BooleanField(default=False)
    # `price` is the actual (regular) price; `sale_price` an optional offer
    # below it, until `sale_ends_at` (no end date: until removed). An offer is
    # always above 0, so whether an exam is free never depends on a sale.
    price = models.DecimalField(max_digits=10, decimal_places=2, default=ZERO)
    sale_price = models.DecimalField(max_digits=10, decimal_places=2, null=True, blank=True)
    sale_ends_at = models.DateTimeField(null=True, blank=True)

    published_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["status", "course"])]
        constraints = [
            models.CheckConstraint(
                condition=Q(opens_at__isnull=True) | Q(closes_at__isnull=True) | Q(closes_at__gt=models.F("opens_at")),
                name="assessments_exam_window_order",
            ),
            models.CheckConstraint(
                condition=Q(question_count__isnull=True) | Q(question_count__gt=0),
                name="assessments_exam_question_count_positive",
            ),
            models.CheckConstraint(
                condition=Q(max_attempts__isnull=True) | Q(max_attempts__gt=0),
                name="assessments_exam_max_attempts_positive",
            ),
            models.CheckConstraint(condition=Q(price__gte=0), name="assessments_exam_price_non_negative"),
            models.CheckConstraint(
                condition=Q(price=0) | Q(course__isnull=True) | Q(sold_separately=True),
                name="assessments_exam_paid_only_on_its_own",
            ),
            models.CheckConstraint(
                condition=Q(sale_price__isnull=True) | (Q(sale_price__gt=0) & Q(sale_price__lt=models.F("price"))),
                name="assessments_exam_sale_below_price",
            ),
        ]

    def __str__(self):
        return self.title

    @property
    def is_free(self):
        return self.price <= 0

    def current_price(self, now=None) -> Decimal:
        """What a learner pays right now: the offer price while it lasts."""
        now = now or timezone.now()
        if self.sale_price is not None and (self.sale_ends_at is None or self.sale_ends_at > now):
            return self.sale_price
        return self.price

    @property
    def offered_on_its_own(self) -> bool:
        """Can be taken without enrolling in a course (exam-only enrollment)."""
        return self.course_id is None or self.sold_separately


class ExamAccess(TimeStampedModel):
    """Staff-granted right to take a paid standalone exam."""

    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        REVOKED = "revoked", "Revoked"

    class Source(models.TextChoices):
        REQUEST = "request", "Approved request"
        STAFF = "staff", "Added by staff"

    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="exam_accesses")
    exam = models.ForeignKey(Exam, on_delete=models.CASCADE, related_name="accesses")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.ACTIVE, db_index=True)
    source = models.CharField(max_length=20, choices=Source.choices, default=Source.STAFF)
    granted_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    granted_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-granted_at"]
        constraints = [models.UniqueConstraint(fields=["user", "exam"], name="assessments_examaccess_unique")]

    def __str__(self):
        return f"{self.user_id} → {self.exam_id} ({self.status})"


class ExamQuestion(models.Model):
    exam = models.ForeignKey(Exam, on_delete=models.CASCADE, related_name="exam_questions")
    # PROTECT: a question used by an exam is retired, never deleted.
    question = models.ForeignKey(Question, on_delete=models.PROTECT, related_name="exam_links")
    position = models.PositiveIntegerField(default=0)
    marks = models.DecimalField(**MARKS)
    negative_marks = models.DecimalField(**MARKS, default=ZERO)

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.UniqueConstraint(fields=["exam", "question"], name="assessments_examquestion_unique"),
            models.CheckConstraint(condition=Q(marks__gt=0), name="assessments_examquestion_marks_positive"),
            models.CheckConstraint(condition=Q(negative_marks__gte=0), name="assessments_examquestion_negative_nonneg"),
        ]


class ExamAttempt(TimeStampedModel):
    """State machine: in_progress -> submitted (learner) | expired (deadline).

    A multiple-choice attempt is graded in the same transaction that ends it.
    A written attempt with an answer sheet ends ungraded (`graded_at` null)
    until its reviewer completes the marking; see reviews.py.
    """

    class Status(models.TextChoices):
        IN_PROGRESS = "in_progress", "In progress"
        SUBMITTED = "submitted", "Submitted"
        EXPIRED = "expired", "Time ran out"

    exam = models.ForeignKey(Exam, on_delete=models.PROTECT, related_name="attempts")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="exam_attempts")
    number = models.PositiveIntegerField()
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.IN_PROGRESS, db_index=True)
    started_at = models.DateTimeField()
    deadline = models.DateTimeField(db_index=True)
    ended_at = models.DateTimeField(null=True, blank=True)
    graded_at = models.DateTimeField(null=True, blank=True)
    furthest_position = models.PositiveIntegerField(default=0)

    score = models.DecimalField(**MARKS, null=True, blank=True)
    max_score = models.DecimalField(**MARKS)
    correct_count = models.PositiveIntegerField(default=0)
    incorrect_count = models.PositiveIntegerField(default=0)
    unanswered_count = models.PositiveIntegerField(default=0)
    passed = models.BooleanField(null=True, blank=True)

    class Meta:
        ordering = ["-started_at"]
        indexes = [models.Index(fields=["exam", "status"]), models.Index(fields=["user", "-started_at"])]
        constraints = [
            models.UniqueConstraint(fields=["exam", "user", "number"], name="assessments_attempt_number_unique"),
            models.UniqueConstraint(
                fields=["exam", "user"],
                condition=Q(status="in_progress"),
                name="assessments_attempt_one_open",
            ),
            models.CheckConstraint(
                condition=(Q(status="in_progress") & Q(graded_at__isnull=True) & Q(ended_at__isnull=True))
                | (~Q(status="in_progress") & Q(ended_at__isnull=False)),
                name="assessments_attempt_graded_only_when_ended",
            ),
        ]

    def __str__(self):
        return f"Attempt {self.number} of {self.exam_id} by {self.user_id}"

    @property
    def is_open(self) -> bool:
        return self.status == self.Status.IN_PROGRESS

    @property
    def is_graded(self) -> bool:
        return self.graded_at is not None

    @property
    def awaiting_review(self) -> bool:
        return not self.is_open and self.graded_at is None


class AttemptQuestion(models.Model):
    """The question exactly as this attempt saw it.

    `content` is the learner-visible part (prompt and options in display
    order, no key). `answer_key` and `explanation` stay on the server until
    the exam's results are released.
    """

    attempt = models.ForeignKey(ExamAttempt, on_delete=models.CASCADE, related_name="questions")
    position = models.PositiveIntegerField()
    question = models.ForeignKey(Question, null=True, on_delete=models.SET_NULL, related_name="+")
    question_version = models.PositiveIntegerField()
    kind = models.CharField(max_length=20, choices=Question.Kind.choices)
    topic_name = models.CharField(max_length=120, blank=True)
    subject_name = models.CharField(max_length=120, blank=True)
    content = models.JSONField()
    answer_key = models.JSONField()  # sorted list of correct option ids
    explanation = models.TextField(blank=True)
    marks = models.DecimalField(**MARKS)
    negative_marks = models.DecimalField(**MARKS, default=ZERO)

    class Meta:
        ordering = ["position"]
        constraints = [
            models.UniqueConstraint(fields=["attempt", "position"], name="assessments_attemptquestion_position_unique")
        ]


class AttemptAnswer(models.Model):
    attempt_question = models.OneToOneField(AttemptQuestion, on_delete=models.CASCADE, related_name="answer")
    selected = models.JSONField(default=list)  # sorted option ids; empty means cleared
    flagged = models.BooleanField(default=False)
    saved_at = models.DateTimeField()
    # Filled in by grading only (automatic for choices, by the reviewer for written answers).
    is_correct = models.BooleanField(null=True, blank=True)
    awarded_marks = models.DecimalField(**MARKS, null=True, blank=True)
    feedback = models.TextField(blank=True)  # reviewer's comment on a written answer


def answer_sheet_upload_to(instance: "AnswerSheet", filename: str) -> str:
    return f"answer-sheets/{instance.attempt.exam_id}/{uuid.uuid4().hex}.pdf"


def answer_page_upload_to(instance: "AnswerSheetPage", filename: str) -> str:
    return f"answer-pages/{instance.sheet_id}/{uuid.uuid4().hex}.webp"


class AnswerSheet(TimeStampedModel):
    """The PDF a learner uploads for a written attempt (private storage).

    The worker renders it into compressed page images (`AnswerSheetPage`),
    which is what reviewers and the learner view. The original is kept for
    staff to download if a page image is unclear."""

    class RenderStatus(models.TextChoices):
        PENDING = "pending", "Being prepared"
        READY = "ready", "Ready"
        FAILED = "failed", "Could not be prepared"

    attempt = models.OneToOneField(ExamAttempt, on_delete=models.CASCADE, related_name="answer_sheet")
    file = models.FileField(upload_to=answer_sheet_upload_to, storage=private_storage, max_length=255)
    original_name = models.CharField(max_length=160)
    size_bytes = models.PositiveBigIntegerField()
    page_count = models.PositiveIntegerField(default=0)
    optimized_bytes = models.PositiveBigIntegerField(default=0)  # total size of the page images
    render_status = models.CharField(max_length=20, choices=RenderStatus.choices, default=RenderStatus.PENDING)
    render_error = models.CharField(max_length=300, blank=True)
    uploaded_at = models.DateTimeField()

    def __str__(self):
        return f"Answer sheet for attempt {self.attempt_id}"


class AnswerSheetPage(models.Model):
    sheet = models.ForeignKey(AnswerSheet, on_delete=models.CASCADE, related_name="pages")
    number = models.PositiveIntegerField()
    image = models.FileField(upload_to=answer_page_upload_to, storage=private_storage, max_length=255)
    width = models.PositiveIntegerField()
    height = models.PositiveIntegerField()
    size_bytes = models.PositiveIntegerField(default=0)

    class Meta:
        ordering = ["number"]
        constraints = [models.UniqueConstraint(fields=["sheet", "number"], name="assessments_answerpage_unique_number")]


class WrittenReview(TimeStampedModel):
    """Marking of one written attempt. Created when the attempt ends with an
    answer sheet; staff assign a reviewer; completing it grades the attempt."""

    class Status(models.TextChoices):
        PENDING = "pending", "Waiting for marks"
        COMPLETED = "completed", "Marked"

    attempt = models.OneToOneField(ExamAttempt, on_delete=models.CASCADE, related_name="review")
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING, db_index=True)
    reviewer = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="written_reviews"
    )
    assigned_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    assigned_at = models.DateTimeField(null=True, blank=True)
    feedback = models.TextField(blank=True)  # overall comment shown to the learner with the result
    completed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    completed_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at", "id"]
        indexes = [models.Index(fields=["reviewer", "status"]), models.Index(fields=["status", "created_at"])]
        constraints = [
            models.CheckConstraint(
                condition=(Q(status="pending") & Q(completed_at__isnull=True))
                | (Q(status="completed") & Q(completed_at__isnull=False)),
                name="assessments_review_completed_at",
            )
        ]

    def __str__(self):
        return f"Review of attempt {self.attempt_id} ({self.status})"
