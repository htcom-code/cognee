"""The sign-in at an MCP server in the browser, against a small service in this file."""

import json
from urllib.parse import parse_qs, parse_qsl, urlencode, urlsplit

import pytest
import pytest_asyncio

from cognee.modules.integrations.mcp.errors import McpSourceError, SignInEndedError
from cognee.modules.integrations.models import McpLogin

httpx2 = pytest.importorskip("httpx2")
pytest.importorskip("mcp.client.oauth", reason="mcp needs Python 3.11")

from cognee.modules.integrations.mcp import login  # noqa: E402

ADDRESS = "https://wiki.example/mcp"
ISSUER = "https://wiki.example"


class Service:
    def __init__(self):
        self.registers = True
        self.refresh = {}
        self.count = 0
        self.revoked = []

    def _tokens(self):
        self.count += 1
        self.refresh = {f"r{self.count}"}
        return {
            "access_token": f"a{self.count}",
            "refresh_token": f"r{self.count}",
            "token_type": "Bearer",
            "expires_in": 3600,
        }

    def answer(self, request):
        path = request.url.path
        if path == "/mcp":
            where = f'resource_metadata="{ISSUER}/.well-known/oauth-protected-resource/mcp"'
            return httpx2.Response(401, headers={"WWW-Authenticate": f"Bearer {where}"})
        if path.startswith("/.well-known/oauth-protected-resource"):
            return httpx2.Response(
                200, json={"resource": ADDRESS, "authorization_servers": [ISSUER]}
            )
        if path.startswith("/.well-known/"):
            found = {
                "issuer": ISSUER,
                "authorization_endpoint": f"{ISSUER}/authorize",
                "token_endpoint": f"{ISSUER}/token",
                "revocation_endpoint": f"{ISSUER}/revoke",
                "response_types_supported": ["code"],
                "code_challenge_methods_supported": ["S256"],
            }
            if self.registers:
                found["registration_endpoint"] = f"{ISSUER}/register"
            return httpx2.Response(200, json=found)
        if path == "/register":
            asked = json.loads(request.content)
            return httpx2.Response(201, json={**asked, "client_id": "cognee-1"})
        form = dict(parse_qsl(request.content.decode()))
        if path == "/revoke":
            self.revoked.append(form["token"])
            return httpx2.Response(200)
        if form["grant_type"] == "refresh_token" and form["refresh_token"] not in self.refresh:
            return httpx2.Response(400, json={"error": "invalid_grant"})
        return httpx2.Response(200, json=self._tokens())


@pytest.fixture
def service(monkeypatch):
    service = Service()

    def client(auth=None):
        return httpx2.AsyncClient(transport=httpx2.MockTransport(service.answer), auth=auth)

    monkeypatch.setattr(login, "public_client", client)
    monkeypatch.setenv("LOGIN_UI_URL", "https://cognee.example")
    monkeypatch.setenv("LOGIN_REDIRECT_URI", "https://cognee.example/api/v1/auth/provider-callback")
    return service


@pytest_asyncio.fixture
async def logins(database, monkeypatch):
    async with database.engine.begin() as connection:
        await connection.run_sync(McpLogin.__table__.create)
    monkeypatch.setattr(login, "get_relational_engine", lambda: database)
    return database


async def _leave(one, session="tab"):
    """Go to the service. Returns the path and the state it comes back with."""
    page = parse_qs(urlsplit(await login.start_login(one, session, {"for": "check"})).query)
    back = urlsplit(page["redirect_uri"][0])
    assert back.path.startswith(f"{login.CALLBACK_PATH}/")
    return back.path, page["state"][0]


async def _sign_in(one):
    path, state = await _leave(one)
    query = urlencode({"code": "c", "state": state, "iss": ISSUER})
    return await login.finish_login(path, query, one.user, "tab")


@pytest.mark.asyncio
async def test_a_sign_in_gives_tokens_that_are_renewed(service, logins):
    one = login.Login.new(ADDRESS, "person")
    finished, data, repeated = await _sign_in(one)
    assert (finished, data, repeated) == (one, {"for": "check"}, False)
    assert await login.get_token(finished) == "a1"
    assert await login.get_token(finished, rejected="a1") == "a2"
    async with logins.get_async_session() as session:
        from sqlalchemy import select

        kept = [str(row.locked) for row in await session.scalars(select(McpLogin))]
    assert kept
    assert not any("a2" in row and "access_token" in row for row in kept)

    await login.end_login(finished)
    assert service.revoked
    with pytest.raises(SignInEndedError):
        await login.get_token(finished)


@pytest.mark.asyncio
async def test_a_sign_in_the_service_ended_is_over(service, logins):
    one, _, _ = await _sign_in(login.Login.new(ADDRESS, "person"))
    service.refresh = set()
    with pytest.raises(SignInEndedError):
        await login.get_token(one, rejected="a1")


@pytest.mark.asyncio
async def test_trying_another_account_leaves_the_one_in_use(service, logins):
    first, _, _ = await _sign_in(login.Login.new(ADDRESS, "person"))
    second, _, _ = await _sign_in(login.Login.new(ADDRESS, "person"))
    await login.end_login(second)
    assert await login.get_token(first) == "a1"


@pytest.mark.asyncio
@pytest.mark.parametrize("user, session", [("somebody", "tab"), ("person", "other")])
async def test_only_who_left_can_come_back(service, logins, user, session):
    path, state = await _leave(login.Login.new(ADDRESS, "person"))
    query = urlencode({"code": "c", "state": state, "iss": ISSUER})
    with pytest.raises(login.LoginRefusedError) as refused:
        await login.finish_login(path, query, user, session)
    assert not refused.value.by_person
    assert service.count == 0


@pytest.mark.asyncio
async def test_a_person_can_say_no(service, logins):
    path, state = await _leave(login.Login.new(ADDRESS, "person"))
    query = urlencode({"error": "access_denied", "state": state, "iss": ISSUER})
    with pytest.raises(login.LoginRefusedError) as refused:
        await login.finish_login(path, query, "person", "tab")
    assert refused.value.by_person
    assert refused.value.data["for"] == "check"


@pytest.mark.asyncio
async def test_a_service_that_registers_nobody_refuses(service, logins):
    service.registers = False
    with pytest.raises(McpSourceError) as refused:
        await login.start_login(login.Login.new(ADDRESS, "person"), "tab", {})
    assert refused.value.error_code == "refused"
