"""Staff tools for account email: delivery status, test send, and verification on someone's behalf.

The mail server itself is configured in the server environment (see
infrastructure/scripts/configure-smtp.sh), never through the API, so the password stays out of
the database, the browser and the logs.
"""

from __future__ import annotations

import logging

from django.conf import settings
from django.contrib.auth import get_user_model
from django.utils import timezone

from apps.audit import services as audit
from common.exceptions import ConflictError, DomainError

from . import emails, services

logger = logging.getLogger(__name__)
User = get_user_model()

# Backends that accept a message but never deliver it to an inbox.
_NON_DELIVERING = {
    "django.core.mail.backends.console.EmailBackend": "console",
    "django.core.mail.backends.dummy.EmailBackend": "dummy",
    "django.core.mail.backends.filebased.EmailBackend": "file",
}
BULK_LIMIT = 500


def delivers_mail() -> bool:
    return settings.EMAIL_BACKEND not in _NON_DELIVERING


def _require_delivery() -> None:
    if not delivers_mail():
        raise ConflictError(
            "No mail server is connected yet, so the email would not reach anyone. "
            "Connect one on the server first (configure-smtp.sh).",
            code="email_not_configured",
        )


def unverified_users():
    return User.objects.filter(is_active=True, email_verified_at__isnull=True)


def delivery_status() -> dict:
    """What staff need to judge whether email works. Never includes the password or the username."""
    backend = settings.EMAIL_BACKEND
    smtp = backend == "django.core.mail.backends.smtp.EmailBackend"
    if settings.EMAIL_USE_SSL:
        security = "ssl"
    elif settings.EMAIL_USE_TLS:
        security = "starttls"
    else:
        security = "none"
    return {
        "delivers": delivers_mail(),
        "backend": "smtp" if smtp else _NON_DELIVERING.get(backend, backend.rsplit(".", 2)[-2]),
        "host": settings.EMAIL_HOST if smtp else "",
        "port": settings.EMAIL_PORT if smtp else None,
        "security": security if smtp else "",
        "from_email": settings.DEFAULT_FROM_EMAIL,
        "verification_required": services.verification_required(),
        "unverified_users": unverified_users().count(),
    }


def send_test_email(*, actor, request=None) -> str:
    """Send now (not through the worker) so staff see the mail server's answer straight away."""
    _require_delivery()
    try:
        emails.send_test(actor.email)
    except Exception as exc:  # noqa: BLE001 - any SMTP, TLS or network failure is reported, not raised
        # The server's reply names the problem (bad login, TLS, refused) and never contains the password.
        reason = f"{type(exc).__name__}: {exc}"[:300]
        logger.warning("Test email failed: %s", reason)
        audit.record("email.test_failed", actor=actor, target=actor, request=request, reason=reason)
        raise DomainError(
            f"The mail server refused the test email. {reason}", code="email_failed", status_code=502
        ) from exc
    audit.record("email.test_sent", actor=actor, target=actor, request=request)
    return actor.email


def _guard_target(target, actor) -> None:
    if target.is_superuser and not actor.is_superuser:
        raise DomainError("Only a super administrator can modify another super administrator.", status_code=403)
    if not target.is_active:
        raise ConflictError("This account is deactivated. Reactivate it first.", code="user_inactive")
    if target.email_verified:
        raise ConflictError("This email address is already verified.", code="already_verified")


def resend_verification(*, target, actor, request=None) -> None:
    _guard_target(target, actor)
    _require_delivery()
    if not services.send_verification_email(target):
        raise DomainError(
            "We couldn't queue the email right now. Please try again shortly.",
            code="email_unavailable",
            status_code=503,
        )
    audit.record("account.verification_sent_by_staff", actor=actor, target=target, request=request)


def mark_verified(*, target, actor, request=None):
    """For a learner who proves their address another way (for example, by replying from it)."""
    _guard_target(target, actor)
    target.email_verified_at = timezone.now()
    target.save(update_fields=["email_verified_at"])
    audit.record("account.email_verified_by_staff", actor=actor, target=target, request=request)
    return target


def send_verification_to_all(*, actor, request=None) -> int:
    """Queue a fresh link for every active, unverified account (at most BULK_LIMIT, oldest first)."""
    _require_delivery()
    ids = list(unverified_users().order_by("date_joined").values_list("pk", flat=True)[:BULK_LIMIT])
    queued = sum(1 for user in User.objects.filter(pk__in=ids) if services.send_verification_email(user))
    audit.record("email.verification_bulk_sent", actor=actor, request=request, queued=queued, selected=len(ids))
    return queued
