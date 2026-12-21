"""Staff endpoints for written answer sheets under /api/v1/admin/assessments/.

Reviews outside the caller's scope are 404. Reviewers only see the sheets
assigned to them; staff who can edit an exam see all of its sheets and assign
reviewers, one or many at a time.
"""

from django.db.models import Count, Q
from django.http import Http404
from django.shortcuts import get_object_or_404
from drf_spectacular.types import OpenApiTypes
from drf_spectacular.utils import OpenApiParameter, extend_schema, inline_serializer
from rest_framework import mixins, serializers, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.views import APIView

from common.pagination import StandardPagination

from . import answer_sheets, policies, reviews, services
from .admin_views import OpensExams, StaffPanel, _policy, _require
from .models import AnswerSheet, AnswerSheetPage, WrittenReview
from .review_serializers import (
    AssignInputSerializer,
    BulkCategoryInputSerializer,
    MarksInputSerializer,
    ReviewDetailSerializer,
    ReviewListSerializer,
)
from .serializers import sheet_of

OpensReviews = _policy(policies.can_open_reviews, "You cannot open answer sheets.")
REVIEW_STATES = ("unassigned", "assigned", "completed", "pending")


@extend_schema(
    parameters=[
        OpenApiParameter("exam", int),
        OpenApiParameter("state", str, enum=REVIEW_STATES, description="pending = not yet marked"),
        OpenApiParameter("reviewer", str, description="A reviewer's id, or 'me'"),
        OpenApiParameter("search", str, description="Learner name or email, or exam title"),
    ]
)
class ReviewViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    permission_classes = [StaffPanel, OpensReviews]
    filter_backends: list = []
    pagination_class = StandardPagination

    def get_serializer_class(self):
        return ReviewListSerializer if self.action == "list" else ReviewDetailSerializer

    def get_queryset(self):
        if getattr(self, "swagger_fake_view", False):
            return WrittenReview.objects.none()
        user = self.request.user
        qs = policies.visible_reviews(user).select_related(
            "attempt__exam__course", "attempt__user", "attempt__answer_sheet", "reviewer"
        )
        if self.action != "list":
            return qs
        params = self.request.query_params
        if (value := params.get("exam")) and value.isdigit():
            qs = qs.filter(attempt__exam_id=value)
        state = params.get("state")
        if state == "unassigned":
            qs = qs.filter(status=WrittenReview.Status.PENDING, reviewer__isnull=True)
        elif state == "assigned":
            qs = qs.filter(status=WrittenReview.Status.PENDING, reviewer__isnull=False)
        elif state == "pending":
            qs = qs.filter(status=WrittenReview.Status.PENDING)
        elif state == "completed":
            qs = qs.filter(status=WrittenReview.Status.COMPLETED)
        reviewer = params.get("reviewer")
        if reviewer == "me":
            qs = qs.filter(reviewer=user)
        elif reviewer == "none":
            qs = qs.filter(reviewer__isnull=True)
        elif reviewer and reviewer.isdigit():
            qs = qs.filter(reviewer_id=reviewer)
        if value := (params.get("search") or "").strip()[:100]:
            qs = qs.filter(
                Q(attempt__user__full_name__icontains=value)
                | Q(attempt__user__email__icontains=value)
                | Q(attempt__exam__title__icontains=value)
            )
        # Unmarked first (oldest submissions first), then marked (newest first).
        return (
            qs.order_by("-status", "attempt__ended_at", "pk")
            if state != "completed"
            else qs.order_by("-completed_at", "pk")
        )

    def _detail(self, review):
        review = self.get_queryset().get(pk=review.pk)
        return Response(ReviewDetailSerializer(review, context=self.get_serializer_context()).data)

    @extend_schema(request=MarksInputSerializer, responses=ReviewDetailSerializer)
    @action(detail=True, methods=["put"])
    def marks(self, request, pk=None):
        review = self.get_object()
        data = MarksInputSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        reviews.save_marks(
            request.user, review.pk, data.validated_data["marks"], data.validated_data.get("feedback"), request=request
        )
        return self._detail(review)

    @extend_schema(request=MarksInputSerializer, responses=ReviewDetailSerializer)
    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        review = self.get_object()
        data = MarksInputSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        reviews.complete(
            request.user, review.pk, data.validated_data["marks"], data.validated_data.get("feedback"), request=request
        )
        return self._detail(review)

    @extend_schema(request=None, responses=ReviewDetailSerializer)
    @action(detail=True, methods=["post"])
    def reopen(self, request, pk=None):
        review = self.get_object()
        reviews.reopen(request.user, review.pk, request=request)
        return self._detail(review)

    @extend_schema(request=None, responses=ReviewDetailSerializer)
    @action(detail=True, methods=["post"], url_path="render")
    def render(self, request, pk=None):
        """Prepare the page images again (after a failure)."""
        review = self.get_object()
        _require(policies.can_edit_exam(request.user, review.attempt.exam) or policies.can_mark(request.user, review))
        sheet = sheet_of(review.attempt)
        if sheet is None:
            raise Http404
        answer_sheets.request_render(sheet, actor=request.user, request=request)
        return self._detail(review)

    @extend_schema(responses={(200, "image/webp"): OpenApiTypes.BINARY})
    @action(detail=True, methods=["get"], url_path=r"pages/(?P<number>\d+)")
    def page(self, request, pk=None, number=None):
        review = self.get_object()
        sheet = get_object_or_404(
            AnswerSheet, attempt_id=review.attempt_id, render_status=AnswerSheet.RenderStatus.READY
        )
        try:
            return answer_sheets.page_response(sheet, int(number))
        except AnswerSheetPage.DoesNotExist:
            raise Http404 from None

    @extend_schema(responses={(200, "application/pdf"): OpenApiTypes.BINARY})
    @action(detail=True, methods=["get"])
    def original(self, request, pk=None):
        """The PDF exactly as the learner uploaded it."""
        review = self.get_object()
        sheet = sheet_of(review.attempt)
        if sheet is None or not sheet.file:
            raise Http404
        return answer_sheets.original_response(sheet)

    @extend_schema(
        request=AssignInputSerializer,
        responses=inline_serializer("ReviewAssignResult", {"updated": serializers.IntegerField()}),
    )
    @action(detail=False, methods=["post"])
    def assign(self, request):
        data = AssignInputSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        rows = reviews.assign(
            request.user, data.validated_data["reviews"], data.validated_data["reviewer"], request=request
        )
        return Response({"updated": len(rows)})


class ReviewerOptionsView(APIView):
    """People who can be given answer sheets to mark (for staff who assign them)."""

    permission_classes = [StaffPanel, OpensExams]

    @extend_schema(
        responses={
            200: {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "integer"},
                        "full_name": {"type": "string"},
                        "email": {"type": "string"},
                        "pending": {"type": "integer"},
                    },
                },
            }
        }
    )
    def get(self, request):
        qs = (
            reviews.reviewers()
            .annotate(pending=Count("written_reviews", filter=Q(written_reviews__status=WrittenReview.Status.PENDING)))
            .order_by("full_name", "email")
            .values("id", "full_name", "email", "pending")[:500]
        )
        return Response(list(qs))


class ExamBulkCategoryView(APIView):
    """Put many exams in one category at once (category null takes them out)."""

    permission_classes = [StaffPanel, OpensExams]

    @extend_schema(
        request=BulkCategoryInputSerializer,
        responses=inline_serializer("ExamBulkCategoryResult", {"updated": serializers.IntegerField()}),
    )
    def post(self, request):
        data = BulkCategoryInputSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        updated = services.move_exams_to_category(
            request.user, data.validated_data["exams"], data.validated_data["category"], request=request
        )
        return Response({"updated": updated})
