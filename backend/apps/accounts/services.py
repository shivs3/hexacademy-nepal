"""Account domain services: registration, verification, password reset, roles."""

from __future__ import annotations

import logging
import secrets

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.contrib.auth.password_validation import validate_password
from django.contrib.auth.tokens import default_token_generator
from django.core import signing
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from django.utils.encoding import force_bytes, force_str
from django.utils.http import urlsafe_base64_decode, urlsafe_base64_encode
from rest_framework.exceptions import ValidationError

from apps.audit import services as audit
from common.exceptions import DomainError

from . import emails, roles
from .models import UserProfile

logger = logging.getLogger(__name__)
User = get_user_model()
_VERIFY_SALT = "accounts.email-verification"


@transaction.atomic
def register_user(*, email: str, password: str, full_name: str, phone: str = "", request=None) -> User:
    if User.objects.filter(email__iexact=email.strip()).exists():
        raise DomainError("An account with this email already exists.", code="email_taken")
    user = User.objects.create_user(email=email, password=password, full_name=full_name.strip(), phone=phone)
    UserProfile.objects.create(user=user)
    student, _ = Group.objects.get_or_create(name=roles.group_name(roles.STUDENT))
    user.groups.add(student)
    audit.record("account.registered", actor=user, target=user, request=request)
    if verification_required():  # paused site-wide: no link at sign-up; staff can bulk-send one later
        transaction.on_commit(lambda: send_verification_email(user))
    return user


# --- Email verification ---------------------------------------------------


def make_verification_token(user) -> str:
    return signing.dumps({"uid": user.pk, "email": user.email}, salt=_VERIFY_SALT)


def _enqueue(task, user_id: int) -> bool:
    """Hand an email to the worker. A broker outage is logged, not shown to the user as a crash."""
    try:
        task.delay(user_id)
    except Exception:  # noqa: BLE001
        logger.exception("Could not queue %s for user %s", task.name, user_id)
        return False
    return True


def send_verification_email(user) -> bool:
    from . import tasks

    return _enqueue(tasks.send_verification_email, user.pk)


def deliver_verification_email(user) -> None:
    """Build and send the email now (called by the worker)."""
    emails.send_verification(user, f"{settings.FRONTEND_URL}/verify-email?token={make_verification_token(user)}")


def verification_required() -> bool:
    return settings.EMAIL_VERIFICATION_REQUIRED


def require_verified_email(user, action: str) -> None:
    """Refuse `action` (e.g. "buy a course") until the learner has verified their email."""
    if verification_required() and not user.email_verified:
        raise DomainError(
            f"Please verify your email address before you {action}. "
            f"We sent a link to {user.email}; you can ask for a new one.",
            code="email_unverified",
            status_code=403,
        )


def verify_email(token: str) -> User:
    try:
        data = signing.loads(token, salt=_VERIFY_SALT, max_age=settings.EMAIL_VERIFICATION_TIMEOUT.total_seconds())
    except signing.SignatureExpired as exc:
        raise DomainError("This verification link has expired.", code="token_expired") from exc
    except signing.BadSignature as exc:
        raise DomainError("This verification link is invalid.", code="token_invalid") from exc
    user = User.objects.filter(pk=data.get("uid"), email=data.get("email")).first()
    if user is None:
        raise DomainError("This verification link is invalid.", code="token_invalid")
    if not user.email_verified:
        user.email_verified_at = timezone.now()
        user.save(update_fields=["email_verified_at"])
        audit.record("account.email_verified", actor=user, target=user)
    return user


# --- Password reset --------------------------------------------------------


def request_password_reset(email: str, request=None) -> None:
    """Always succeeds from the caller's perspective to avoid account enumeration."""
    user = User.objects.filter(email__iexact=email.strip(), is_active=True).first()
    if user is None:
        return
    from . import tasks

    _enqueue(tasks.send_password_reset_email, user.pk)
    audit.record("account.password_reset_requested", actor=user, target=user, request=request)


def deliver_password_reset(user) -> None:
    """Build and send the reset email now (called by the worker)."""
    uid = urlsafe_base64_encode(force_bytes(user.pk))
    token = default_token_generator.make_token(user)
    emails.send_password_reset(user, f"{settings.FRONTEND_URL}/reset-password?uid={uid}&token={token}")


def confirm_password_reset(*, uid: str, token: str, new_password: str, request=None) -> User:
    try:
        pk = force_str(urlsafe_base64_decode(uid))
        user = User.objects.get(pk=pk, is_active=True)
    except (TypeError, ValueError, OverflowError, User.DoesNotExist) as exc:
        raise DomainError("This reset link is invalid or has expired.", code="token_invalid") from exc
    if not default_token_generator.check_token(user, token):
        raise DomainError("This reset link is invalid or has expired.", code="token_invalid")
    user.set_password(new_password)
    # A completed reset also proves control of the mailbox.
    if not user.email_verified:
        user.email_verified_at = timezone.now()
    user.save()
    audit.record("account.password_reset_completed", actor=user, target=user, request=request)
    return user


# --- Roles -----------------------------------------------------------------


@transaction.atomic
def set_user_roles(*, target: User, role_slugs: list[str], actor: User, request=None) -> list[str]:
    """Replace the target's assignable roles. Super administrator cannot be granted here."""
    if not actor.has_perm("accounts.assign_roles"):
        raise DomainError("You cannot assign roles.", code="permission_denied", status_code=403)
    unknown = set(role_slugs) - set(roles.ASSIGNABLE_ROLES)
    if unknown:
        raise DomainError(f"Unknown or non-assignable roles: {', '.join(sorted(unknown))}.", code="invalid_role")
    if target.is_superuser and not actor.is_superuser:
        raise DomainError("Only a super administrator can modify another super administrator.", status_code=403)
    if target.pk == actor.pk:
        raise DomainError("You cannot change your own roles.", code="self_modification", status_code=403)

    before = roles.role_slugs_for(target)
    managed_names = [r.name for r in roles.ROLES.values()]
    target.groups.remove(*Group.objects.filter(name__in=managed_names))
    for slug in role_slugs:
        group, _ = Group.objects.get_or_create(name=roles.group_name(slug))
        target.groups.add(group)
    after = roles.role_slugs_for(target)
    audit.record("account.roles_changed", actor=actor, target=target, request=request, before=before, after=after)
    return after


def set_user_active(*, target: User, is_active: bool, actor: User, request=None) -> User:
    if target.pk == actor.pk:
        raise DomainError("You cannot change the status of your own account.", status_code=403)
    if target.is_superuser and not actor.is_superuser:
        raise DomainError("Only a super administrator can modify another super administrator.", status_code=403)
    # Existing sessions stop working immediately: ModelBackend.get_user rejects inactive users.
    target.is_active = is_active
    target.save(update_fields=["is_active"])
    audit.record("account.status_changed", actor=actor, target=target, request=request, is_active=is_active)
    return target


def generate_password() -> str:
    """A random 16-character password (about 95 bits), easy to read out: no 0/O or 1/l/I."""
    alphabet = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    while True:
        password = "".join(secrets.choice(alphabet) for _ in range(16))
        if any(c.isdigit() for c in password) and any(c.isupper() for c in password):
            return password


def set_password_by_staff(*, target: User, actor: User, password: str | None = None, request=None) -> str | None:
    """Give another user a new password. Returns the password only when it was generated here.

    The target's existing sessions stop working (Django ties sessions to the password hash), so
    whoever knew the old password is signed out. Staff and super-administrator accounts can only be
    reset by a super administrator, so support staff cannot take over a more privileged account.
    """
    if target.pk == actor.pk:
        raise DomainError("Change your own password from your profile.", code="self_modification", status_code=403)
    staff_roles = [s for s in roles.role_slugs_for(target) if s in roles.ROLES and roles.ROLES[s].staff]
    privileged = target.is_superuser or target.is_staff or bool(staff_roles)
    if privileged and not actor.is_superuser:
        raise DomainError(
            "Only a super administrator can reset the password of a staff account.",
            code="permission_denied",
            status_code=403,
        )
    generated = password is None
    if generated:
        password = generate_password()
    else:
        try:
            validate_password(password, user=target)
        except DjangoValidationError as exc:
            raise ValidationError({"password": list(exc.messages)}) from exc
    target.set_password(password)
    target.save(update_fields=["password"])
    audit.record("account.password_set_by_staff", actor=actor, target=target, request=request, generated=generated)
    return password if generated else None
