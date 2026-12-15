import json

import pytest
from rest_framework.test import APIClient

from apps.accounts import roles
from apps.accounts.services import generate_password
from apps.audit.models import AuditLog
from conftest import DEFAULT_PASSWORD

pytestmark = pytest.mark.django_db


def url(user):
    return f"/api/v1/admin/users/{user.pk}/set-password/"


def signed_in(user):
    client = APIClient()
    res = client.post("/api/v1/auth/login/", {"email": user.email, "password": DEFAULT_PASSWORD}, format="json")
    assert res.status_code == 200
    assert client.get("/api/v1/users/me/").status_code == 200
    return client


def test_generated_password_is_returned_once_works_and_signs_the_user_out(client_for, make_user):
    staff = client_for(roles.SUPPORT_STAFF)
    learner = make_user()
    old_session = signed_in(learner)

    res = staff.post(url(learner), {}, format="json")
    assert res.status_code == 200
    assert res["Cache-Control"] == "no-store"
    password = res.data["password"]
    assert len(password) == 16

    learner.refresh_from_db()
    assert learner.check_password(password) and not learner.check_password(DEFAULT_PASSWORD)
    assert old_session.get("/api/v1/users/me/").status_code in (401, 403)
    res = APIClient().post("/api/v1/auth/login/", {"email": learner.email, "password": password}, format="json")
    assert res.status_code == 200


def test_typed_password_is_validated_and_never_echoed_or_logged(client_for, make_user):
    staff = client_for(roles.SUPPORT_STAFF)
    learner = make_user()

    res = staff.post(url(learner), {"password": "short"}, format="json")
    assert res.status_code == 400
    learner.refresh_from_db()
    assert learner.check_password(DEFAULT_PASSWORD)

    res = staff.post(url(learner), {"password": "Lalitpur-Garden-77"}, format="json")
    assert res.status_code == 200 and res.data["password"] is None
    learner.refresh_from_db()
    assert learner.check_password("Lalitpur-Garden-77")

    logs = AuditLog.objects.filter(action="account.password_set_by_staff", target_id=str(learner.pk))
    assert logs.count() == 1
    log = logs.get()
    assert log.actor_id == staff.user.pk and log.metadata["generated"] is False
    assert "Lalitpur-Garden-77" not in json.dumps(log.metadata)


def test_password_reset_needs_the_user_status_permission(client_for, make_user):
    learner = make_user()
    for client in (client_for(roles.CONTENT_EDITOR), client_for(roles.FINANCE_MANAGER), client_for()):
        assert client.post(url(learner), {}, format="json").status_code == 403
    learner.refresh_from_db()
    assert learner.check_password(DEFAULT_PASSWORD)


def test_only_a_super_admin_can_reset_staff_or_super_admin_accounts(client_for, make_user):
    support = client_for(roles.SUPPORT_STAFF)
    for target in (make_user(roles.SUPER_ADMIN), make_user(roles.INSTRUCTOR), make_user(roles.SUPPORT_STAFF)):
        res = support.post(url(target), {}, format="json")
        assert res.status_code == 403
        target.refresh_from_db()
        assert target.check_password(DEFAULT_PASSWORD)

    boss = client_for(roles.SUPER_ADMIN)
    instructor = make_user(roles.INSTRUCTOR)
    assert boss.post(url(instructor), {}, format="json").status_code == 200


def test_nobody_resets_their_own_password_here(client_for):
    boss = client_for(roles.SUPER_ADMIN)
    res = boss.post(url(boss.user), {}, format="json")
    assert res.status_code == 403 and res.data["error"]["code"] == "self_modification"


def test_generated_passwords_are_varied_and_readable():
    seen = {generate_password() for _ in range(50)}
    assert len(seen) == 50
    for p in seen:
        assert len(p) == 16 and not set(p) & set("0O1lI")
        assert any(c.isdigit() for c in p) and any(c.isupper() for c in p)
