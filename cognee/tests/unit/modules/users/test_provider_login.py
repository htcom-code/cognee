"""Login with a Google or GitHub account.

The contract: an allowed address the provider verified, answered to the browser that
asked, gets the same session as a password login and always the same account. Anything else
ends on the login page without a session. The providers are replaced at the HTTP boundary;
the accounts are rows in a real database, because matching them is the point.
"""

import asyncio
import base64
import hashlib
import pathlib
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select

import cognee
from cognee.api.v1.users.routers.get_auth_router import get_auth_router
from cognee.modules.users.authentication import provider_login
from cognee.modules.users.authentication.provider_login import GITHUB, GOOGLE, ProviderLoginError
from cognee.modules.users.methods.create_user import NO_PASSWORD_SENTINEL
from cognee.modules.users.models import User

SETTINGS = {
    "LOGIN_GOOGLE_CLIENT_ID": "google-client",
    "LOGIN_GOOGLE_CLIENT_SECRET": "google-secret",
    "LOGIN_GITHUB_CLIENT_ID": "github-client",
    "LOGIN_GITHUB_CLIENT_SECRET": "github-secret",
    "LOGIN_REDIRECT_URI": "https://api.example.test/api/v1/auth/provider-callback",
    "LOGIN_UI_URL": "https://ui.example.test/",
    "LOGIN_ALLOWED_EMAILS": "@example.com, Guest@Example.org",
}
_SYSTEM_ROOT = str(
    pathlib.Path(__file__).resolve().parents[3] / ".cognee_system" / "test_provider_login"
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
        await get_relational_engine().create_database()

    asyncio.run(_create())
    create_relational_engine.cache_clear()


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    for name, value in SETTINGS.items():
        monkeypatch.setenv(name, value)


class Providers:
    """The providers' HTTP endpoints. A test changes what they answer."""

    def __init__(self):
        self.email = f"{uuid4()}@example.com"
        self.google = {"email": self.email, "email_verified": True}
        self.github = [{"email": self.email, "verified": True, "primary": True}]
        self.membership = {"state": "active"}
        self.tokens = {"access_token": "provider-token"}
        self.token_requests = []

    async def request(self, _session, _method, url, **kwargs):
        if url in (GOOGLE.token_url, GITHUB.token_url):
            self.token_requests.append((url, kwargs["data"]))
            return self.tokens
        assert kwargs["headers"] == {"Authorization": "Bearer provider-token"}
        if url == "https://api.github.com/user/memberships/orgs/example-org":
            if self.membership is None:
                raise ProviderLoginError(kwargs["not_found"])
            return self.membership
        return {GOOGLE.emails_url: self.google, GITHUB.emails_url: self.github}[url]


@pytest.fixture
def providers():
    providers = Providers()
    with patch.object(provider_login, "_request_json", providers.request):
        yield providers


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(get_auth_router(), prefix="/api/v1/auth")
    with TestClient(
        app, base_url="https://api.example.test", follow_redirects=False
    ) as test_client:
        yield test_client


def _start(client, provider="google") -> dict[str, str]:
    response = client.get("/api/v1/auth/provider-login", params={"provider": provider})
    assert response.status_code == 303, response.text
    query = parse_qs(urlparse(response.headers["location"]).query)
    return {name: values[0] for name, values in query.items()}


def _finish(client, **params):
    return client.get("/api/v1/auth/provider-callback", params=params)


def _login(client, provider="google"):
    return _finish(client, code="the-code", state=_start(client, provider)["state"])


def _assert_logged_in(client, response, email):
    assert response.status_code == 303
    assert response.headers["location"] == "https://ui.example.test/"
    assert client.get("/api/v1/auth/me").json() == {"email": email}


def _assert_refused(client, response, code):
    assert response.status_code == 303
    assert response.headers["location"] == f"https://ui.example.test/local-login?login_error={code}"
    assert "auth_token" not in client.cookies
    assert "auth_token_refresh" not in client.cookies


async def _find_users(email) -> list[User]:
    from cognee.infrastructure.databases.relational import get_relational_engine

    async with get_relational_engine().get_async_session() as session:
        return list((await session.scalars(select(User).where(User.email == email))).unique())


async def _add_user(**values) -> None:
    from cognee.infrastructure.databases.relational import get_relational_engine

    async with get_relational_engine().get_async_session() as session:
        session.add(User(**{"id": uuid4(), "hashed_password": NO_PASSWORD_SENTINEL, **values}))
        await session.commit()


@pytest.mark.parametrize("provider", ["google", "github"])
def test_login_creates_the_account_and_a_renewable_session(client, providers, provider):
    response = _login(client, provider)

    _assert_logged_in(client, response, providers.email)
    # The refresh cookie has to reach POST /refresh, so its path is the shared one.
    refresh_cookie = next(
        cookie
        for cookie in response.headers.get_list("set-cookie")
        if cookie.startswith("auth_token_refresh=")
    )
    assert "Path=/api/v1/auth;" in refresh_cookie
    assert client.post("/api/v1/auth/refresh").status_code == 200

    (user,) = client.portal.call(_find_users, providers.email)
    assert user.hashed_password == NO_PASSWORD_SENTINEL
    assert user.is_verified and not user.is_superuser


def test_both_providers_lead_to_the_same_account(client, providers):
    _login(client, "google")
    # Addresses are compared without regard to case.
    providers.github[0]["email"] = providers.email.upper()

    _assert_logged_in(client, _login(client, "github"), providers.email)
    assert len(client.portal.call(_find_users, providers.email)) == 1


@pytest.mark.parametrize("provider", [GOOGLE, GITHUB])
def test_the_code_is_exchanged_with_the_secret_and_verifier_of_this_login(
    client, providers, provider
):
    query = _start(client, provider.key)
    _finish(client, code="the-code", state=query["state"])

    ((url, data),) = providers.token_requests
    assert url == provider.token_url
    assert data["code"] == "the-code"
    assert data["client_id"] == query["client_id"] == f"{provider.key}-client"
    assert data["client_secret"] == f"{provider.key}-secret"
    assert data["redirect_uri"] == query["redirect_uri"] == SETTINGS["LOGIN_REDIRECT_URI"]
    challenge = hashlib.sha256(data["code_verifier"].encode()).digest()
    assert query["code_challenge"] == base64.urlsafe_b64encode(challenge).decode().rstrip("=")


def test_a_listed_address_outside_the_domains_may_log_in(client, providers):
    providers.google["email"] = "guest@example.org"

    _assert_logged_in(client, _login(client), "guest@example.org")


@pytest.mark.parametrize(
    "email",
    [
        "other@example.org",
        "someone@sub.example.com",
        "someone@notexample.com",
        "example.com@evil.test",
    ],
)
def test_an_address_not_on_the_list_is_refused(client, providers, email):
    providers.google["email"] = email

    _assert_refused(client, _login(client), "email_not_allowed")
    assert client.portal.call(_find_users, email) == []


@pytest.mark.parametrize("verified", [False, None, "false"])
def test_an_address_google_has_not_verified_is_refused(client, providers, verified):
    providers.google["email_verified"] = verified

    _assert_refused(client, _login(client), "email_not_verified")


def test_only_verified_github_addresses_count(client, providers):
    providers.github = [
        {"email": "victim@example.com", "verified": False, "primary": False},
        {"email": "me@evil.test", "verified": True, "primary": True},
    ]

    _assert_refused(client, _login(client, "github"), "email_not_allowed")


def test_an_allowed_github_address_need_not_be_the_primary_one(client, providers):
    providers.github.insert(0, {"email": "me@home.test", "verified": True, "primary": True})
    providers.github[1]["primary"] = False

    _assert_logged_in(client, _login(client, "github"), providers.email)


def test_the_primary_github_address_is_used_first(client, providers):
    providers.github.insert(
        0, {"email": f"{uuid4()}@example.com", "verified": True, "primary": False}
    )

    _assert_logged_in(client, _login(client, "github"), providers.email)


@pytest.mark.parametrize(
    "values", [{"hashed_password": "a-password-hash"}, {"parent_user_id": uuid4()}]
)
def test_an_account_not_made_by_this_login_is_not_taken_over(client, providers, values):
    client.portal.call(lambda: _add_user(email=providers.email, **values))

    _assert_refused(client, _login(client), "account_exists")


def test_an_inactive_account_is_refused(client, providers):
    client.portal.call(lambda: _add_user(email=providers.email, is_active=False))

    _assert_refused(client, _login(client), "account_inactive")


def test_a_code_the_provider_does_not_accept_is_refused(client, providers):
    providers.tokens = {"error": "bad_verification_code"}

    _assert_refused(client, _login(client, "github"), "provider_error")


def test_an_answer_to_another_browser_is_refused(client, providers):
    query = _start(client)
    client.cookies.clear()

    _assert_refused(client, _finish(client, code="the-code", state=query["state"]), "login_expired")
    assert providers.token_requests == []


def test_an_answer_with_another_state_is_refused(client, providers):
    _start(client)

    _assert_refused(client, _finish(client, code="the-code", state="forged"), "login_expired")
    assert providers.token_requests == []


def test_a_login_the_provider_refused_returns_to_the_login_page(client, providers):
    query = _start(client)

    response = _finish(client, error="access_denied", state=query["state"])

    _assert_refused(client, response, "provider_refused")


def test_only_configured_providers_are_offered(client, monkeypatch):
    google, github = {"key": "google", "name": "Google"}, {"key": "github", "name": "GitHub"}
    assert client.get("/api/v1/auth/providers").json() == [google, github]

    monkeypatch.delenv("LOGIN_GITHUB_CLIENT_ID")
    monkeypatch.delenv("LOGIN_GITHUB_CLIENT_SECRET")
    assert client.get("/api/v1/auth/providers").json() == [google]
    assert client.get("/api/v1/auth/provider-login?provider=github").status_code == 404

    for name in SETTINGS:
        monkeypatch.delenv(name, raising=False)
    assert client.get("/api/v1/auth/providers").json() == []
    assert client.get("/api/v1/auth/provider-login?provider=google").status_code == 404
    assert client.get("/api/v1/auth/provider-callback").status_code == 404


@pytest.mark.parametrize(
    "name", ["LOGIN_GOOGLE_CLIENT_ID", "LOGIN_GITHUB_CLIENT_SECRET", "LOGIN_ALLOWED_EMAILS"]
)
def test_a_partial_configuration_names_what_is_missing(monkeypatch, name):
    monkeypatch.delenv(name)

    with pytest.raises(ValueError, match=name):
        provider_login.get_provider_login_config()


@pytest.mark.parametrize("entry", ["example.com", "someone@", "a@b@example.com"])
def test_an_ambiguous_list_entry_is_refused(monkeypatch, entry):
    monkeypatch.setenv("LOGIN_ALLOWED_EMAILS", f"@example.com,{entry}")

    with pytest.raises(ValueError, match="LOGIN_ALLOWED_EMAILS"):
        provider_login.get_provider_login_config()


def test_the_client_secrets_are_not_in_the_configuration_repr():
    assert "-secret" not in repr(provider_login.get_provider_login_config())


@pytest.fixture
def organization(monkeypatch):
    monkeypatch.setenv("LOGIN_GITHUB_ORGANIZATION", "example-org")


def _github_addresses(*emails):
    return [
        {"email": email, "verified": True, "primary": index == 0}
        for index, email in enumerate(emails)
    ]


def test_a_member_logs_in_with_an_address_not_on_the_list(client, providers, organization):
    email = f"{uuid4()}@home.test"
    providers.github = _github_addresses(email, "other@home.test")

    _assert_logged_in(client, _login(client, "github"), email)


def test_a_members_listed_address_is_the_account(client, providers, organization):
    providers.github = _github_addresses("me@home.test", providers.email)

    _assert_logged_in(client, _login(client, "github"), providers.email)


@pytest.mark.parametrize("membership", [None, {"state": "pending"}])
def test_only_active_members_log_in_with_github(client, providers, organization, membership):
    # Also with an address on the list.
    providers.membership = membership

    _assert_refused(client, _login(client, "github"), "not_a_member")
    assert client.portal.call(_find_users, providers.email) == []


def test_a_member_needs_a_verified_address(client, providers, organization):
    providers.github[0]["verified"] = False

    _assert_refused(client, _login(client, "github"), "email_not_verified")


def test_the_list_still_decides_about_google(client, providers, organization):
    providers.google["email"] = "someone@home.test"

    _assert_refused(client, _login(client), "email_not_allowed")


def test_membership_is_asked_for_only_with_an_organization(client, providers, monkeypatch):
    assert _start(client, "github")["scope"] == "user:email"
    monkeypatch.setenv("LOGIN_GITHUB_ORGANIZATION", "example-org")
    assert _start(client, "github")["scope"] == "user:email read:org"
    assert _start(client, "google")["scope"] == "openid email"


def test_the_list_may_be_left_out_only_without_google(monkeypatch, organization):
    monkeypatch.delenv("LOGIN_ALLOWED_EMAILS")
    with pytest.raises(ValueError, match="LOGIN_ALLOWED_EMAILS"):
        provider_login.get_provider_login_config()

    monkeypatch.delenv("LOGIN_GOOGLE_CLIENT_ID")
    monkeypatch.delenv("LOGIN_GOOGLE_CLIENT_SECRET")
    assert provider_login.get_provider_login_config().github_organization == "example-org"


def test_an_organization_does_not_open_a_server_without_github(monkeypatch, organization):
    monkeypatch.delenv("LOGIN_GITHUB_CLIENT_ID")
    monkeypatch.delenv("LOGIN_GITHUB_CLIENT_SECRET")

    config = provider_login.get_provider_login_config()
    assert config.github_organization is None
    assert not config.may_allow("someone@home.test")


@pytest.mark.parametrize("name", ["github.com/example", "example/../x", "two words"])
def test_an_organization_that_is_not_a_name_is_refused(monkeypatch, name):
    monkeypatch.setenv("LOGIN_GITHUB_ORGANIZATION", name)
    with pytest.raises(ValueError, match="LOGIN_GITHUB_ORGANIZATION"):
        provider_login.get_provider_login_config()


@pytest.mark.parametrize(
    "status, code", [(404, "not_a_member"), (403, "provider_error"), (302, "provider_error")]
)
def test_a_membership_answer_other_than_ok_ends_the_login(status, code):
    class Session:
        @asynccontextmanager
        async def request(self, *_args, **_kwargs):
            yield SimpleNamespace(status=status)

    with pytest.raises(ProviderLoginError) as error:
        asyncio.run(
            provider_login._request_json(Session(), "GET", "https://x", not_found="not_a_member")
        )
    assert error.value.code == code
