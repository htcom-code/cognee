"""The team of LOGIN_TEAM_NAME, and adding people to a team by address.

The contract: a new account is in the team from its first login, the owner is the person the
settings name, and nobody returns to a team by logging in. Accounts and teams are rows in a
real database.
"""

import asyncio
import pathlib
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

import cognee
from cognee.api.v1.permissions.routers import get_permissions_router
from cognee.exceptions import CogneeApiError
from cognee.modules.users.authentication.provider_login import get_provider_login_config
from cognee.modules.users.methods import create_user, get_authenticated_user, get_user_by_email
from cognee.modules.users.methods.get_or_create_provider_user import get_or_create_provider_user
from cognee.modules.users.tenants.methods import (
    create_tenant,
    ensure_login_team,
    get_login_team_id,
    get_user_tenants,
    remove_user_from_tenant,
)

OWNER = "owner@example.com"
SETTINGS = {
    "LOGIN_GOOGLE_CLIENT_ID": "google-client",
    "LOGIN_GOOGLE_CLIENT_SECRET": "google-secret",
    "LOGIN_REDIRECT_URI": "https://api.example.test/api/v1/auth/provider-callback",
    "LOGIN_UI_URL": "https://ui.example.test",
    "LOGIN_ALLOWED_EMAILS": "@example.com",
    "LOGIN_TEAM_NAME": "Example",
    "LOGIN_TEAM_OWNER": "Owner@Example.com",
}
_SYSTEM_ROOT = str(
    pathlib.Path(__file__).resolve().parents[3] / ".cognee_system" / "test_login_team"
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


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    for name, value in SETTINGS.items():
        monkeypatch.setenv(name, value)


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(get_permissions_router(), prefix="/permissions")

    @app.exception_handler(CogneeApiError)
    async def _handle(_request, exc):
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.message})

    with TestClient(app) as test_client:
        yield test_client


def _address() -> str:
    return f"{uuid4()}@example.com"


async def _first_login(email: str):
    return await get_or_create_provider_user(
        email, await get_login_team_id(await get_provider_login_config())
    )


async def _team() -> UUID:
    config = await get_provider_login_config()
    await ensure_login_team(config)
    return await get_login_team_id(config)


async def _team_names(email: str) -> list[str]:
    return [team["name"] for team in await get_user_tenants(await get_user_by_email(email))]


def _act_as(client, email: str) -> None:
    user = client.portal.call(get_user_by_email, email)
    client.app.dependency_overrides[get_authenticated_user] = lambda: user


def _add(client, team_id, email: str):
    return client.post(f"/permissions/tenants/{team_id}/users", json={"email": email})


def test_the_team_is_created_once_and_belongs_to_the_named_owner(client):
    team_id = client.portal.call(_team)
    assert client.portal.call(_team) == team_id

    owner = client.portal.call(get_user_by_email, OWNER)
    assert owner.tenant_id == team_id
    assert client.portal.call(_team_names, OWNER) == ["Example"]


def test_a_persons_team_list_says_who_owns_it(client):
    team_id = client.portal.call(_team)
    member = _address()
    client.portal.call(_first_login, member)

    for email, owns, access, members, waiting in (
        (OWNER, True, "admin", 2, 0),
        (member, False, "write", None, None),
    ):
        _act_as(client, email)
        assert client.get("/permissions/tenants/me").json() == [
            {
                "id": str(team_id),
                "name": "Example",
                "owner": OWNER,
                "is_owner": owns,
                "access": access,
                "member_count": members,
                "waiting_requests": waiting,
            }
        ]


def test_a_team_of_the_same_name_with_another_owner_is_not_the_login_team(client):
    team_id = client.portal.call(_team)
    other = client.portal.call(_first_login, _address())
    client.portal.call(create_tenant, "Example", other.id)

    assert client.portal.call(_team) == team_id


def test_a_first_login_joins_the_team_and_works_in_it(client):
    team_id = client.portal.call(_team)
    email = _address()

    user = client.portal.call(_first_login, email)

    assert user.tenant_id == team_id
    assert client.portal.call(_team_names, email) == ["Example"]


def test_a_removed_member_does_not_return_by_logging_in(client):
    team_id = client.portal.call(_team)
    owner = client.portal.call(get_user_by_email, OWNER)
    email = _address()
    member = client.portal.call(_first_login, email)
    client.portal.call(remove_user_from_tenant, member.id, team_id, owner.id)

    user = client.portal.call(_first_login, email)

    assert user.id == member.id and user.tenant_id is None
    assert client.portal.call(_team_names, email) == []


def test_without_the_settings_a_new_account_belongs_to_no_team(client, monkeypatch):
    monkeypatch.delenv("LOGIN_TEAM_NAME")
    monkeypatch.delenv("LOGIN_TEAM_OWNER")

    assert client.portal.call(_first_login, _address()).tenant_id is None


@pytest.mark.parametrize("name", ["LOGIN_TEAM_NAME", "LOGIN_TEAM_OWNER"])
def test_half_of_the_team_settings_is_refused(monkeypatch, name):
    monkeypatch.delenv(name)
    with pytest.raises(ValueError, match="set together"):
        asyncio.run(get_provider_login_config())


def test_an_owner_who_may_not_log_in_is_refused(monkeypatch):
    monkeypatch.setenv("LOGIN_TEAM_OWNER", "owner@example.org")
    with pytest.raises(ValueError, match="LOGIN_TEAM_OWNER"):
        asyncio.run(get_provider_login_config())


def test_an_owner_whose_account_has_a_password_stops_the_startup(client, monkeypatch):
    email = _address()
    client.portal.call(create_user, email, "a-long-password")
    monkeypatch.setenv("LOGIN_TEAM_OWNER", email)

    with pytest.raises(ValueError, match="account_exists"):
        client.portal.call(_team)


def test_a_person_is_added_before_their_first_login(client):
    team_id = client.portal.call(_team)
    _act_as(client, OWNER)
    email = _address()

    assert _add(client, team_id, email.upper()).status_code == 200

    assert client.portal.call(_first_login, email).tenant_id == team_id
    assert _add(client, team_id, email).status_code == 409


def test_an_invitation_to_another_team_does_not_replace_the_login_team(client):
    login_team_id = client.portal.call(_team)
    inviter = _address()
    other_team_id = client.portal.call(
        create_tenant, "Other", client.portal.call(_first_login, inviter).id
    )
    _act_as(client, inviter)
    email = _address()

    assert _add(client, other_team_id, email).status_code == 200

    assert client.portal.call(get_user_by_email, email).tenant_id == login_team_id
    assert sorted(client.portal.call(_team_names, email)) == ["Example", "Other"]


def test_an_existing_account_is_added_without_switching_its_team(client):
    login_team_id = client.portal.call(_team)
    inviter, email = _address(), _address()
    other_team_id = client.portal.call(
        create_tenant, "Other", client.portal.call(_first_login, inviter).id
    )
    client.portal.call(_first_login, email)
    _act_as(client, inviter)

    assert _add(client, other_team_id, email).status_code == 200
    assert client.portal.call(get_user_by_email, email).tenant_id == login_team_id


def test_an_address_that_may_not_log_in_is_refused(client):
    team_id = client.portal.call(_team)
    _act_as(client, OWNER)

    assert _add(client, team_id, "someone@example.org").status_code == 400
    assert client.portal.call(get_user_by_email, "someone@example.org") is None


def test_only_a_manager_adds_people_and_no_account_is_left_behind(client):
    team_id = client.portal.call(_team)
    member, email = _address(), _address()
    client.portal.call(_first_login, member)
    _act_as(client, member)

    assert _add(client, team_id, email).status_code == 403
    assert client.portal.call(get_user_by_email, email) is None


def test_the_member_list_names_the_owner_and_the_admins(client):
    team_id = client.portal.call(_team)
    _act_as(client, OWNER)
    admin, member = _address(), _address()
    admin_id = client.portal.call(_first_login, admin).id
    client.portal.call(_first_login, member)
    granted = client.post(
        f"/permissions/capabilities/{admin_id}",
        params={"capability": "manage_users", "tenant_id": str(team_id)},
    )
    assert granted.status_code == 200, granted.text

    members = {
        entry["email"]: entry
        for entry in client.get(f"/permissions/tenants/{team_id}/users").json()
    }

    assert [email for email, entry in members.items() if entry["is_owner"]] == [OWNER]
    assert members[admin]["capabilities"] == ["manage_users"]
    assert members[member]["capabilities"] == []


def test_with_an_organization_any_address_can_be_added_or_own_the_team(client, monkeypatch):
    monkeypatch.setenv("LOGIN_GITHUB_CLIENT_ID", "github-client")
    monkeypatch.setenv("LOGIN_GITHUB_CLIENT_SECRET", "github-secret")
    monkeypatch.setenv("LOGIN_GITHUB_ORGANIZATION", "example-org")
    owner = f"{uuid4()}@example.org"
    monkeypatch.setenv("LOGIN_TEAM_OWNER", owner)
    team_id = client.portal.call(_team)
    member = f"{uuid4()}@example.org"
    _act_as(client, owner)

    assert _add(client, team_id, member).status_code == 200
    assert client.portal.call(_team_names, member) == ["Example"]
