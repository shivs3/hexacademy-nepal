from celery import shared_task

from . import attempts


@shared_task(name="apps.assessments.tasks.expire_overdue_attempts", ignore_result=True)
def expire_overdue_attempts() -> int:
    return attempts.expire_overdue_attempts()


@shared_task(
    bind=True,
    name="apps.assessments.tasks.render_answer_sheet",
    ignore_result=True,
    max_retries=3,
    acks_late=True,
)
def render_answer_sheet(self, sheet_id: int) -> None:
    from . import answer_sheets

    try:
        answer_sheets.render_sheet(sheet_id)
    except OSError as exc:  # storage or network trouble: try again, then give up visibly
        if self.request.retries >= self.max_retries:
            answer_sheets.mark_render_failed(sheet_id)
            raise
        raise self.retry(exc=exc, countdown=30 * 2**self.request.retries) from exc
    except Exception:
        answer_sheets.mark_render_failed(sheet_id)
        raise
