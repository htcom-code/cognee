"""Login through an OpenID Connect provider.

The contract: an identity the provider signed for this server, answered to the browser
that asked, gets the same session as a password login and always the same account. Anything
else ends on the login page without a session. The provider is replaced at the HTTP
boundary; its tokens are signed with a real key and the accounts are rows in a real
database, because verification and account matching are the point.
"""

import asyncio
import os
import pathlib
import time
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse
from uuid import uuid4

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI
from fastapi.testclient import TestClient

import cognee
from cognee.api.v1.users.routers.get_auth_router import get_auth_router
from cognee.modules.users.authentication import oidc
from cognee.modules.users.methods.create_user import NO_PASSWORD_SENTINEL
from cognee.modules.users.methods.get_or_create_oidc_user import oidc_user_id
from cognee.modules.users.models import User

ISSUER = "https://sso.example.test/op"
CLIENT_ID = "cognee-client"
SETTINGS = {
    "OIDC_ISSUER": ISSUER,
    "OIDC_CLIENT_ID": CLIENT_ID,
    "OIDC_CLIENT_SECRET": "client-secret",
    "OIDC_REDIRECT_URI": "https://api.example.test/api/v1/auth/oidc-callback",
    "OIDC_UI_URL": "https://ui.example.test/",
    "OIDC_PROVIDER_NAME": "Example SSO",
}
KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
OTHER_KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_SYSTEM_ROOT = str(
    pathlib.Path(__file__).resolve().parents[3] / ".cognee_system" / "test_oidc_login"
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


class Provider:
    """The provider's HTTP endpoints. A test changes what it answers."""

    def __init__(self):
        self.metadata = {
            "issuer": ISSUER,
            "authorization_endpoint": f"{ISSUER}/authorize",
            "token_endpoint": f"{ISSUER}/token",
            "jwks_uri": f"{ISSUER}/jwks",
            "userinfo_endpoint": f"{ISSUER}/userinfo",
        }
        self.subject = f"user-{uuid4()}"
        self.claims = {"email": f"{uuid4()}@example.com"}
        self.userinfo = {}
        self.signing_key = KEY
        self.algorithm = "RS256"
        self.nonce = None
        self.token_requests = []

    async def request(self, _session, _method, url, **kwargs):
        path = url.removeprefix(ISSUER)
        if path == "/.well-known/openid-configuration":
            return self.metadata
        if path == "/jwks":
            public = jwt.algorithms.RSAAlgorithm.to_jwk(KEY.public_key(), as_dict=True)
            return {"keys": [{**public, "kid": "key-1", "use": "sig", "alg": "RS256"}]}
        if path == "/userinfo":
            return self.userinfo
        assert path == "/token"
        self.token_requests.append(kwargs)
        now = int(time.time())
        claims = {
            "iss": ISSUER,
            "aud": CLIENT_ID,
            "sub": self.subject,
            "iat": now,
            "exp": now + 60,
            "nonce": self.nonce,
            **self.claims,
        }
        token = jwt.encode(
            claims, self.signing_key, algorithm=self.algorithm, headers={"kid": "key-1"}
        )
        return {"access_token": "provider-token", "id_token": token}


@pytest.fixture
def provider():
    provider = Provider()
    with patch.object(oidc, "_request_json", provider.request):
        yield provider


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(get_auth_router(), prefix="/api/v1/auth")
    with TestClient(
        app, base_url="https://api.example.test", follow_redirects=False
    ) as test_client:
        yield test_client


def _start(client, provider) -> dict[str, str]:
    response = client.get("/api/v1/auth/oidc-login")
    assert response.status_code == 303, response.text
    query = {
        name: values[0]
        for name, values in parse_qs(urlparse(response.headers["location"]).query).items()
    }
    provider.nonce = query["nonce"]
    return query


def _login(client, provider):
    query = _start(client, provider)
    return client.get(
        "/api/v1/auth/oidc-callback", params={"code": "the-code", "state": query["state"]}
    )


def _assert_refused(client, response, code):
    assert response.status_code == 303
    assert response.headers["location"] == f"https://ui.example.test/local-login?oidc_error={code}"
    assert "auth_token" not in client.cookies
    assert "auth_token_refresh" not in client.cookies


async def _find_user(user_id) -> User | None:
    from cognee.infrastructure.databases.relational import get_relational_engine

    async with get_relational_engine().get_async_session() as session:
        return await session.get(User, user_id)


async def _add_user(**values) -> None:
    from cognee.infrastructure.databases.relational import get_relational_engine

    async with get_relational_engine().get_async_session() as session:
        session.add(User(hashed_password=NO_PASSWORD_SENTINEL, **values))
        await session.commit()


def test_login_creates_the_account_and_a_renewable_session(client, provider):
    response = _login(client, provider)

    assert response.headers["location"] == "https://ui.example.test/"
    # The refresh cookie has to reach POST /refresh, so its path is the shared one.
    refresh_cookie = next(
        cookie
        for cookie in response.headers.get_list("set-cookie")
        if cookie.startswith("auth_token_refresh=")
    )
    assert "Path=/api/v1/auth;" in refresh_cookie
    assert client.post("/api/v1/auth/refresh").status_code == 200
    assert client.get("/api/v1/auth/me").json() == {"email": provider.claims["email"]}

    user = client.portal.call(_find_user, oidc_user_id(ISSUER, provider.subject))
    assert user.hashed_password == NO_PASSWORD_SENTINEL
    assert user.is_verified and not user.is_superuser


def test_the_code_is_exchanged_with_the_secret_and_the_verifier_of_this_login(client, provider):
    query = _start(client, provider)
    client.get("/api/v1/auth/oidc-callback", params={"code": "the-code", "state": query["state"]})

    (request,) = provider.token_requests
    assert request["auth"].password == "client-secret"
    assert request["data"]["code"] == "the-code"
    assert request["data"]["redirect_uri"] == SETTINGS["OIDC_REDIRECT_URI"]
    challenge = oidc.hashlib.sha256(request["data"]["code_verifier"].encode()).digest()
    assert query["code_challenge"] == oidc.base64.urlsafe_b64encode(challenge).decode().rstrip("=")


def test_a_provider_without_basic_authentication_gets_the_secret_in_the_form(client, provider):
    provider.metadata["token_endpoint_auth_methods_supported"] = ["client_secret_post"]

    assert _login(client, provider).headers["location"] == "https://ui.example.test/"

    (request,) = provider.token_requests
    assert "auth" not in request
    assert request["data"]["client_secret"] == "client-secret"


def test_the_account_survives_a_changed_email(client, provider):
    first_email = provider.claims["email"]
    _login(client, provider)
    provider.claims["email"] = f"{uuid4()}@example.com"

    assert _login(client, provider).headers["location"] == "https://ui.example.test/"
    assert client.get("/api/v1/auth/me").json() == {"email": first_email}


def test_the_email_is_read_from_userinfo_when_the_token_has_none(client, provider):
    provider.claims = {}
    provider.userinfo = {"sub": provider.subject, "email": f"{uuid4()}@example.com"}

    assert _login(client, provider).headers["location"] == "https://ui.example.test/"
    assert client.get("/api/v1/auth/me").json() == {"email": provider.userinfo["email"]}


def test_userinfo_about_someone_else_is_refused(client, provider):
    provider.claims = {}
    provider.userinfo = {"sub": "someone-else", "email": "someone@example.com"}

    _assert_refused(client, _login(client, provider), "provider_error")


def test_an_account_with_the_same_email_is_not_taken_over(client, provider):
    client.portal.call(lambda: _add_user(id=uuid4(), email=provider.claims["email"]))

    _assert_refused(client, _login(client, provider), "account_exists")


def test_an_inactive_account_is_refused(client, provider):
    client.portal.call(
        lambda: _add_user(
            id=oidc_user_id(ISSUER, provider.subject),
            email=provider.claims["email"],
            is_active=False,
        )
    )

    _assert_refused(client, _login(client, provider), "account_inactive")


@pytest.mark.parametrize(
    "claims",
    [
        {"iss": "https://other.example.test"},
        {"aud": "another-client"},
        {"azp": "another-client"},
        {"exp": 1},
        {"nonce": "from-another-login"},
        {"nonce": None},
    ],
)
def test_a_token_not_made_for_this_login_is_refused(client, provider, claims):
    provider.claims.update(claims)

    _assert_refused(client, _login(client, provider), "invalid_id_token")


def test_a_token_signed_with_another_key_is_refused(client, provider):
    provider.signing_key = OTHER_KEY

    _assert_refused(client, _login(client, provider), "invalid_id_token")


@pytest.mark.parametrize("algorithm, key", [("none", None), ("HS256", "client-secret" * 4)])
def test_a_token_without_an_asymmetric_signature_is_refused(client, provider, algorithm, key):
    provider.algorithm, provider.signing_key = algorithm, key

    _assert_refused(client, _login(client, provider), "invalid_id_token")


@pytest.mark.parametrize(
    "claims, code",
    [
        ({"email": None}, "email_missing"),
        ({"email_verified": False}, "email_not_verified"),
    ],
)
def test_an_unusable_email_is_refused(client, provider, claims, code):
    provider.claims.update(claims)
    provider.userinfo = {"sub": provider.subject}

    _assert_refused(client, _login(client, provider), code)


def test_an_answer_to_another_browser_is_refused(client, provider):
    query = _start(client, provider)
    client.cookies.clear()

    response = client.get(
        "/api/v1/auth/oidc-callback", params={"code": "the-code", "state": query["state"]}
    )

    _assert_refused(client, response, "login_expired")
    assert provider.token_requests == []


def test_an_answer_with_another_state_is_refused(client, provider):
    _start(client, provider)

    response = client.get(
        "/api/v1/auth/oidc-callback", params={"code": "the-code", "state": "forged"}
    )

    _assert_refused(client, response, "login_expired")
    assert provider.token_requests == []


def test_a_login_the_provider_refused_returns_to_the_login_page(client, provider):
    query = _start(client, provider)

    response = client.get(
        "/api/v1/auth/oidc-callback", params={"error": "access_denied", "state": query["state"]}
    )

    _assert_refused(client, response, "provider_refused")


def test_metadata_of_another_issuer_is_refused(client, provider):
    provider.metadata["issuer"] = "https://other.example.test"

    _assert_refused(client, client.get("/api/v1/auth/oidc-login"), "issuer_mismatch")


def test_the_login_page_learns_only_whether_and_what_to_show(client, monkeypatch):
    assert client.get("/api/v1/auth/oidc-config").json() == {
        "enabled": True,
        "provider_name": "Example SSO",
    }

    for name in SETTINGS:
        monkeypatch.delenv(name)
    assert client.get("/api/v1/auth/oidc-config").json() == {
        "enabled": False,
        "provider_name": None,
    }
    assert client.get("/api/v1/auth/oidc-login").status_code == 404
    assert client.get("/api/v1/auth/oidc-callback").status_code == 404


def test_a_partial_configuration_names_what_is_missing(monkeypatch):
    monkeypatch.delenv("OIDC_CLIENT_SECRET")

    with pytest.raises(ValueError, match="OIDC_CLIENT_SECRET"):
        oidc.get_oidc_config()


def test_the_client_secret_is_not_in_the_configuration_repr():
    assert "client-secret" not in repr(oidc.get_oidc_config())
