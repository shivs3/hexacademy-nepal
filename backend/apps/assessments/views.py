"""Learner exam endpoints.

Attempts are only ever visible to the learner who owns them (others get 404).
Question content is read from the attempt snapshot, never from the bank, and
answer keys only appear in the result review after release.
"""

from django.db.models import Case, IntegerField, Prefetch, Q, Value, When
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import generics, serializers, status
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle, UserRateThrottle
from rest_framework.views import APIView

from apps.learning.models import Enrollment
from common.params import choice_param, search_param

from . import answer_sheets, attempts, results, services
from .models import OFFERED_ON_ITS_OWN, AnswerSheet, AnswerSheetPage, AttemptQuestion, Exam, ExamAccess, ExamAttempt
from .serializers import (
    AdvanceInputSerializer,
    AnswerInputSerializer,
    AnswerResultSerializer,
    AttemptResultSerializer,
    AttemptSerializer,
    AttemptSummarySerializer,
    HistoryItemSerializer,
    LearnerExamDetailSerializer,
    LearnerExamSerializer,
    sheet_of,
)


def learner_exams(user):
    enrolled = Enrollment.objects.filter(user=user, status=Enrollment.Status.ACTIVE).values("course_id")
    attempted = ExamAttempt.objects.filter(user=user).values("exam_id")
    granted = ExamAccess.objects.filter(user=user, status=ExamAccess.Status.ACTIVE).values("exam_id")
    return (
        Exam.objects.exclude(status=Exam.Status.DRAFT)
        .filter(OFFERED_ON_ITS_OWN | Q(course_id__in=enrolled) | Q(pk__in=attempted) | Q(pk__in=granted))
        .select_related("course")
    )


def _own_attempt(request, pk) -> ExamAttempt:
    attempt = get_object_or_404(ExamAttempt.objects.select_related("exam", "exam__course"), pk=pk, user=request.user)
    return attempts.expire_if_overdue(attempt)


EXAM_STATES = ("open", "upcoming", "closed")
EXAM_SCOPES = ("mine", "all")


def _exam_windows(now):
    """Database versions of "open now", "opens later" and "closed" (per-learner rules such as
    attempts left are still applied by `attempts.eligibility` and shown as `availability`)."""
    published = Q(status=Exam.Status.PUBLISHED)
    started = Q(opens_at__isnull=True) | Q(opens_at__lte=now)
    not_ended = Q(closes_at__isnull=True) | Q(closes_at__gt=now)
    return {
        "open": published & started & not_ended,
        "upcoming": published & Q(opens_at__gt=now) & not_ended,
        "closed": Q(status=Exam.Status.CLOSED) | Q(closes_at__lte=now),
    }


@extend_schema(
    parameters=[
        OpenApiParameter("course", str, description="Course slug"),
        OpenApiParameter("kind", str, enum=[c for c, _ in Exam.Kind.choices]),
        OpenApiParameter("search", str, description="Words in the exam or course title"),
        OpenApiParameter("state", str, enum=EXAM_STATES),
        OpenApiParameter(
            "scope",
            str,
            enum=EXAM_SCOPES,
            description="mine: exams from your courses, given to you, bought or already attempted. "
            "all (default): also free and paid exams you could still get.",
        ),
    ]
)
class ExamListView(generics.ListAPIView):
    serializer_class = LearnerExamSerializer
    filter_backends: list = []

    def get_queryset(self):
        request, user = self.request, self.request.user
        qs = learner_exams(user)
        if course := request.query_params.get("course"):
            qs = qs.filter(course__slug=course)
        if kind := choice_param(request, "kind", [c for c, _ in Exam.Kind.choices]):
            qs = qs.filter(kind=kind)
        if search := search_param(request):
            qs = qs.filter(Q(title__icontains=search) | Q(course__title__icontains=search))
        if choice_param(request, "scope", EXAM_SCOPES, default="all") == "mine":
            enrolled = Enrollment.objects.filter(user=user, status=Enrollment.Status.ACTIVE).values("course_id")
            granted = ExamAccess.objects.filter(user=user, status=ExamAccess.Status.ACTIVE).values("exam_id")
            attempted = ExamAttempt.objects.filter(user=user).values("exam_id")
            qs = qs.filter(Q(course_id__in=enrolled) | Q(pk__in=granted) | Q(pk__in=attempted))
        windows = _exam_windows(timezone.now())
        if state := choice_param(request, "state", EXAM_STATES):
            qs = qs.filter(windows[state])
        mine = ExamAttempt.objects.filter(user=user)
        qs = services.with_pool_totals(qs).prefetch_related(Prefetch("attempts", queryset=mine, to_attr="my_attempts"))
        # Open exams first (closing soonest), then upcoming (opening soonest), then closed (newest).
        rank = Case(
            When(windows["open"], then=Value(0)),
            When(windows["upcoming"], then=Value(1)),
            default=Value(2),
            output_field=IntegerField(),
        )
        return qs.annotate(window_rank=rank).order_by("window_rank", "closes_at", "opens_at", "-published_at", "pk")

    def get_serializer_context(self):
        context = super().get_serializer_context()
        if self.request.user.is_authenticated:
            enrolled = Enrollment.objects.filter(user=self.request.user, status=Enrollment.Status.ACTIVE)
            context["enrolled_course_ids"] = set(enrolled.values_list("course_id", flat=True))
            access = ExamAccess.objects.filter(user=self.request.user, status=ExamAccess.Status.ACTIVE)
            context["accessible_exam_ids"] = set(access.values_list("exam_id", flat=True))
        return context


class ExamDetailView(generics.RetrieveAPIView):
    serializer_class = LearnerExamDetailSerializer
    lookup_field = "slug"

    def get_queryset(self):
        return learner_exams(self.request.user)


class StartAttemptView(APIView):
    @extend_schema(request=None, responses={200: AttemptSerializer, 201: AttemptSerializer})
    def post(self, request, slug):
        exam = get_object_or_404(learner_exams(request.user), slug=slug)
        attempt, created = attempts.start(request.user, exam, request=request)
        data = AttemptSerializer(attempt, context={"request": request}).data
        return Response(data, status=status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class AttemptView(APIView):
    @extend_schema(responses=AttemptSerializer)
    def get(self, request, pk):
        return Response(AttemptSerializer(_own_attempt(request, pk), context={"request": request}).data)


class AnswerView(APIView):
    throttle_classes = [UserRateThrottle, ScopedRateThrottle]
    throttle_scope = "exam_answer"

    @extend_schema(request=AnswerInputSerializer, responses=AnswerResultSerializer)
    def put(self, request, pk, question_id):
        get_object_or_404(ExamAttempt, pk=pk, user=request.user)
        get_object_or_404(AttemptQuestion, pk=question_id, attempt_id=pk)
        data = AnswerInputSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        answer = attempts.save_answer(
            request.user, int(pk), int(question_id), data.validated_data["selected"], data.validated_data["flagged"]
        )
        return Response(
            {
                "question": answer.attempt_question_id,
                "selected": answer.selected,
                "flagged": answer.flagged,
                "saved_at": answer.saved_at,
            }  # fmt: skip
        )


class AdvanceView(APIView):
    throttle_classes = [UserRateThrottle, ScopedRateThrottle]
    throttle_scope = "exam_answer"

    @extend_schema(request=AdvanceInputSerializer, responses=AttemptSummarySerializer)
    def post(self, request, pk):
        get_object_or_404(ExamAttempt, pk=pk, user=request.user)
        data = AdvanceInputSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        attempt = attempts.advance(request.user, int(pk), data.validated_data["position"])
        return Response(AttemptSummarySerializer(attempt).data)


class SubmitView(APIView):
    @extend_schema(request=None, responses=AttemptSummarySerializer)
    def post(self, request, pk):
        get_object_or_404(ExamAttempt, pk=pk, user=request.user)
        attempt = attempts.submit(request.user, int(pk), request=request)
        return Response(AttemptSummarySerializer(attempt).data)


class AnswerSheetUploadSerializer(serializers.Serializer):
    file = serializers.FileField()


class AnswerSheetView(APIView):
    """The learner's PDF of written answers for one attempt. PUT replaces it
    (until the deadline); GET shows its processing status and pages."""

    throttle_classes = [UserRateThrottle, ScopedRateThrottle]
    parser_classes = [MultiPartParser]

    def get_throttles(self):
        self.throttle_scope = "exam_upload" if self.request.method == "PUT" else "exam_answer"
        return super().get_throttles()

    @extend_schema(responses=OpenApiTypes.OBJECT)
    def get(self, request, pk):
        attempt = _own_attempt(request, pk)
        return Response(answer_sheets.payload(sheet_of(attempt)))

    @extend_schema(request={"multipart/form-data": AnswerSheetUploadSerializer}, responses=AttemptSerializer)
    def put(self, request, pk):
        get_object_or_404(ExamAttempt, pk=pk, user=request.user)
        data = AnswerSheetUploadSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        try:
            answer_sheets.upload(request.user, int(pk), data.validated_data["file"], request=request)
        except ExamAttempt.DoesNotExist:
            raise Http404 from None
        attempt = get_object_or_404(ExamAttempt.objects.select_related("exam"), pk=pk, user=request.user)
        return Response(AttemptSerializer(attempt, context={"request": request}).data)


class AnswerSheetPageView(APIView):
    """One optimised page image of the learner's own answer sheet."""

    @extend_schema(responses={(200, "image/webp"): bytes})
    def get(self, request, pk, number):
        attempt = get_object_or_404(ExamAttempt, pk=pk, user=request.user)
        sheet = get_object_or_404(AnswerSheet, attempt=attempt, render_status=AnswerSheet.RenderStatus.READY)
        try:
            return answer_sheets.page_response(sheet, int(number))
        except AnswerSheetPage.DoesNotExist:
            raise Http404 from None


class AttemptResultView(APIView):
    @extend_schema(responses=AttemptResultSerializer)
    def get(self, request, pk):
        attempt = _own_attempt(request, pk)
        exam = attempt.exam
        released = results.attempt_released(attempt)
        payload = {
            "attempt": attempt,
            "exam": {
                "id": exam.pk,
                "slug": exam.slug,
                "title": exam.title,
                "kind": exam.kind,
                "format": exam.format,
                "show_answers": exam.show_answers,
                "show_explanations": exam.show_explanations,
            },  # fmt: skip
            "released": released,
            "release_note": ""
            if released
            else (
                "Your answers are being marked. The result appears here when the reviewer finishes."
                if attempt.awaiting_review
                else results.release_note(exam)
            ),
            "review_feedback": "",
            "answer_sheet": answer_sheets.payload(sheet_of(attempt)) if exam.format == Exam.Format.WRITTEN else None,
            "summary": None,
            "topics": [],
            "review": [],
            "ranking": None,
        }
        if released:
            payload["summary"] = results.summary(attempt)
            payload["topics"] = results.topic_breakdown(attempt)
            payload["review"] = results.review(attempt)
            review = getattr(attempt, "review", None)  # None when there is no review row
            payload["review_feedback"] = review.feedback if review else ""
            if exam.ranking_enabled:
                payload["ranking"] = results.ranking(exam, request.user)
        return Response(AttemptResultSerializer(payload).data)


@extend_schema(parameters=[OpenApiParameter("exam", str, description="Exam slug")])
class MyAttemptsView(generics.ListAPIView):
    """Every attempt of the signed-in learner, newest first (history and trends)."""

    serializer_class = HistoryItemSerializer
    filter_backends: list = []

    def get_queryset(self):
        attempts.expire_overdue_for(self.request.user)
        qs = ExamAttempt.objects.filter(user=self.request.user).select_related("exam")
        if exam := self.request.query_params.get("exam"):
            qs = qs.filter(exam__slug=exam)
        return qs.order_by("-started_at")


class MyAccessView(APIView):
    """What the signed-in user already holds, so every page can show "Enrolled"
    or "In your account" instead of a price: courses with an active enrollment,
    and exams opened by an active grant or purchase or by an enrolled course.

    Only slugs are returned. Whether an exam can be started right now (dates,
    attempts left) is still decided by `attempts.eligibility`."""

    @extend_schema(
        responses=inline_serializer(
            "MyAccess",
            {
                "courses": serializers.ListField(child=serializers.CharField()),
                "exams": serializers.ListField(child=serializers.CharField()),
            },
        )
    )
    def get(self, request):
        user = request.user
        enrolled = Enrollment.objects.filter(user=user, status=Enrollment.Status.ACTIVE)
        granted = ExamAccess.objects.filter(user=user, status=ExamAccess.Status.ACTIVE).values("exam_id")
        exams = (
            Exam.objects.exclude(status=Exam.Status.DRAFT)
            .filter(Q(pk__in=granted) | Q(course_id__in=enrolled.values("course_id")))
            .order_by("slug")
            .values_list("slug", flat=True)
        )
        courses = enrolled.order_by("course__slug").values_list("course__slug", flat=True)
        return Response({"courses": list(courses), "exams": list(exams)})
