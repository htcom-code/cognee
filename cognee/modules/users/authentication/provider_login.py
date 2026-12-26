"""Browser login with a Google or GitHub account.

The server is a confidential client using the OAuth authorization code flow with PKCE.
The routes are in ``cognee/api/v1/users/routers/get_auth_router.py``; this module holds
the settings and everything said to the providers.

Both providers have accounts for anyone, so signing in there proves an email address and
not that its owner belongs here. ``LOGIN_ALLOWED_EMAILS`` decides that, or for GitHub
membership of ``LOGIN_GITHUB_ORGANIZATION``, and the environment has to name one of them.

What a server administrator saved in the web UI (``login_settings.py``) wins over the
environment, value by value. Only there the list can be left empty on purpose, which lets in
everybody with a verified address.
"""

import asyncio
import base64
import hashlib
import hmac
import os
import re
import secrets
from collections.abc import Iterable
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlencode

import aiohttp
import jwt

from cognee.modules.users.server_settings import read_server_setting

from .get_auth_secret import get_auth_secret

TIMEOUT = aiohttp.ClientTimeout(total=30)
_TRANSACTION_AUDIENCE = "cognee:provider-login"


class ProviderLoginError(Exception):
    """A login that cannot be completed. ``code`` is safe to log and to show."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(f"Provider login failed: {code}")


@dataclass(frozen=True)
class LoginProvider:
    key: str
    name: str
    authorization_url: str
    token_url: str
    emails_url: str
    scope: str


GOOGLE = LoginProvider(
    key="google",
    name="Google",
    authorization_url="https://accounts.google.com/o/oauth2/v2/auth",
    token_url="https://oauth2.googleapis.com/token",
    emails_url="https://openidconnect.googleapis.com/v1/userinfo",
    scope="openid email",
)
GITHUB = LoginProvider(
    key="github",
    name="GitHub",
    authorization_url="https://github.com/login/oauth/authorize",
    token_url="https://github.com/login/oauth/access_token",
    emails_url="https://api.github.com/user/emails",
    scope="user:email",
)
PROVIDERS = (GOOGLE, GITHUB)
# Where the web UI keeps what administrators set. See login_settings.py.
LOGIN_SETTING = "login"
_GITHUB_MEMBERSHIP_URL = "https://api.github.com/user/memberships/orgs/{}"


@dataclass(frozen=True)
class LoginClient:
    """This server as registered at one provider."""

    provider: LoginProvider
    client_id: str
    # As in the environment, or encrypted as an administrator saved it.
    secret: str | dict[str, Any] = field(repr=False)

    @property
    def client_secret(self) -> str:
        """Decrypted when a login needs it: a lost key must not close the login page as well."""
        from cognee.modules.notifications.secret_box import unlock

        return self.secret if isinstance(self.secret, str) else unlock(self.secret) or ""


@dataclass(frozen=True)
class ProviderLoginConfig:
    clients: dict[str, LoginClient]
    redirect_uri: str
    ui_url: str
    # Lowercase addresses, and domains with their leading "@". Empty lets in every address.
    allowed_emails: frozenset[str]
    # The team every account made by this login joins, and who owns it. Both or neither.
    team_name: str | None = None
    team_owner: str | None = None
    # When set, its members may log in with GitHub, whatever their address.
    github_organization: str | None = None

    def allows(self, email: str) -> bool:
        return is_allowed(email, self.allowed_emails)

    def may_allow(self, email: str) -> bool:
        """Whether some login could admit this address.

        An organization's member may have any address, and only their own login tells it.
        """
        return self.github_organization is not None or self.allows(email)


@dataclass(frozen=True)
class LoginTransaction:
    """What ties the provider's answer to the browser that started the login."""

    provider: str
    state: str
    code_verifier: str
    # The query of the MCP login (mcp_login.py) this login is a step of.
    mcp_login: str | None = None


def read_variable(name: str) -> str:
    return os.getenv(name, "").strip()


def is_allowed(email: str, allowed: frozenset[str]) -> bool:
    address = email.lower()
    return not allowed or address in allowed or f"@{address.rpartition('@')[2]}" in allowed


def parse_allowed_emails(entries: Iterable[str]) -> frozenset[str]:
    entries = frozenset(entry.strip().lower() for entry in entries if entry.strip())
    for entry in entries:
        # "example.com" could be meant as a domain, but so could a mistyped address.
        if entry.count("@") != 1 or entry.endswith("@"):
            raise ValueError(
                "LOGIN_ALLOWED_EMAILS takes addresses (name@example.com) and domains "
                f"(@example.com), got {entry!r}"
            )
    return entries


def is_organization_name(value: str) -> bool:
    return re.fullmatch(r"[A-Za-z0-9-]+", value) is not None


async def get_provider_login_config() -> ProviderLoginConfig | None:
    """The settings, or None when no provider is on. A partial configuration raises."""
    stored, _ = await read_server_setting(LOGIN_SETTING)
    return build_provider_login_config(stored)


def build_provider_login_config(stored: dict[str, Any]) -> ProviderLoginConfig | None:
    """The settings with what is ``stored`` before the environment."""
    clients = {}
    missing = []
    for provider in PROVIDERS:
        saved = stored.get(provider.key, {})
        if saved.get("on") is False:
            continue
        prefix = f"LOGIN_{provider.key.upper()}_CLIENT"
        client_id = saved.get("client_id") or read_variable(f"{prefix}_ID")
        secret = saved.get("secret") or read_variable(f"{prefix}_SECRET")
        if client_id and secret:
            clients[provider.key] = LoginClient(provider, client_id, secret)
        elif client_id or secret:
            missing.append(f"{prefix}_SECRET" if client_id else f"{prefix}_ID")

    if not clients and not missing:
        return None

    organization = ""
    if GITHUB.key in clients:
        saved_organization = stored.get(GITHUB.key, {}).get("organization")
        organization = (
            read_variable("LOGIN_GITHUB_ORGANIZATION")
            if saved_organization is None
            else saved_organization
        )
    if organization and not is_organization_name(organization):
        raise ValueError(
            "LOGIN_GITHUB_ORGANIZATION takes the name in the organization's address "
            f"(github.com/NAME), got {organization!r}"
        )

    shared = {name: read_variable(name) for name in ("LOGIN_REDIRECT_URI", "LOGIN_UI_URL")}
    missing += [name for name, value in shared.items() if not value]
    allowed_emails = read_allowed_emails(stored)
    # The list has nobody to decide about when GitHub is the only provider. An administrator who
    # turned a provider on in the web UI was told there what an empty list means.
    list_is_optional = (bool(organization) and GOOGLE.key not in clients) or any(
        "on" in stored.get(key, {}) for key in clients
    )
    if not allowed_emails and not list_is_optional and "allowed" not in stored:
        missing.append("LOGIN_ALLOWED_EMAILS")
    if missing:
        raise ValueError(f"Provider login is partly configured. Also set: {', '.join(missing)}")

    team_name = read_variable("LOGIN_TEAM_NAME")
    team_owner = read_variable("LOGIN_TEAM_OWNER").lower()
    if bool(team_name) != bool(team_owner):
        raise ValueError("LOGIN_TEAM_NAME and LOGIN_TEAM_OWNER must be set together")

    config = ProviderLoginConfig(
        clients=clients,
        redirect_uri=shared["LOGIN_REDIRECT_URI"],
        ui_url=shared["LOGIN_UI_URL"].rstrip("/"),
        allowed_emails=allowed_emails,
        team_name=team_name or None,
        team_owner=team_owner or None,
        github_organization=organization or None,
    )
    if team_owner and "allowed" not in stored and not config.may_allow(team_owner):
        raise ValueError("LOGIN_TEAM_OWNER must be an address LOGIN_ALLOWED_EMAILS lets in")
    return config


def read_allowed_emails(stored: dict[str, Any]) -> frozenset[str]:
    """The addresses and domains that may get in, in any way. Empty is every one."""
    saved = stored.get("allowed")
    if saved is not None:
        return frozenset(saved["addresses"])
    return parse_allowed_emails(read_variable("LOGIN_ALLOWED_EMAILS").split(","))


def new_transaction(client: LoginClient, mcp_login: str | None = None) -> LoginTransaction:
    return LoginTransaction(
        provider=client.provider.key,
        state=secrets.token_urlsafe(32),
        code_verifier=secrets.token_urlsafe(64),
        mcp_login=mcp_login,
    )


def encode_transaction(transaction: LoginTransaction) -> str:
    """Sign the transaction for the browser's cookie, so that no other value is accepted."""
    return jwt.encode(
        {
            "aud": _TRANSACTION_AUDIENCE,
            "provider": transaction.provider,
            "state": transaction.state,
            "code_verifier": transaction.code_verifier,
            "mcp_login": transaction.mcp_login,
        },
        get_auth_secret("FASTAPI_USERS_JWT_SECRET"),
        algorithm="HS256",
    )


def decode_transaction(cookie: str | None, state: str | None) -> LoginTransaction:
    """Return the browser's transaction, checked against the ``state`` the provider sent back."""
    try:
        data = jwt.decode(
            cookie or "",
            get_auth_secret("FASTAPI_USERS_JWT_SECRET"),
            algorithms=["HS256"],
            audience=_TRANSACTION_AUDIENCE,
        )
    except jwt.PyJWTError:
        raise ProviderLoginError("login_expired") from None

    if not hmac.compare_digest(data["state"].encode(), (state or "").encode()):
        raise ProviderLoginError("login_expired")
    return LoginTransaction(
        data["provider"], data["state"], data["code_verifier"], data.get("mcp_login")
    )


def get_authorization_url(
    config: ProviderLoginConfig, client: LoginClient, transaction: LoginTransaction
) -> str:
    """The provider's page the browser is sent to."""
    digest = hashlib.sha256(transaction.code_verifier.encode()).digest()
    scope = client.provider.scope
    if client.provider is GITHUB and config.github_organization:
        # For an OAuth App. A GitHub App ignores scopes and needs the permission instead.
        scope += " read:org"
    query = {
        "response_type": "code",
        "client_id": client.client_id,
        "redirect_uri": config.redirect_uri,
        "scope": scope,
        "state": transaction.state,
        "code_challenge": base64.urlsafe_b64encode(digest).rstrip(b"=").decode(),
        "code_challenge_method": "S256",
        # Without it a browser signed in to one account never gets to choose another.
        "prompt": "select_account",
    }
    return f"{client.provider.authorization_url}?{urlencode(query)}"


async def _request_json(
    session: aiohttp.ClientSession,
    method: str,
    url: str,
    not_found: str = "provider_error",
    **kwargs: Any,
) -> Any:
    """Return the answer. ``not_found`` is the error code of a 404."""
    # A redirect must never replay the client secret or a token to another host.
    try:
        async with session.request(method, url, allow_redirects=False, **kwargs) as response:
            if response.status == 404:
                raise ProviderLoginError(not_found)
            if response.status != 200:
                raise ProviderLoginError("provider_error")
            return await response.json()
    except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
        raise ProviderLoginError("provider_unavailable") from None


def _verified_emails(provider: LoginProvider, body: Any) -> list[str]:
    """The addresses the provider has verified, the account's primary one first."""
    # Google describes one address; GitHub lists all of the account's.
    if provider is GOOGLE:
        return [body["email"]] if body.get("email") and body.get("email_verified") is True else []
    emails = [entry for entry in body if entry["verified"] is True]
    return [entry["email"] for entry in sorted(emails, key=lambda entry: not entry["primary"])]


async def fetch_allowed_email(
    config: ProviderLoginConfig, code: str, transaction: LoginTransaction
) -> str:
    """Exchange the authorization code and return the account's address that may log in."""
    client = config.clients.get(transaction.provider)
    if client is None:
        raise ProviderLoginError("login_expired")

    async with aiohttp.ClientSession(
        timeout=TIMEOUT, headers={"Accept": "application/json"}
    ) as session:
        tokens = await _request_json(
            session,
            "POST",
            client.provider.token_url,
            data={
                "grant_type": "authorization_code",
                "code": code,
                "redirect_uri": config.redirect_uri,
                "code_verifier": transaction.code_verifier,
                "client_id": client.client_id,
                "client_secret": client.client_secret,
            },
        )
        # GitHub answers a refused code with status 200 and an error.
        if not tokens.get("access_token"):
            raise ProviderLoginError("provider_error")
        headers = {"Authorization": f"Bearer {tokens['access_token']}"}
        by_membership = client.provider is GITHUB and config.github_organization is not None
        if by_membership:
            membership = await _request_json(
                session,
                "GET",
                _GITHUB_MEMBERSHIP_URL.format(config.github_organization),
                not_found="not_a_member",
                headers=headers,
            )
            # An invitation that was not accepted yet is answered as well, as pending.
            if membership["state"] != "active":
                raise ProviderLoginError("not_a_member")
        body = await _request_json(session, "GET", client.provider.emails_url, headers=headers)

    emails = _verified_emails(client.provider, body)
    if not emails:
        raise ProviderLoginError("email_not_verified")
    allowed = next((email for email in emails if config.allows(email)), None)
    if allowed is None and by_membership:
        return emails[0]
    if allowed is None:
        raise ProviderLoginError("email_not_allowed")
    return allowed
