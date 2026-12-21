"""Staff serializers for marking written answer sheets. Used only by
review_views.py, which checks policies.visible_reviews first."""

from drf_spectacular.utils import extend_schema_field
from rest_framework import serializers

from . import answer_sheets, policies
from .models import AttemptAnswer, WrittenReview
from .serializers import SHEET_SCHEMA, sheet_of

MARK_FIELD = {"max_digits": 7, "decimal_places": 2}
PERSON_SCHEMA = {
    "type": "object",
    "nullable": True,
    "properties": {"id": {"type": "integer"}, "full_name": {"type": "string"}, "email": {"type": "string"}},
}


def review_state(review: WrittenReview) -> str:
    if review.status == WrittenReview.Status.COMPLETED:
        return "completed"
    return "assigned" if review.reviewer_id else "unassigned"


class ReviewListSerializer(serializers.ModelSerializer):
    state = serializers.SerializerMethodField()
    attempt = serializers.SerializerMethodField()
    exam = serializers.SerializerMethodField()
    learner = serializers.SerializerMethodField()
    reviewer = serializers.SerializerMethodField()
    sheet = serializers.SerializerMethodField()
    abilities = serializers.SerializerMethodField()

    class Meta:
        model = WrittenReview
        fields = ["id", "state", "attempt", "exam", "learner", "reviewer", "assigned_at", "completed_at", "sheet",
                  "abilities", "created_at"]  # fmt: skip

    def _can_edit(self, obj) -> bool:
        cache = self.context.setdefault("_can_edit", {})
        exam = obj.attempt.exam
        if exam.pk not in cache:
            cache[exam.pk] = policies.can_edit_exam(self.context["request"].user, exam)
        return cache[exam.pk]

    def get_state(self, obj) -> str:
        return review_state(obj)

    @extend_schema_field(
        {
            "type": "object",
            "properties": {
                "id": {"type": "integer"},
                "number": {"type": "integer"},
                "status": {"type": "string"},
                "ended_at": {"type": "string", "format": "date-time", "nullable": True},
                "score": {"type": "string", "nullable": True},
                "max_score": {"type": "string"},
                "passed": {"type": "boolean", "nullable": True},
            },
        }
    )
    def get_attempt(self, obj):
        a = obj.attempt
        return {
            "id": a.pk,
            "number": a.number,
            "status": a.status,
            "ended_at": a.ended_at,
            "score": str(a.score) if a.score is not None and a.is_graded else None,
            "max_score": str(a.max_score),
            "passed": a.passed if a.is_graded else None,
        }

    @extend_schema_field(
        {
            "type": "object",
            "properties": {"id": {"type": "integer"}, "title": {"type": "string"}, "slug": {"type": "string"}},
        }
    )
    def get_exam(self, obj):
        e = obj.attempt.exam
        return {"id": e.pk, "title": e.title, "slug": e.slug}

    @extend_schema_field(PERSON_SCHEMA)
    def get_learner(self, obj):
        user = obj.attempt.user
        # Reviewers who only mark see the name; staff who run the exam also see the email.
        data = {"id": user.pk, "full_name": user.full_name or "Learner", "email": ""}
        if self._can_edit(obj):
            data["email"] = user.email
        return data

    @extend_schema_field(PERSON_SCHEMA)
    def get_reviewer(self, obj):
        r = obj.reviewer
        return {"id": r.pk, "full_name": r.full_name or r.email, "email": r.email} if r else None

    @extend_schema_field(
        {
            "type": "object",
            "nullable": True,
            "properties": {
                "page_count": {"type": "integer"},
                "render_status": {"type": "string"},
                "size_bytes": {"type": "integer"},
                "optimized_bytes": {"type": "integer"},
            },
        }
    )
    def get_sheet(self, obj):
        sheet = sheet_of(obj.attempt)
        if sheet is None:
            return None
        return {
            "page_count": sheet.page_count,
            "render_status": sheet.render_status,
            "size_bytes": sheet.size_bytes,
            "optimized_bytes": sheet.optimized_bytes,
        }

    @extend_schema_field(
        {"type": "object", "properties": {k: {"type": "boolean"} for k in ("assign", "mark", "reopen")}}
    )
    def get_abilities(self, obj):
        user = self.context["request"].user
        edit = self._can_edit(obj)
        completed = obj.status == WrittenReview.Status.COMPLETED
        return {
            "assign": edit and not completed,
            "mark": not completed and policies.can_mark(user, obj),
            "reopen": edit and completed,
        }


class ReviewQuestionSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    position = serializers.IntegerField()
    topic = serializers.CharField()
    content = serializers.JSONField()
    marks = serializers.DecimalField(**MARK_FIELD)
    marking_guide = serializers.CharField()
    awarded_marks = serializers.DecimalField(**MARK_FIELD, allow_null=True)
    feedback = serializers.CharField()


class ReviewDetailSerializer(ReviewListSerializer):
    questions = serializers.SerializerMethodField()
    answer_sheet = serializers.SerializerMethodField()

    class Meta(ReviewListSerializer.Meta):
        fields = [*ReviewListSerializer.Meta.fields, "feedback", "questions", "answer_sheet"]

    @extend_schema_field(ReviewQuestionSerializer(many=True))
    def get_questions(self, obj):
        answers = {
            a.attempt_question_id: a for a in AttemptAnswer.objects.filter(attempt_question__attempt=obj.attempt)
        }
        rows = []
        for aq in obj.attempt.questions.all():
            answer = answers.get(aq.pk)
            rows.append(
                {
                    "id": aq.pk,
                    "position": aq.position,
                    "topic": aq.topic_name,
                    "content": aq.content,
                    "marks": aq.marks,
                    "marking_guide": aq.explanation,
                    "awarded_marks": answer.awarded_marks if answer else None,
                    "feedback": answer.feedback if answer else "",
                }
            )
        return ReviewQuestionSerializer(rows, many=True).data

    @extend_schema_field(SHEET_SCHEMA)
    def get_answer_sheet(self, obj):
        return answer_sheets.payload(sheet_of(obj.attempt))


class MarkInputSerializer(serializers.Serializer):
    question = serializers.IntegerField()
    awarded_marks = serializers.DecimalField(**MARK_FIELD, allow_null=True, required=False)
    feedback = serializers.CharField(allow_blank=True, required=False, max_length=5000)


class MarksInputSerializer(serializers.Serializer):
    marks = MarkInputSerializer(many=True, max_length=500)
    feedback = serializers.CharField(allow_blank=True, required=False, allow_null=True, max_length=5000)


class AssignInputSerializer(serializers.Serializer):
    reviews = serializers.ListField(child=serializers.IntegerField(min_value=1), min_length=1, max_length=500)
    reviewer = serializers.IntegerField(min_value=1, allow_null=True)


class BulkCategoryInputSerializer(serializers.Serializer):
    exams = serializers.ListField(child=serializers.IntegerField(min_value=1), min_length=1, max_length=500)
    category = serializers.IntegerField(min_value=1, allow_null=True)
