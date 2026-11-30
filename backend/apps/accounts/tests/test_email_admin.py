from smtplib import SMTPAuthenticationError

import pytest
from django.core import mail

from apps.accounts import emails, roles
from apps.audit.models import AuditLog

pytestmark = pytest.mark.django_db
CONSOLE = "django.core.mail.backends.console.EmailBackend"


def test_support_staff_can_resend_a_verification_link(client_for, make_user):
    staff = client_for(roles.SUPPORT_STAFF)
    learner = make_user(verified=False)
    res = staff.post(f"/api/v1/admin/users/{learner.pk}/send-verification/")
    assert res.status_code == 202
    assert mail.outbox[-1].to == [learner.email] and "verify-email?token=" in mail.outbox[-1].body
    assert AuditLog.objects.filter(action="account.verification_sent_by_staff", target_id=str(learner.pk)).exists()


def test_resend_refuses_verified_inactive_and_when_mail_is_not_connected(client_for, make_user, settings):
    staff = client_for(roles.SUPPORT_STAFF)
    assert (
        staff.post(f"/api/v1/admin/users/{make_user().pk}/send-verification/").data["error"]["code"]
        == "already_verified"
    )
    inactive = make_user(verified=False, is_active=False)
    assert staff.post(f"/api/v1/admin/users/{inactive.pk}/send-verification/").data["error"]["code"] == "user_inactive"
    settings.EMAIL_BACKEND = CONSOLE
    res = staff.post(f"/api/v1/admin/users/{make_user(verified=False).pk}/send-verification/")
    assert res.status_code == 409 and res.data["error"]["code"] == "email_not_configured"
    assert mail.outbox == []


def test_staff_can_mark_an_email_verified_and_it_is_audited(client_for, make_user):
    staff = client_for(roles.SUPPORT_STAFF)
    learner = make_user(verified=False)
    res = staff.post(f"/api/v1/admin/users/{learner.pk}/mark-verified/")
    assert res.status_code == 200 and res.data["email_verified"] is True
    learner.refresh_from_db()
    assert learner.email_verified
    log = AuditLog.objects.get(action="account.email_verified_by_staff", target_id=str(learner.pk))
    assert log.actor_id == staff.user.pk


def test_verification_tools_need_the_user_status_permission(client_for, make_user):
    learner = make_user(verified=False)
    for client in (client_for(roles.CONTENT_EDITOR), client_for(roles.FINANCE_MANAGER), client_for()):
        assert client.post(f"/api/v1/admin/users/{learner.pk}/mark-verified/").status_code == 403
        assert client.post(f"/api/v1/admin/users/{learner.pk}/send-verification/").status_code == 403
    learner.refresh_from_db()
    assert not learner.email_verified


def test_support_staff_cannot_mark_a_super_admin(client_for, make_user):
    boss = make_user(roles.SUPER_ADMIN, verified=False)
    res = client_for(roles.SUPPORT_STAFF).post(f"/api/v1/admin/users/{boss.pk}/mark-verified/")
    assert res.status_code == 403


def test_email_status_is_super_admin_only_and_never_shows_the_password(client_for, make_user, settings):
    settings.EMAIL_BACKEND = "django.core.mail.backends.smtp.EmailBackend"
    settings.EMAIL_HOST = "smtp.example.com"
    settings.EMAIL_PORT = 465
    settings.EMAIL_USE_SSL, settings.EMAIL_USE_TLS = True, False
    settings.EMAIL_HOST_USER = "mailbox@example.com"
    settings.EMAIL_HOST_PASSWORD = "not-for-the-browser"
    make_user(verified=False)
    assert client_for(roles.SUPPORT_STAFF).get("/api/v1/admin/email/").status_code == 403
    res = client_for(roles.SUPER_ADMIN).get("/api/v1/admin/email/")
    assert res.status_code == 200
    assert res.data["delivers"] is True and res.data["backend"] == "smtp"
    assert (res.data["host"], res.data["port"], res.data["security"]) == ("smtp.example.com", 465, "ssl")
    assert res.data["unverified_users"] == 1
    assert "not-for-the-browser" not in res.content.decode() and "mailbox@" not in res.content.decode()


def test_email_status_reports_console_as_not_delivering(client_for, settings):
    settings.EMAIL_BACKEND = CONSOLE
    res = client_for(roles.SUPER_ADMIN).get("/api/v1/admin/email/")
    assert res.data["delivers"] is False and res.data["backend"] == "console" and res.data["host"] == ""


def test_test_email_goes_to_the_requesting_admin(client_for):
    admin = client_for(roles.SUPER_ADMIN)
    res = admin.post("/api/v1/admin/email/test/")
    assert res.status_code == 200
    assert mail.outbox[-1].to == [admin.user.email] and "Test email" in mail.outbox[-1].subject
    assert AuditLog.objects.filter(action="email.test_sent").exists()
    assert client_for(roles.SUPPORT_STAFF).post("/api/v1/admin/email/test/").status_code == 403


def test_test_email_reports_the_mail_server_error(client_for, monkeypatch):
    def refuse(to):
        raise SMTPAuthenticationError(535, b"Authentication Failed")

    monkeypatch.setattr(emails, "send_test", refuse)
    res = client_for(roles.SUPER_ADMIN).post("/api/v1/admin/email/test/")
    assert res.status_code == 502 and res.data["error"]["code"] == "email_failed"
    assert "SMTPAuthenticationError" in res.data["error"]["message"]
    assert AuditLog.objects.filter(action="email.test_failed").exists()


def test_bulk_send_reaches_only_active_unverified_accounts(client_for, make_user):
    pending = [make_user(verified=False), make_user(verified=False)]
    make_user()  # verified
    make_user(verified=False, is_active=False)
    admin = client_for(roles.SUPER_ADMIN)  # verified by default
    mail.outbox.clear()
    res = admin.post("/api/v1/admin/email/send-verification/")
    assert res.status_code == 202 and "2 accounts" in res.data["detail"]
    assert sorted(m.to[0] for m in mail.outbox) == sorted(u.email for u in pending)
    log = AuditLog.objects.get(action="email.verification_bulk_sent")
    assert log.metadata["queued"] == 2
    assert client_for(roles.SUPPORT_STAFF).post("/api/v1/admin/email/send-verification/").status_code == 403


def test_bulk_send_refuses_without_a_mail_server(client_for, make_user, settings):
    make_user(verified=False)
    settings.EMAIL_BACKEND = CONSOLE
    res = client_for(roles.SUPER_ADMIN).post("/api/v1/admin/email/send-verification/")
    assert res.status_code == 409 and res.data["error"]["code"] == "email_not_configured"
