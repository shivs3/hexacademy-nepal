"""Offer package endpoints.

Staff (`commerce.manage_packages`):
  GET/POST          /admin/commerce/packages/            ?status= &search=
  GET/PATCH/DELETE  /admin/commerce/packages/<id>/
  GET               /admin/commerce/package-options/     courses and exams to choose from

Public (published packages only; inside them, published courses and exams only):
  GET /packages/?placement=slider|notices
  GET /packages/<slug>/

Buying goes through the access-request form (POST /access-requests/ {package}).
"""

from django.shortcuts import get_object_or_404
from django.utils.text import slugify
from drf_spectacular.utils import OpenApiParameter, extend_schema, extend_schema_field
from rest_framework import serializers, viewsets
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.assessments.models import Exam
from apps.catalog.models import Course
from apps.catalog.serializers import CourseCardSerializer, published_courses
from apps.cms import sanitize
from apps.cms.media import media_payload
from apps.cms.models import MediaAsset
from apps.cms.serializers import MediaRefSerializer
from common.permissions import HasPerm

from . import packages as service
from .models import Package
from .serializers import MONEY

MANAGE_PACKAGES = "commerce.manage_packages"
MAX_DESCRIPTION = 50_000


# --- Staff -----------------------------------------------------------------------------


class PackageItemSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    title = serializers.CharField()
    status = serializers.CharField()
    price = serializers.DecimalField(**MONEY)


class AdminPackageSerializer(serializers.ModelSerializer):
    image = serializers.PrimaryKeyRelatedField(
        queryset=MediaAsset.objects.filter(kind=MediaAsset.Kind.IMAGE), allow_null=True, required=False
    )
    image_detail = serializers.SerializerMethodField()
    slug = serializers.SlugField(max_length=220, required=False, allow_blank=True)
    courses = serializers.PrimaryKeyRelatedField(
        queryset=Course.objects.exclude(status=Course.Status.ARCHIVED), many=True, required=False, write_only=True
    )
    exams = serializers.PrimaryKeyRelatedField(
        queryset=Exam.objects.exclude(status=Exam.Status.CLOSED), many=True, required=False, write_only=True
    )
    course_items = serializers.SerializerMethodField()
    exam_items = serializers.SerializerMethodField()
    status = serializers.ChoiceField(choices=Package.Status.choices, required=False)
    current_price = serializers.SerializerMethodField()
    offer_is_live = serializers.SerializerMethodField()
    separate_value = serializers.SerializerMethodField()
    pending_requests = serializers.SerializerMethodField()

    class Meta:
        model = Package
        fields = [
            "id", "title", "slug", "summary", "description", "image", "image_detail", "badge", "price",
            "offer_price", "offer_ends_at", "status", "show_in_slider", "show_in_notices", "position",
            "published_at", "courses", "exams", "course_items", "exam_items", "current_price", "offer_is_live",
            "separate_value", "pending_requests", "created_at", "updated_at",
        ]  # fmt: skip
        read_only_fields = ["published_at", "created_at", "updated_at"]

    @extend_schema_field(MediaRefSerializer(allow_null=True))
    def get_image_detail(self, obj):
        return media_payload(obj.image) if obj.image_id else None

    @extend_schema_field(PackageItemSerializer(many=True))
    def get_course_items(self, obj) -> list[dict]:
        return [
            {"id": c.pk, "title": c.title, "status": c.status, "price": c.current_price()}
            for c in service.courses_of(obj)
        ]

    @extend_schema_field(PackageItemSerializer(many=True))
    def get_exam_items(self, obj) -> list[dict]:
        return [
            {"id": e.pk, "title": e.title, "status": e.status, "price": e.current_price()}
            for e in service.exams_of(obj)
        ]

    @extend_schema_field(serializers.DecimalField(**MONEY))
    def get_current_price(self, obj):
        return serializers.DecimalField(**MONEY).to_representation(obj.current_price())

    def get_offer_is_live(self, obj) -> bool:
        return obj.offer_is_live()

    @extend_schema_field(serializers.DecimalField(**MONEY))
    def get_separate_value(self, obj):
        return serializers.DecimalField(**MONEY).to_representation(service.separate_value(obj))

    def get_pending_requests(self, obj) -> int:
        return obj.requests.filter(status="pending").count()

    def validate_title(self, value):
        value = sanitize.clean_plain_text(value)
        if not value:
            raise serializers.ValidationError("This field may not be blank.")
        return value

    def validate_summary(self, value):
        return sanitize.clean_plain_text(value)

    def validate_badge(self, value):
        return sanitize.clean_plain_text(value)

    def validate_description(self, value):
        if len(value) > MAX_DESCRIPTION:
            raise serializers.ValidationError("The description is too long.")
        value = sanitize.clean_rich_text(value)
        return "" if sanitize.rich_text_is_empty(value) else value

    def _unique(self, items, label):
        ids = [i.pk for i in items]
        if len(set(ids)) != len(ids):
            raise serializers.ValidationError(f"Each {label} can only be added once.")
        return items

    def validate_courses(self, value):
        return self._unique(value, "course")

    def validate_exams(self, value):
        return self._unique(value, "exam")

    def validate(self, attrs):
        current = self.instance
        price = attrs.get("price", getattr(current, "price", None))
        offer = attrs.get("offer_price", getattr(current, "offer_price", None))
        ends = attrs.get("offer_ends_at", getattr(current, "offer_ends_at", None))
        if price is not None and price <= 0:
            raise serializers.ValidationError({"price": "Enter a price above zero."})
        if offer is not None and (offer <= 0 or (price is not None and offer >= price)):
            raise serializers.ValidationError(
                {"offer_price": "The offer price must be above zero and below the price."}
            )
        if ends is not None and offer is None:
            raise serializers.ValidationError({"offer_ends_at": "Set an offer price, or clear the end date."})
        if "slug" in attrs or current is None:
            slug = attrs.get("slug") or slugify(attrs.get("title") or getattr(current, "title", ""))[:200]
            if not slug:
                raise serializers.ValidationError({"slug": "Enter a link made of letters, numbers and hyphens."})
            attrs["slug"] = slug
        return attrs

    def _save(self, package, validated):
        request = self.context["request"]
        courses = validated.pop("courses", None)
        exams = validated.pop("exams", None)
        status = validated.pop("status", None)
        return service.save_package(
            package, data=validated, courses=courses, exams=exams, status=status, actor=request.user, request=request
        )

    def create(self, validated_data):
        return self._save(Package(), validated_data)

    def update(self, instance, validated_data):
        return self._save(instance, validated_data)


@extend_schema(
    parameters=[
        OpenApiParameter("status", str, enum=[c for c, _ in Package.Status.choices]),
        OpenApiParameter("search", str),
    ]
)
class AdminPackageViewSet(viewsets.ModelViewSet):
    serializer_class = AdminPackageSerializer
    permission_classes = [HasPerm(MANAGE_PACKAGES)]
    filter_backends: list = []
    http_method_names = ["get", "post", "patch", "delete", "head", "options"]

    def get_queryset(self):
        qs = service.with_items(Package.objects.all())
        params = self.request.query_params
        if (value := params.get("status")) in Package.Status.values:
            qs = qs.filter(status=value)
        return service.search_filter(qs, params.get("search", ""))

    def perform_destroy(self, instance):
        service.delete_package(instance, actor=self.request.user, request=self.request)


class PackageOptionSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    title = serializers.CharField()
    price = serializers.DecimalField(**MONEY)
    status = serializers.CharField()
    detail = serializers.CharField(allow_blank=True)
    category = serializers.CharField(allow_blank=True)


class PackageOptionsSerializer(serializers.Serializer):
    courses = PackageOptionSerializer(many=True)
    exams = PackageOptionSerializer(many=True)


def _course_category(course: Course) -> str:
    category = course.category
    if category is None:
        return ""
    return f"{category.parent.name} › {category.name}" if category.parent_id else category.name


class AdminPackageOptionsView(APIView):
    """Courses and exams a package can hold. Drafts are listed (marked) so a
    package can be prepared before its contents are published; publishing the
    package still requires every item to be published."""

    permission_classes = [HasPerm(MANAGE_PACKAGES)]

    @extend_schema(responses=PackageOptionsSerializer)
    def get(self, request):
        courses = Course.objects.exclude(status=Course.Status.ARCHIVED).select_related("category__parent")
        courses = courses.order_by("title")
        exams = Exam.objects.exclude(status=Exam.Status.CLOSED).select_related("course", "category__parent")
        exams = exams.order_by("title")
        payload = {
            "courses": [
                {
                    "id": c.pk,
                    "title": c.title,
                    "price": c.current_price(),
                    "status": c.status,
                    "detail": c.get_status_display(),
                    "category": _course_category(c),
                }
                for c in courses
            ],
            "exams": [
                {
                    "id": e.pk,
                    "title": e.title,
                    "price": e.current_price(),
                    "status": e.status,
                    "detail": e.get_status_display(),
                    "category": e.category.path if e.category_id else "",
                }
                for e in exams
            ],
        }
        return Response(PackageOptionsSerializer(payload).data)


# --- Public ----------------------------------------------------------------------------


class PackageLinkSerializer(serializers.Serializer):
    slug = serializers.CharField()
    title = serializers.CharField()


class PackageCardSerializer(serializers.Serializer):
    id = serializers.IntegerField()
    slug = serializers.CharField()
    title = serializers.CharField()
    summary = serializers.CharField()
    badge = serializers.CharField()
    image = MediaRefSerializer(allow_null=True)
    currency = serializers.CharField()
    price = serializers.DecimalField(**MONEY, help_text="The regular package price.")
    current_price = serializers.DecimalField(**MONEY, help_text="What a learner pays now (the offer while it lasts).")
    offer_ends_at = serializers.DateTimeField(allow_null=True, help_text="Set only while an offer with an end is live.")
    separate_value = serializers.DecimalField(
        **MONEY, allow_null=True, help_text="Published items bought one by one today, when above the current price."
    )
    course_count = serializers.IntegerField()
    exam_count = serializers.IntegerField()
    courses = PackageLinkSerializer(many=True)
    exams = PackageLinkSerializer(many=True)


class PackageExamSerializer(serializers.Serializer):
    slug = serializers.CharField()
    title = serializers.CharField()
    kind = serializers.CharField()
    kind_label = serializers.CharField()
    duration_minutes = serializers.IntegerField()
    answer_format = serializers.CharField()


class PackageDetailSerializer(PackageCardSerializer):
    description = serializers.CharField()
    course_cards = CourseCardSerializer(many=True)
    exam_details = PackageExamSerializer(many=True)


def package_cards(where: str = "", limit: int = 50) -> list[dict]:
    rows = service.placement(service.published_packages(), where)[:limit]
    return [c for c in (service.card(p) for p in rows) if c["course_count"] + c["exam_count"] > 0]


class PackageListView(APIView):
    permission_classes = [AllowAny]

    @extend_schema(
        parameters=[OpenApiParameter("placement", str, enum=["slider", "notices"])],
        responses=PackageCardSerializer(many=True),
    )
    def get(self, request):
        return Response(PackageCardSerializer(package_cards(request.query_params.get("placement", "")), many=True).data)


class PackageDetailView(APIView):
    permission_classes = [AllowAny]

    @extend_schema(responses=PackageDetailSerializer)
    def get(self, request, slug: str):
        package = get_object_or_404(service.published_packages(), slug=slug)
        data = service.card(package)
        ids = [c.pk for c in service.public_courses(package)]
        by_id = {c.pk: c for c in published_courses().filter(pk__in=ids)}
        data["description"] = package.description
        data["course_cards"] = [by_id[i] for i in ids if i in by_id]
        data["exam_details"] = [
            {
                "slug": e.slug,
                "title": e.title,
                "kind": e.kind,
                "kind_label": e.get_kind_display(),
                "duration_minutes": e.duration_minutes,
                "answer_format": e.format,
            }
            for e in service.public_exams(package)
        ]
        return Response(PackageDetailSerializer(data).data)
