"""Comprehensive tests for authentication, roles, permissions, and admin bootstrap."""
from io import StringIO

import pytest
from django.core.exceptions import ValidationError
from django.core.management import call_command
from django.core.management.base import CommandError
from django.urls import reverse
from rest_framework import status
from rest_framework.test import APIClient

from apps.accounts.models import RolePermission, User, UserRole
from apps.audit_logs.models import AuditLog


@pytest.mark.django_db
class TestAccountsAndAuthentication:
    def test_user_model_uses_uuid_and_prevents_labourer_accounts(self) -> None:
        user = User.objects.create_user(
            username="priya.sharma",
            email="priya@adarshidcards.local",
            full_name="Priya Sharma",
            password="OfficePassword123!",
            role=UserRole.OFFICE_WORKER,
        )
        assert user.id is not None
        assert len(str(user.id)) == 36
        assert user.role == UserRole.OFFICE_WORKER
        assert not user.is_owner_admin
        assert "orders.view" in user.get_effective_permissions()
        assert "users.manage" not in user.get_effective_permissions()

        with pytest.raises(ValidationError):
            User.objects.create_user(
                username="labour.one",
                email="labour@adarshidcards.local",
                full_name="Labour Worker",
                password="OfficePassword123!",
                role="labourer",
            )

    def test_role_permission_overrides_work_dynamically(self) -> None:
        worker = User.objects.create_user(
            username="rahul.verma",
            email="rahul@adarshidcards.local",
            full_name="Rahul Verma",
            password="OfficePassword123!",
            role=UserRole.OFFICE_WORKER,
        )
        assert not worker.has_module_permission("audit_logs.view")

        RolePermission.objects.create(
            role=UserRole.OFFICE_WORKER,
            permission_code="audit_logs.view",
            description="Grant audit log visibility to office workers",
            is_granted=True,
        )
        assert worker.has_module_permission("audit_logs.view")

    def test_login_me_and_logout_flow_with_session_and_audit_log(self) -> None:
        User.objects.create_user(
            username="adarsh.admin",
            email="admin@adarshidcards.local",
            full_name="Adarsh Owner",
            password="StrongAdminPassword123!",
            role=UserRole.OWNER_ADMIN,
        )
        client = APIClient()

        # 1. Unauthenticated /me/ returns 403
        me_url = reverse("v1:auth-me")
        unauth_res = client.get(me_url)
        assert unauth_res.status_code == status.HTTP_403_FORBIDDEN
        assert unauth_res.json()["status"] == "error"

        # 2. Login succeeds and sets session cookie
        login_url = reverse("v1:auth-login")
        login_res = client.post(
            login_url,
            {"username": "adarsh.admin", "password": "StrongAdminPassword123!"},
            format="json",
        )
        assert login_res.status_code == status.HTTP_200_OK
        assert login_res.json()["user"]["username"] == "adarsh.admin"
        assert login_res.json()["user"]["role"] == UserRole.OWNER_ADMIN
        assert "csrfToken" in login_res.json()

        # 3. Authenticated /me/ returns current user profile
        auth_me_res = client.get(me_url)
        assert auth_me_res.status_code == status.HTTP_200_OK
        assert auth_me_res.json()["user"]["email"] == "admin@adarshidcards.local"

        # 4. Logout terminates session
        logout_url = reverse("v1:auth-logout")
        logout_res = client.post(logout_url, format="json")
        assert logout_res.status_code == status.HTTP_200_OK

        # 5. Subsequent /me/ is rejected
        post_logout_res = client.get(me_url)
        assert post_logout_res.status_code == status.HTTP_403_FORBIDDEN

        # 6. Audit logs recorded for login and logout
        actions = list(AuditLog.objects.values_list("action", flat=True))
        assert "AUTH_LOGIN" in actions
        assert "AUTH_LOGOUT" in actions

    def test_check_identifier_blocks_unknown_and_inactive_users(self) -> None:
        User.objects.create_user(
            username="active.staff",
            email="active.staff@adarshidcards.local",
            full_name="Active Staff",
            password="StrongPassword123!",
            role=UserRole.OFFICE_WORKER,
        )
        User.objects.create_user(
            username="inactive.staff",
            email="inactive.staff@adarshidcards.local",
            full_name="Inactive Staff",
            password="StrongPassword123!",
            role=UserRole.OFFICE_WORKER,
            is_active=False,
        )
        client = APIClient()
        url = reverse("v1:auth-check-identifier")

        missing_res = client.post(url, {"username": "doesnotexist"}, format="json")
        assert missing_res.status_code == status.HTTP_200_OK
        assert missing_res.json()["exists"] is False

        inactive_res = client.post(url, {"username": "inactive.staff"}, format="json")
        assert inactive_res.status_code == status.HTTP_200_OK
        assert inactive_res.json()["exists"] is False

        valid_res = client.post(url, {"username": "ACTIVE.STAFF"}, format="json")
        assert valid_res.status_code == status.HTTP_200_OK
        assert valid_res.json()["exists"] is True

        email_res = client.post(url, {"username": "active.staff@adarshidcards.local"}, format="json")
        assert email_res.status_code == status.HTTP_200_OK
        assert email_res.json()["exists"] is True

    def test_invalid_login_records_failed_audit_event(self) -> None:
        client = APIClient()
        login_url = reverse("v1:auth-login")
        res = client.post(
            login_url,
            {"username": "unknown.user", "password": "WrongPassword123!"},
            format="json",
        )
        assert res.status_code == status.HTTP_400_BAD_REQUEST
        assert res.json()["status"] == "error"
        assert AuditLog.objects.filter(action="AUTH_LOGIN_FAILED").exists()

    def test_password_change_updates_password_and_keeps_session(self) -> None:
        user = User.objects.create_user(
            username="office.user",
            email="office@adarshidcards.local",
            full_name="Office User",
            password="InitialPassword123!",
            role=UserRole.OFFICE_WORKER,
        )
        client = APIClient()
        client.login(username="office.user", password="InitialPassword123!")

        change_url = reverse("v1:auth-password-change")
        res = client.post(
            change_url,
            {
                "current_password": "InitialPassword123!",
                "new_password": "UpdatedPassword456!",
                "confirm_password": "UpdatedPassword456!",
            },
            format="json",
        )
        assert res.status_code == status.HTTP_200_OK

        user.refresh_from_db()
        assert user.check_password("UpdatedPassword456!")
        assert AuditLog.objects.filter(action="AUTH_PASSWORD_CHANGED", actor=user).exists()

    def test_user_list_restricted_to_owner_admin(self) -> None:
        admin = User.objects.create_user(
            username="admin.boss",
            email="boss@adarshidcards.local",
            full_name="Admin Boss",
            password="StrongPassword123!",
            role=UserRole.OWNER_ADMIN,
        )
        worker = User.objects.create_user(
            username="worker.one",
            email="worker1@adarshidcards.local",
            full_name="Worker One",
            password="StrongPassword123!",
            role=UserRole.OFFICE_WORKER,
        )
        url = reverse("v1:auth-user-list")
        client = APIClient()

        client.force_authenticate(user=worker)
        forbidden_res = client.get(url)
        assert forbidden_res.status_code == status.HTTP_403_FORBIDDEN

        client.force_authenticate(user=admin)
        ok_res = client.get(url)
        assert ok_res.status_code == status.HTTP_200_OK
        assert ok_res.json()["count"] == 2

    def test_create_initial_admin_management_command(self) -> None:
        # Refuses to run without password
        with pytest.raises(CommandError):
            call_command(
                "create_initial_admin",
                username="first.admin",
                email="first@adarshidcards.local",
                password="",
            )

        out = StringIO()
        call_command(
            "create_initial_admin",
            username="first.admin",
            email="first@adarshidcards.local",
            full_name="First Admin",
            password="BootstrapPassword123!",
            stdout=out,
        )
        created = User.objects.get(username="first.admin")
        assert created.role == UserRole.OWNER_ADMIN
        assert created.is_superuser
        assert AuditLog.objects.filter(action="ADMIN_BOOTSTRAPPED", actor=created).exists()

    def test_inactive_user_blocked_and_malformed_login_and_audit_sanitization(self) -> None:
        from django.test import RequestFactory
        from apps.audit_logs.services import record_audit_log

        worker = User.objects.create_user(
            username="deactivated.staff",
            email="deact@adarshidcards.local",
            full_name="Deactivated Staff",
            password="OfficePassword123!",
            role=UserRole.OFFICE_WORKER,
        )
        client = APIClient()
        client.force_authenticate(user=worker)

        worker.is_active = False
        worker.save(update_fields=["is_active"])

        assert client.get(reverse("v1:auth-me")).status_code == status.HTTP_403_FORBIDDEN
        assert client.post(reverse("v1:auth-logout"), format="json").status_code == status.HTTP_403_FORBIDDEN

        # Non-dict JSON body on login returns 400 instead of AttributeError 500
        anon = APIClient()
        bad_login = anon.post(reverse("v1:auth-login"), ["not", "a", "dict"], format="json")
        assert bad_login.status_code == status.HTTP_400_BAD_REQUEST

        # Invalid IP and extra-long module/summary values are sanitized safely
        req = RequestFactory().get("/", REMOTE_ADDR="999.999.999.999")
        log = record_audit_log(
            action="TEST\x00_ACTION",
            module="m" * 100,
            summary="x" * 1000,
            request=req,
        )
        assert log.ip_address is None
        assert "\x00" not in log.action
        assert len(log.module) <= 60
        assert len(log.summary) <= 255

        # Superuser login & UserSerializer permission resolution works cleanly
        admin_user = User.objects.create_superuser(
            username="super.check",
            email="super@adarshidcards.local",
            full_name="Super Check",
            password="SuperPassword123!",
        )
        assert "audit_logs.view" in admin_user.get_effective_permissions()
        res = anon.post(
            reverse("v1:auth-login"),
            {"username": "super.check", "password": "SuperPassword123!"},
            format="json",
        )
        assert res.status_code == status.HTTP_200_OK
        assert "audit_logs.view" in res.json()["user"]["permissions"]

    def test_invalid_and_blank_credentials_strictly_rejected(self) -> None:
        User.objects.create_superuser(
            username="real.admin",
            email="realadmin@adarshidcards.local",
            full_name="Real Admin",
            password="RealPassword123!",
        )
        anon = APIClient()
        login_url = reverse("v1:auth-login")

        for payload in [
            {"username": "", "password": ""},
            {"username": "real.admin", "password": ""},
            {"username": "any_rubbish_id", "password": "any_rubbish_password"},
            {"username": "real.admin", "password": "WrongPassword!"},
        ]:
            res = anon.post(login_url, payload, format="json")
            assert res.status_code == status.HTTP_400_BAD_REQUEST

        # Created Manager & Labour users also authenticate cleanly with real credentials
        mgr = User.objects.create_user(
            username="mgr.auth",
            email="",
            full_name="Auth Manager",
            password="ManagerAuth#2026",
            role=UserRole.OFFICE_WORKER,
        )
        lab = User.objects.create_user(
            username="lab.auth",
            email="",
            full_name="Auth Labour",
            password="LabourAuth#2026",
            role=UserRole.LABOUR,
        )
        for usr, pwd, expected_role in [
            (mgr, "ManagerAuth#2026", UserRole.OFFICE_WORKER),
            (lab, "LabourAuth#2026", UserRole.LABOUR),
        ]:
            cli = APIClient()
            res = cli.post(login_url, {"username": usr.username, "password": pwd}, format="json")
            assert res.status_code == status.HTTP_200_OK
            assert res.json()["user"]["username"] == usr.username
            assert res.json()["user"]["role"] == expected_role
            assert cli.get(reverse("v1:auth-me")).status_code == status.HTTP_200_OK
            assert cli.post(reverse("v1:auth-logout"), format="json").status_code == status.HTTP_200_OK

    def test_security_rbac_csrf_optional_email_and_password_policy(self) -> None:
        admin = User.objects.create_user(
            username="sec.admin",
            email="sec.admin@adarshidcards.local",
            full_name="Sec Admin",
            password="StrongPassword#2026",
            role=UserRole.OWNER_ADMIN,
        )
        users_url = reverse("v1:auth-user-list")

        # 1. Weak password rejected cleanly with 400
        api = APIClient()
        api.force_authenticate(user=admin)
        weak_res = api.post(
            users_url,
            {
                "full_name": "Weak Pass User",
                "username": "weak.user",
                "password": "123",
                "role": UserRole.OFFICE_WORKER,
            },
            format="json",
        )
        assert weak_res.status_code == status.HTTP_400_BAD_REQUEST

        # 2. Creating multiple users with optional blank email and labour role succeeds without 500/409
        m_res = api.post(
            users_url,
            {
                "full_name": "Manager Blank Email",
                "username": "mgr.noemail",
                "email": "",
                "password": "ManagerPassword#2026",
                "role": UserRole.OFFICE_WORKER,
            },
            format="json",
        )
        assert m_res.status_code == status.HTTP_201_CREATED
        assert m_res.json()["email"] is None

        l_res = api.post(
            users_url,
            {
                "full_name": "Labour Account",
                "username": "lab.account",
                "email": "",
                "password": "LabourPassword#2026",
                "role": UserRole.LABOUR,
            },
            format="json",
        )
        assert l_res.status_code == status.HTTP_201_CREATED
        assert l_res.json()["role"] == UserRole.LABOUR

        # 3. Labour account has 0 permissions and gets 403 across all operational & admin endpoints
        labour_user = User.objects.get(username="lab.account")
        lab_api = APIClient()
        lab_api.force_authenticate(user=labour_user)
        for ep in [
            reverse("v1:order-list-create"),
            reverse("v1:client-list-create"),
            reverse("v1:production-overview"),
            reverse("v1:labour:labourer-list-create"),
            reverse("v1:audit-log-list"),
            users_url,
        ]:
            assert lab_api.get(ep).status_code == status.HTTP_403_FORBIDDEN

        # 4. Deactivated user gets 403 across module endpoints even with existing auth
        mgr_user = User.objects.get(username="mgr.noemail")
        mgr_api = APIClient()
        mgr_api.force_authenticate(user=mgr_user)
        assert mgr_api.get(reverse("v1:order-list-create")).status_code == status.HTTP_200_OK
        mgr_user.is_active = False
        mgr_user.save(update_fields=["is_active"])
        assert mgr_api.get(reverse("v1:order-list-create")).status_code == status.HTTP_403_FORBIDDEN

        # 5. CSRF enforcement rejects session-authenticated POST without X-CSRFToken
        csrf_client = APIClient(enforce_csrf_checks=True)
        csrf_res = csrf_client.get(reverse("v1:auth-csrf"))
        csrf_token = csrf_res.json()["csrfToken"]
        login_ok = csrf_client.post(
            reverse("v1:auth-login"),
            {"username": "sec.admin", "password": "StrongPassword#2026"},
            format="json",
            HTTP_X_CSRFTOKEN=csrf_token,
        )
        assert login_ok.status_code == status.HTTP_200_OK
        post_csrf_token = login_ok.json()["csrfToken"]
        no_csrf_mut = csrf_client.post(
            reverse("v1:client-list-create"),
            {"name": "CSRF Blocked Client"},
            format="json",
        )
        assert no_csrf_mut.status_code == status.HTTP_403_FORBIDDEN
        with_csrf_mut = csrf_client.post(
            reverse("v1:client-list-create"),
            {"name": "CSRF Allowed Client"},
            format="json",
            HTTP_X_CSRFTOKEN=post_csrf_token,
        )
        assert with_csrf_mut.status_code == status.HTTP_201_CREATED
