"""Written-exam answer sheets: one PDF per attempt, uploaded by the learner.

The PDF is checked when it arrives (it must really be a PDF, open, and have
at most MAX_PAGES pages), stored in the private bucket, and rendered by the
worker into compressed WebP page images. Those pages are what reviewers mark
and what the learner sees; they are usually much smaller than a phone scan.
The original stays private and only staff who can open the review may
download it.

A learner can replace the sheet as often as they like until the attempt ends
(the deadline includes the exam's upload window). Uploads lock the attempt
row, so an upload and a submit for the same attempt run one after the other.
"""

import logging
from concurrent.futures import ThreadPoolExecutor

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.files.base import ContentFile
from django.db import transaction
from django.utils import timezone

from apps.audit import services as audit
from apps.catalog.resources import delete_names, inline_response, safe_filename
from common.exceptions import ConflictError, DomainError
from common.pdf_pages import WORKERS, PdfError, page_count, render_pages

from .models import AnswerSheet, AnswerSheetPage, Exam, ExamAttempt

logger = logging.getLogger(__name__)

MAX_PAGES = 60


def max_bytes() -> int:
    return getattr(settings, "ASSESSMENTS_ANSWER_SHEET_MAX_MB", 25) * 1024 * 1024


def _check_pdf(uploaded) -> bytes:
    size = uploaded.size or 0
    if size == 0:
        raise ValidationError({"file": ["The file is empty."]})
    if size > max_bytes():
        raise ValidationError({"file": [f"Answer sheets must be at most {max_bytes() // (1024 * 1024)} MB."]})
    data = uploaded.read()
    if not data.startswith(b"%PDF-"):
        raise ValidationError({"file": ["Upload your answers as a single PDF file."]})
    try:
        page_count(data, max_pages=MAX_PAGES)  # quick check; rendering happens in the worker
    except PdfError as exc:
        raise ValidationError({"file": [str(exc)]}) from None
    return data


def upload(user, attempt_id: int, uploaded, *, request=None) -> AnswerSheet:
    from .attempts import _locked, finalize, is_overdue

    data = _check_pdf(uploaded)
    overdue = False
    with transaction.atomic():
        attempt = _locked(attempt_id)
        if attempt.user_id != user.pk:
            raise ExamAttempt.DoesNotExist
        if attempt.exam.format != Exam.Format.WRITTEN:
            raise DomainError("This exam does not take answer sheets.", code="not_written")
        if not attempt.is_open:
            raise ConflictError("This attempt has ended.", code="attempt_closed")
        if is_overdue(attempt):
            overdue = True
        else:
            sheet = AnswerSheet.objects.select_for_update().filter(attempt=attempt).first()
            old_names = []
            if sheet is None:
                sheet = AnswerSheet(attempt=attempt)
            else:
                old_names = [sheet.file.name, *sheet.pages.values_list("image", flat=True)]
                sheet.pages.all().delete()
            sheet.original_name = safe_filename(getattr(uploaded, "name", "") or "answers.pdf")
            sheet.size_bytes = len(data)
            sheet.page_count = 0
            sheet.optimized_bytes = 0
            sheet.render_status = AnswerSheet.RenderStatus.PENDING
            sheet.render_error = ""
            sheet.uploaded_at = timezone.now()
            sheet.file.save("answers.pdf", ContentFile(data), save=False)
            sheet.save()
            storage = sheet.file.storage
            audit.record("assessments.answer_sheet_uploaded", actor=user, target=attempt, request=request,
                         size=len(data), replaced=bool(old_names))  # fmt: skip
            if old_names:
                transaction.on_commit(lambda: delete_names(storage, old_names))
            transaction.on_commit(lambda: queue_render(sheet.pk))
            return sheet
    if overdue:
        finalize(attempt_id, ExamAttempt.Status.EXPIRED)
        raise ConflictError("Time is up, so the answer sheet was not accepted.", code="attempt_closed")
    raise AssertionError("unreachable")


def queue_render(sheet_id: int) -> bool:
    from .tasks import render_answer_sheet

    try:
        render_answer_sheet.delay(sheet_id)
    except Exception:  # noqa: BLE001 - staff can retry; the upload itself succeeded
        logger.exception("Could not queue rendering for answer sheet %s", sheet_id)
        return False
    return True


@transaction.atomic
def request_render(sheet: AnswerSheet, *, actor, request=None) -> AnswerSheet:
    """Prepare the pages again (after a failure or a stuck queue)."""
    sheet = AnswerSheet.objects.select_for_update().get(pk=sheet.pk)
    sheet.render_status = AnswerSheet.RenderStatus.PENDING
    sheet.render_error = ""
    sheet.save(update_fields=["render_status", "render_error", "updated_at"])
    audit.record("assessments.answer_sheet_render_requested", actor=actor, target=sheet.attempt, request=request)
    transaction.on_commit(lambda: queue_render(sheet.pk))
    return sheet


def _set_failed(sheet_id: int, message: str):
    AnswerSheet.objects.filter(pk=sheet_id).update(
        render_status=AnswerSheet.RenderStatus.FAILED, render_error=message[:300]
    )


def mark_render_failed(sheet_id: int) -> None:
    _set_failed(sheet_id, "The pages could not be prepared. Try again in a few minutes.")


def render_sheet(sheet_id: int) -> None:
    """Render every page and swap them in. Called by the worker.

    Storage errors propagate so the task can retry; a PDF that can't be shown
    is marked failed with a message for the learner."""
    sheet = AnswerSheet.objects.filter(pk=sheet_id).first()
    if sheet is None:
        return
    field = AnswerSheetPage._meta.get_field("image")
    storage = field.storage
    source = sheet.file.name

    def put(number: int, image: tuple[bytes, int, int]) -> AnswerSheetPage:
        data, width, height = image
        page = AnswerSheetPage(sheet_id=sheet_id, number=number, width=width, height=height, size_bytes=len(data))
        page.image.name = storage.save(field.generate_filename(page, "page.webp"), ContentFile(data))
        return page

    futures = []
    try:
        with sheet.file.open("rb") as fh:
            data = fh.read()
        with ThreadPoolExecutor(max_workers=WORKERS) as pool:
            for number, image in enumerate(render_pages(data, max_pages=MAX_PAGES), start=1):
                futures.append(pool.submit(put, number, image))
        pages = [f.result() for f in futures]
    except BaseException as exc:
        delete_names(storage, [f.result().image.name for f in futures if f.done() and not f.exception()])
        if isinstance(exc, PdfError):
            _set_failed(sheet_id, str(exc))
            return
        raise

    new_names = [p.image.name for p in pages]
    with transaction.atomic():
        current = AnswerSheet.objects.select_for_update().filter(pk=sheet_id).first()
        if current is None or current.file.name != source:  # replaced or deleted meanwhile
            transaction.on_commit(lambda: delete_names(storage, new_names))
            return
        old_names = list(current.pages.values_list("image", flat=True))
        current.pages.all().delete()
        AnswerSheetPage.objects.bulk_create(pages)
        current.render_status = AnswerSheet.RenderStatus.READY
        current.render_error = ""
        current.page_count = len(pages)
        current.optimized_bytes = sum(p.size_bytes for p in pages)
        current.save(update_fields=["render_status", "render_error", "page_count", "optimized_bytes", "updated_at"])
        transaction.on_commit(lambda: delete_names(storage, old_names))


def page_response(sheet: AnswerSheet, number: int):
    page = sheet.pages.filter(number=number).first()
    if page is None:
        raise AnswerSheetPage.DoesNotExist
    return inline_response(page.image, "image/webp")


def original_response(sheet: AnswerSheet):
    from apps.catalog.resources import file_response

    class _File:  # the shape file_response expects
        pk = sheet.pk
        file = sheet.file
        original_name = sheet.original_name
        mime_type = "application/pdf"

    return file_response(_File)


def payload(sheet: AnswerSheet | None) -> dict | None:
    if sheet is None:
        return None
    return {
        "original_name": sheet.original_name,
        "size_bytes": sheet.size_bytes,
        "optimized_bytes": sheet.optimized_bytes,
        "page_count": sheet.page_count,
        "render_status": sheet.render_status,
        "render_error": sheet.render_error,
        "uploaded_at": sheet.uploaded_at,
        "pages": [
            {"number": p.number, "width": p.width, "height": p.height}
            for p in (sheet.pages.all() if sheet.render_status == AnswerSheet.RenderStatus.READY else [])
        ],
    }
