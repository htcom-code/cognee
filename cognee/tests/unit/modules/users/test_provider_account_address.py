"""An account that logs in with a provider keeps the address the provider verified.

Otherwise a member could take the address of a colleague who has not logged in yet, and that
colleague's first login would open the member's account.
"""

import asyncio
import pathlib
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

import cognee
from cognee.modules.users.authentication.get_client_auth_backend import get_client_auth_backend
from cognee.modules.users.methods import create_user, get_user_by_email
from cognee.modules.users.methods.get_or_create_provider_user import get_or_create_provider_user

SETTINGS = {
    "LOGIN_GITHUB_CLIENT_ID": "github-client",
    "LOGIN_GITHUB_CLIENT_SECRET": "github-secret",
    "LOGIN_REDIRECT_URI": "https://api.example.test/api/v1/auth/provider-callback",
    "LOGIN_UI_URL": "https://ui.example.test",
    "LOGIN_GITHUB_ORGANIZATION": "example",
}
_SYSTEM_ROOT = str(
    pathlib.Path(__file__).resolve().parents[3] / ".cognee_system" / "test_provider_address"
)


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    from cognee.infrastructure.databases.relational import get_relational_engine
    from cognee.infrastructure.databases.relational.create_relational_engine import (
        create_relational_engine,
    )

    cognee.config.system_root_directory(_SYSTEM_ROOT)
    create_relational_engine.cache_clear()

    async def _create():
        await get_relational_engine().delete_database()
        await get_relational_engine().create_database()

    asyncio.run(_create())
    create_relational_engine.cache_clear()


@pytest.fixture
def client(monkeypatch):
    from cognee.api.client import app

    for name, value in SETTINGS.items():
        monkeypatch.setenv(name, value)
    with TestClient(app, raise_server_exceptions=False) as test_client:
        yield test_client


def _patch_me(client, user, **changes):
    token = client.portal.call(get_client_auth_backend().get_strategy().write_token, user)
    client.cookies.clear()
    return client.patch(
        "/api/v1/users/me", json=changes, headers={"Authorization": f"Bearer {token}"}
    )


def _address() -> str:
    return f"{uuid4()}@example.com"


def test_nobody_takes_the_address_of_a_colleague(client):
    member = client.portal.call(get_or_create_provider_user, _address())
    colleague = _address()

    refused = _patch_me(client, member, email=colleague)
    assert refused.status_code == 403
    assert "address" in refused.text
    # Nor by way of an account with a password, which may change its address.
    assert _patch_me(client, member, password="a long enough password").status_code == 403

    account = client.portal.call(get_or_create_provider_user, colleague)
    assert account.id != member.id


def test_the_same_address_again_is_no_change(client):
    member = client.portal.call(get_or_create_provider_user, _address())
    assert _patch_me(client, member, email=member.email).status_code == 200


def test_an_account_with_a_password_changes_its_address(client):
    email, new = _address(), _address()
    user = client.portal.call(create_user, email, "a long enough password")
    assert _patch_me(client, user, email=new).status_code == 200
    assert client.portal.call(get_user_by_email, new).id == user.id


def test_without_a_provider_login_nothing_changes(client, monkeypatch):
    user = client.portal.call(create_user, _address(), None)
    for name in SETTINGS:
        monkeypatch.delenv(name)
    assert _patch_me(client, user, email=_address()).status_code == 200
