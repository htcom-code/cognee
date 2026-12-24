"""Browser login for the MCP server.

The contract: the configured MCP server, and nobody else, gets tokens of the user who is
logged in to the browser. A browser without a login passes through the login page and comes
back to the same request.
"""

import asyncio
import base64
import hashlib
import pathlib
from unittest.mock import patch
from urllib.parse import parse_qsl, urlparse
from uuid import uuid4

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

import cognee
from cognee.api.v1.users.routers.get_auth_router import get_auth_router
from cognee.modules.users.authentication import mcp_login, provider_login

CALLBACK = "https://api.example.test/mcp-server/auth/callback"
VERIFIER = "v" * 64
CHALLENGE = base64.urlsafe_b64encode(hashlib.sha256(VERIFIER.encode()).digest()).rstrip(b"=")
REQUEST = {
    "response_type": "code",
    "client_id": "cognee-mcp",
    "redirect_uri": CALLBACK,
    "state": "the state&more",
    "code_challenge": CHALLENGE.decode(),
    "code_challenge_method": "S256",
}
_SYSTEM_ROOT = str(pathlib.Path(__file__).resolve().parents[3] / ".cognee_system/test_mcp_login")


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    from cognee.infrastructure.databases.relational import get_relational_engine
    from cognee.infrastructure.databases.relational.create_relational_engine import (
        create_relational_engine,
    )

    cognee.config.system_root_directory(_SYSTEM_ROOT)
    create_relational_engine.cache_clear()
    asyncio.run(get_relational_engine().create_database())
    create_relational_engine.cache_clear()


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    for name, value in {
        "MCP_LOGIN_CLIENT_SECRET": "mcp-secret",
        "MCP_LOGIN_REDIRECT_URI": CALLBACK,
        "LOGIN_UI_URL": "https://ui.example.test/",
        "LOGIN_GOOGLE_CLIENT_ID": "google-client",
        "LOGIN_GOOGLE_CLIENT_SECRET": "google-secret",
        "LOGIN_REDIRECT_URI": "https://api.example.test/api/v1/auth/provider-callback",
        "LOGIN_ALLOWED_EMAILS": "@example.com",
    }.items():
        monkeypatch.setenv(name, value)


@pytest.fixture
def client():
    app = FastAPI()
    app.include_router(get_auth_router(), prefix="/api/v1/auth")
    with TestClient(
        app, base_url="https://api.example.test", follow_redirects=False
    ) as test_client:
        yield test_client


def _query(response) -> dict[str, str]:
    return dict(parse_qsl(urlparse(response.headers["location"]).query))


def _provider_login(client, email, mcp_login=None, **answer):
    """Log in with Google, which answers with ``email``."""

    async def google(_session, _method, url, **_kwargs):
        if url == provider_login.GOOGLE.token_url:
            return {"access_token": "provider-token"}
        return {"email": email, "email_verified": True}

    params = {"provider": "google"} | ({"mcp_login": mcp_login} if mcp_login else {})
    state = _query(client.get("/api/v1/auth/provider-login", params=params))["state"]
    with patch.object(provider_login, "_request_json", google):
        return client.get(
            "/api/v1/auth/provider-callback",
            params={"state": state, **(answer or {"code": "the-code"})},
        )


def _exchange(client, **values):
    return client.post(
        "/api/v1/auth/mcp-token",
        data={
            "grant_type": "authorization_code",
            "client_id": "cognee-mcp",
            "client_secret": "mcp-secret",
            "code_verifier": VERIFIER,
            **values,
        },
    )


@pytest.fixture
def code(client):
    """The code of a browser that is logged in."""
    _provider_login(client, f"{uuid4()}@example.com")
    return _query(client.get("/api/v1/auth/mcp-login", params=REQUEST))["code"]


def test_a_browser_without_a_login_passes_the_login_page_and_comes_back(client):
    email = f"{uuid4()}@example.com"

    to_login = client.get("/api/v1/auth/mcp-login", params=REQUEST)
    assert to_login.headers["location"].startswith("https://ui.example.test/local-login?")
    logged_in = _provider_login(client, email, _query(to_login)["mcp_login"])
    assert logged_in.status_code == 303
    # Relative, so that a proxy's path prefix stays.
    assert logged_in.headers["location"].startswith("mcp-login?")
    back = client.get(f"/api/v1/auth/{logged_in.headers['location']}")

    assert back.headers["location"].startswith(f"{CALLBACK}?")
    assert _query(back)["state"] == REQUEST["state"]
    client.cookies.clear()
    tokens = _exchange(client, code=_query(back)["code"]).json()
    bearer = {"Authorization": f"Bearer {tokens['access_token']}"}
    assert client.get("/api/v1/auth/me", headers=bearer).json() == {"email": email}


def test_a_refused_provider_login_can_be_tried_again(client):
    to_login = client.get("/api/v1/auth/mcp-login", params=REQUEST)
    query = _query(to_login)["mcp_login"]

    refused = _provider_login(client, "x@example.com", query, error="access_denied")

    assert _query(refused) == {"login_error": "provider_refused", "mcp_login": query}


def test_the_refresh_token_renews_the_login_until_it_is_ended(client, code):
    refresh_token = _exchange(client, code=code).json()["refresh_token"]

    renewed = _exchange(client, grant_type="refresh_token", refresh_token=refresh_token)
    assert renewed.status_code == 200
    assert renewed.json()["access_token"]
    assert renewed.json()["expires_in"] > 0

    unknown = _exchange(client, grant_type="refresh_token", refresh_token="unknown")
    assert (unknown.status_code, unknown.json()) == (400, {"error": "invalid_grant"})


def test_ending_the_browser_login_leaves_the_mcp_login(client, code):
    refresh_token = _exchange(client, code=code).json()["refresh_token"]
    client.post("/api/v1/auth/logout")
    assert (
        _exchange(client, grant_type="refresh_token", refresh_token=refresh_token).status_code
        == 200
    )


@pytest.mark.parametrize(
    "values, status, error",
    [
        ({"client_secret": "wrong"}, 401, "invalid_client"),
        ({"client_id": "another"}, 401, "invalid_client"),
        ({"code_verifier": "wrong"}, 400, "invalid_grant"),
        ({"code": "made-up"}, 400, "invalid_grant"),
        ({"grant_type": "password"}, 400, "unsupported_grant_type"),
    ],
)
def test_a_wrong_exchange_gets_no_token(client, code, values, status, error):
    response = _exchange(client, **{"code": code, **values})
    assert (response.status_code, response.json()) == (status, {"error": error})


def test_an_expired_code_gets_no_token(client, monkeypatch):
    monkeypatch.setattr(mcp_login, "_CODE_LIFETIME", -mcp_login._CODE_LIFETIME)
    _provider_login(client, f"{uuid4()}@example.com")
    code = _query(client.get("/api/v1/auth/mcp-login", params=REQUEST))["code"]
    assert _exchange(client, code=code).json() == {"error": "invalid_grant"}


def test_an_access_token_is_not_a_code(client, code):
    access_token = _exchange(client, code=code).json()["access_token"]
    assert _exchange(client, code=access_token).json() == {"error": "invalid_grant"}


@pytest.mark.parametrize(
    "change",
    [
        {"redirect_uri": "https://evil.example/callback"},
        {"client_id": "another"},
        {"code_challenge_method": "plain"},
    ],
)
def test_the_browser_is_sent_to_the_configured_mcp_server_only(client, code, change):
    response = client.get("/api/v1/auth/mcp-login", params=REQUEST | change)
    assert response.status_code in (400, 422)
    assert "location" not in response.headers


def test_it_is_off_unless_configured(client, monkeypatch):
    monkeypatch.delenv("MCP_LOGIN_CLIENT_SECRET")
    with pytest.raises(ValueError, match="MCP_LOGIN_CLIENT_SECRET"):
        mcp_login.get_mcp_login_config()
    monkeypatch.delenv("MCP_LOGIN_REDIRECT_URI")
    assert client.get("/api/v1/auth/mcp-login", params=REQUEST).status_code == 404
    assert _exchange(client, code="any").status_code == 404
