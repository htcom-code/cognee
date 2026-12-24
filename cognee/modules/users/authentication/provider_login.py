"""Browser login with a Google or GitHub account.

The server is a confidential client using the OAuth authorization code flow with PKCE.
The routes are in ``cognee/api/v1/users/routers/get_auth_router.py``; this module holds
the settings and everything said to the providers.

Both providers have accounts for anyone, so signing in there proves an email address and
not that its owner belongs here. ``LOGIN_ALLOWED_EMAILS`` decides that, or for GitHub
membership of ``LOGIN_GITHUB_ORGANIZATION``, and login is not available without either.
"""

import asyncio
import base64
import hashlib
import hmac
import os
import re
import secrets
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlencode

import aiohttp
import jwt

from .get_auth_secret import get_auth_secret

_TIMEOUT = aiohttp.ClientTimeout(total=30)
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
_PROVIDERS = (GOOGLE, GITHUB)
_GITHUB_MEMBERSHIP_URL = "https://api.github.com/user/memberships/orgs/{}"


@dataclass(frozen=True)
class LoginClient:
    """This server as registered at one provider."""

    provider: LoginProvider
    client_id: str
    client_secret: str = field(repr=False)


@dataclass(frozen=True)
class ProviderLoginConfig:
    clients: dict[str, LoginClient]
    redirect_uri: str
    ui_url: str
    # Lowercase addresses, and domains with their leading "@".
    allowed_emails: frozenset[str]
    # The team every account made by this login joins, and who owns it. Both or neither.
    team_name: str | None = None
    team_owner: str | None = None
    # When set, its members may log in with GitHub, whatever their address.
    github_organization: str | None = None

    def allows(self, email: str) -> bool:
        address = email.lower()
        return (
            address in self.allowed_emails
            or f"@{address.rpartition('@')[2]}" in self.allowed_emails
        )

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


def _setting(name: str) -> str:
    return os.getenv(name, "").strip()


def _parse_allowed_emails(value: str) -> frozenset[str]:
    entries = frozenset(entry.strip().lower() for entry in value.split(",") if entry.strip())
    for entry in entries:
        # "example.com" could be meant as a domain, but so could a mistyped address.
        if entry.count("@") != 1 or entry.endswith("@"):
            raise ValueError(
                "LOGIN_ALLOWED_EMAILS takes addresses (name@example.com) and domains "
                f"(@example.com), got {entry!r}"
            )
    return entries


def get_provider_login_config() -> ProviderLoginConfig | None:
    """The settings, or None when no provider is set. A partial configuration raises."""
    clients = {}
    missing = []
    for provider in _PROVIDERS:
        prefix = f"LOGIN_{provider.key.upper()}_CLIENT"
        client_id, client_secret = _setting(f"{prefix}_ID"), _setting(f"{prefix}_SECRET")
        if client_id and client_secret:
            clients[provider.key] = LoginClient(provider, client_id, client_secret)
        elif client_id or client_secret:
            missing.append(f"{prefix}_SECRET" if client_id else f"{prefix}_ID")

    if not clients and not missing:
        return None

    organization = _setting("LOGIN_GITHUB_ORGANIZATION") if GITHUB.key in clients else ""
    if organization and not re.fullmatch(r"[A-Za-z0-9-]+", organization):
        raise ValueError(
            "LOGIN_GITHUB_ORGANIZATION takes the name in the organization's address "
            f"(github.com/NAME), got {organization!r}"
        )

    shared = {
        name: _setting(name)
        for name in ("LOGIN_REDIRECT_URI", "LOGIN_UI_URL", "LOGIN_ALLOWED_EMAILS")
    }
    # The list has nobody to decide about when GitHub is the only provider.
    list_is_optional = bool(organization) and GOOGLE.key not in clients
    missing += [
        name
        for name, value in shared.items()
        if not value and not (name == "LOGIN_ALLOWED_EMAILS" and list_is_optional)
    ]
    if missing:
        raise ValueError(f"Provider login is partly configured. Also set: {', '.join(missing)}")

    team_name, team_owner = _setting("LOGIN_TEAM_NAME"), _setting("LOGIN_TEAM_OWNER").lower()
    if bool(team_name) != bool(team_owner):
        raise ValueError("LOGIN_TEAM_NAME and LOGIN_TEAM_OWNER must be set together")

    config = ProviderLoginConfig(
        clients=clients,
        redirect_uri=shared["LOGIN_REDIRECT_URI"],
        ui_url=shared["LOGIN_UI_URL"].rstrip("/"),
        allowed_emails=_parse_allowed_emails(shared["LOGIN_ALLOWED_EMAILS"]),
        team_name=team_name or None,
        team_owner=team_owner or None,
        github_organization=organization or None,
    )
    if team_owner and not config.may_allow(team_owner):
        raise ValueError("LOGIN_TEAM_OWNER must be an address LOGIN_ALLOWED_EMAILS lets in")
    return config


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
        timeout=_TIMEOUT, headers={"Accept": "application/json"}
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
