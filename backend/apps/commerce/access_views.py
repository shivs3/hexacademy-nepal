"""Access requests (the checkout form) and staff control of what each learner can use.

Learner:
  GET  /checkout/item/?course=<slug> | ?exam=<slug> | ?package=<slug>
                                                      price, instructions, pending request
  POST /access-requests/                              send the form
  GET  /me/access-requests/                           my requests
  POST /me/access-requests/<number>/cancel/

Staff (`learning.manage_enrollments` or `commerce.manage_orders`):
  GET  /admin/commerce/requests/                      ?status= &kind= &search=
  POST /admin/commerce/requests/<id>/approve/         grants the course, exam or every item of a package
  POST /admin/commerce/requests/<id>/reject/          note required

Staff (`learning.manage_enrollments`):
  GET  /admin/users/<id>/access/                      courses, exams, batches, requests
  POST /admin/users/<id>/exam-access/                 {exam}
  POST /admin/exam-access/<id>/revoke/
  GET  /admin/access/options/                         what can be granted
  GET  /admin/access/people/?search=                  find active people to assign to
  POST /admin/access/assign/                          {users, courses, exams}: many at once

Course enrollments themselves are granted and revoked through the existing
/admin/learning/enrollments/ endpoints, and batches through
/admin/live-classes/batches/<id>/members/.
"""

from django.contrib.auth import get_user_model
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from drf_spectacular.utils import OpenApiParameter, extend_schema
from rest_framework import generics, mixins, status, viewsets
from rest_framework.decorators import action
from rest_framework.response import Response
from rest_framework.throttling import ScopedRateThrottle, UserRateThrottle
from rest_framework.views import APIView

from apps.assessments import access as exam_access
from apps.assessments.models import OFFERED_ON_ITS_OWN, Exam, ExamAccess, ExamCategory
from apps.catalog.models import Course
from apps.cms import sanitize
from apps.learning import services as enrollments
from apps.learning.models import Enrollment
from apps.live_classes.models import Batch, BatchMembership
from common.exceptions import DomainError
from common.permissions import HasPerm

from . import access_requests, packages
from .access_serializers import (
    AccessExamSerializer,
    AccessOptionsSerializer,
    AccessPersonSerializer,
    AccessRequestInputSerializer,
    AdminAccessRequestSerializer,
    AssignAccessResultSerializer,
    AssignAccessSerializer,
    CheckoutItemSerializer,
    DecisionSerializer,
    GrantExamSerializer,
    MyAccessRequestSerializer,
    UserAccessSerializer,
)
from .models import AccessRequest, PaymentSettings

MANAGE_ENROLLMENTS = "learning.manage_enrollments"
HANDLE_REQUESTS = HasPerm(MANAGE_ENROLLMENTS, "commerce.manage_orders", any_of=True)


def _instructions() -> str:
    return sanitize.clean_rich_text(PaymentSettings.load().request_instructions)


# --- Learner -------------------------------------------------------------------------


@extend_schema(
    parameters=[OpenApiParameter("course", str), OpenApiParameter("exam", str), OpenApiParameter("package", str)],
    responses=CheckoutItemSerializer,
)
class CheckoutItemView(APIView):
    def get(self, request):
        params = request.query_params
        course_slug, exam_slug, package_slug = params.get("course"), params.get("exam"), params.get("package")
        pending = AccessRequest.objects.filter(user=request.user, status=AccessRequest.Status.PENDING)
        if course_slug:
            course = get_object_or_404(Course.objects.filter(status=Course.Status.PUBLISHED), slug=course_slug)
            item = {
                "kind": "course",
                "slug": course.slug,
                "title": course.title,
                "price": course.current_price(),
                "list_price": course.price,
            }
            pending = pending.filter(course=course)
        elif exam_slug:
            exam = get_object_or_404(
                Exam.objects.filter(OFFERED_ON_ITS_OWN, status=Exam.Status.PUBLISHED), slug=exam_slug
            )
            item = {
                "kind": "exam",
                "slug": exam.slug,
                "title": exam.title,
                "price": exam.current_price(),
                "list_price": exam.price,
            }
            pending = pending.filter(exam=exam)
        elif package_slug:
            package = get_object_or_404(packages.published_packages(), slug=package_slug)
            item = {
                "kind": "package",
                "slug": package.slug,
                "title": package.title,
                "price": package.current_price(),
                "list_price": package.price,
                "includes": [c.title for c in packages.public_courses(package)]
                + [e.title for e in packages.public_exams(package)],
                "has_everything": not any(packages.missing_for(request.user, package)),
            }
            pending = pending.filter(package=package)
        else:
            raise DomainError("Choose a course, an exam or a package.")
        item.setdefault("includes", [])
        item.setdefault("has_everything", False)
        item["pending_request"] = pending.first()
        item["instructions"] = _instructions()
        return Response(CheckoutItemSerializer(item).data)


class AccessRequestCreateView(APIView):
    throttle_classes = [UserRateThrottle, ScopedRateThrottle]
    throttle_scope = "access_request"

    @extend_schema(request=AccessRequestInputSerializer, responses={201: MyAccessRequestSerializer})
    def post(self, request):
        data = AccessRequestInputSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        req = access_requests.create(request.user, request=request, **data.validated_data)
        return Response(MyAccessRequestSerializer(req).data, status=status.HTTP_201_CREATED)


class MyAccessRequestsView(generics.ListAPIView):
    serializer_class = MyAccessRequestSerializer
    filter_backends: list = []

    def get_queryset(self):
        return AccessRequest.objects.filter(user=self.request.user).select_related("course", "exam", "package")


class MyAccessRequestCancelView(APIView):
    @extend_schema(request=None, responses=MyAccessRequestSerializer)
    def post(self, request, number):
        req = get_object_or_404(AccessRequest, number=number, user=request.user)
        req = access_requests.cancel(req, actor=request.user, request=request)
        return Response(MyAccessRequestSerializer(req).data)


# --- Staff: requests -----------------------------------------------------------------


@extend_schema(
    parameters=[
        OpenApiParameter("status", str, enum=[c for c, _ in AccessRequest.Status.choices]),
        OpenApiParameter("kind", str, enum=[c for c, _ in AccessRequest.Kind.choices]),
        OpenApiParameter("search", str),
        OpenApiParameter("user", int),
    ]
)
class AdminAccessRequestViewSet(mixins.ListModelMixin, mixins.RetrieveModelMixin, viewsets.GenericViewSet):
    permission_classes = [HANDLE_REQUESTS]
    serializer_class = AdminAccessRequestSerializer
    filter_backends: list = []

    def get_queryset(self):
        qs = AccessRequest.objects.select_related("user", "handled_by")
        params = self.request.query_params
        if (value := params.get("status")) in AccessRequest.Status.values:
            qs = qs.filter(status=value)
        if (value := params.get("kind")) in AccessRequest.Kind.values:
            qs = qs.filter(kind=value)
        if (value := params.get("user", "")).isdigit():
            qs = qs.filter(user_id=int(value))
        if value := params.get("search", "").strip()[:100]:
            qs = qs.filter(
                Q(number__icontains=value)
                | Q(item_title__icontains=value)
                | Q(full_name__icontains=value)
                | Q(phone__icontains=value)
                | Q(user__email__icontains=value)
                | Q(payment_reference__icontains=value)
            )
        return qs

    @extend_schema(request=DecisionSerializer, responses=AdminAccessRequestSerializer)
    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        data = DecisionSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        req = access_requests.approve(self.get_object(), actor=request.user, request=request, **data.validated_data)
        return Response(AdminAccessRequestSerializer(req).data)

    @extend_schema(request=DecisionSerializer, responses=AdminAccessRequestSerializer)
    @action(detail=True, methods=["post"])
    def reject(self, request, pk=None):
        data = DecisionSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        req = access_requests.reject(self.get_object(), actor=request.user, request=request, **data.validated_data)
        return Response(AdminAccessRequestSerializer(req).data)


# --- Staff: one learner's access -----------------------------------------------------


def _target_user(pk):
    return get_object_or_404(get_user_model(), pk=pk)


class AdminUserAccessView(APIView):
    permission_classes = [HasPerm(MANAGE_ENROLLMENTS)]

    @extend_schema(responses=UserAccessSerializer)
    def get(self, request, pk):
        user = _target_user(pk)
        payload = {
            "user": user,
            "enrollments": Enrollment.objects.filter(user=user).select_related("course", "granted_by"),
            "exam_access": ExamAccess.objects.filter(user=user).select_related("exam", "granted_by"),
            "batches": BatchMembership.objects.filter(user=user).select_related("batch", "batch__course"),
            "requests": AccessRequest.objects.filter(user=user).select_related("user", "handled_by")[:50],
        }
        return Response(UserAccessSerializer(payload).data)


class AdminUserExamAccessView(APIView):
    permission_classes = [HasPerm(MANAGE_ENROLLMENTS)]

    @extend_schema(request=GrantExamSerializer, responses={200: AccessExamSerializer, 201: AccessExamSerializer})
    def post(self, request, pk):
        user = _target_user(pk)
        if not user.is_active:
            raise DomainError("This account is deactivated.")
        data = GrantExamSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        access, changed = exam_access.grant(user, data.validated_data["exam"], actor=request.user, request=request)
        return Response(AccessExamSerializer(access).data, status=status.HTTP_201_CREATED if changed else 200)


class AdminExamAccessRevokeView(APIView):
    permission_classes = [HasPerm(MANAGE_ENROLLMENTS)]

    @extend_schema(request=None, responses=AccessExamSerializer)
    def post(self, request, pk):
        access = exam_access.revoke(get_object_or_404(ExamAccess, pk=pk), actor=request.user, request=request)
        return Response(AccessExamSerializer(access).data)


class AdminAccessOptionsView(APIView):
    permission_classes = [HasPerm(MANAGE_ENROLLMENTS)]

    @extend_schema(responses=AccessOptionsSerializer)
    def get(self, request):
        courses = Course.objects.exclude(status=Course.Status.DRAFT).order_by("title")
        exams = Exam.objects.filter(status=Exam.Status.PUBLISHED).select_related("course", "category").order_by("title")
        categories = ExamCategory.objects.select_related("parent").order_by("parent__position", "position", "name")
        batches = Batch.objects.filter(status=Batch.Status.ACTIVE).select_related("course").order_by("name")
        payload = {
            "courses": [
                {"id": c.pk, "title": c.title, "price": c.current_price(), "detail": c.get_status_display()}
                for c in courses
            ],
            "exams": [
                {
                    "id": e.pk,
                    "title": e.title,
                    "price": e.current_price(),
                    "detail": f"{e.get_kind_display()} · {e.course.title}" if e.course_id else e.get_kind_display(),
                    "categories": [c for c in (e.category_id, e.category.parent_id if e.category else None) if c],
                }
                for e in exams
            ],
            "exam_categories": [{"id": c.pk, "name": c.path, "parent": c.parent_id} for c in categories],
            "batches": [{"id": b.pk, "title": b.name, "price": 0, "detail": b.course.title} for b in batches],
        }
        return Response(AccessOptionsSerializer(payload).data)


PEOPLE_LIMIT = 20


class AdminAccessPeopleView(APIView):
    """A small lookup for the assign page: name and email only, active
    accounts, at least two characters typed. Staff who grant access already
    find people by email, so this shows nothing new to them."""

    permission_classes = [HasPerm(MANAGE_ENROLLMENTS)]

    @extend_schema(parameters=[OpenApiParameter("search", str)], responses=AccessPersonSerializer(many=True))
    def get(self, request):
        term = request.query_params.get("search", "").strip()[:100]
        if len(term) < 2:
            return Response([])
        people = (
            get_user_model()
            .objects.filter(is_active=True)
            .filter(Q(email__icontains=term) | Q(full_name__icontains=term) | Q(phone__icontains=term))
            .order_by("full_name", "email")[:PEOPLE_LIMIT]
        )
        return Response(AccessPersonSerializer(people, many=True).data)


class AdminAssignAccessView(APIView):
    """Give several people several courses and exams in one go. All or
    nothing: one failure rolls the whole assignment back. Each grant goes
    through the same service (and audit entry) as a single grant."""

    permission_classes = [HasPerm(MANAGE_ENROLLMENTS)]

    @extend_schema(request=AssignAccessSerializer, responses=AssignAccessResultSerializer)
    def post(self, request):
        data = AssignAccessSerializer(data=request.data)
        data.is_valid(raise_exception=True)
        v = data.validated_data
        results = []
        with transaction.atomic():
            for user in v["users"]:
                row = {"user": user.pk, "user_name": user.get_full_name() or user.email}
                for course in v["courses"]:
                    _, added = enrollments.grant(user, course, actor=request.user, request=request)
                    results.append({**row, "kind": "course", "item": course.pk, "title": course.title, "added": added})
                for exam in v["exams"]:
                    _, added = exam_access.grant(user, exam, actor=request.user, request=request)
                    results.append({**row, "kind": "exam", "item": exam.pk, "title": exam.title, "added": added})
        added = sum(r["added"] for r in results)
        payload = {"added": added, "already_had": len(results) - added, "results": results}
        return Response(AssignAccessResultSerializer(payload).data)
