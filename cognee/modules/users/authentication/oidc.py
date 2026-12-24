"""Browser login through an external OpenID Connect provider.

The server is a confidential client using the authorization code flow with PKCE.
The routes are in ``cognee/api/v1/users/routers/get_auth_router.py``; this module
holds the settings and everything said to the provider.

The configured issuer is trusted to assert who a user is, so an ID token without
``email_verified`` is accepted (some providers never send it) and only an explicit
false is refused. Which people may log in is decided at the provider.
"""

import asyncio
import base64
import hashlib
import hmac
import os
import secrets
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urlencode

import aiohttp
import jwt

from .get_auth_secret import get_auth_secret

_REQUIRED_SETTINGS = (
    "OIDC_ISSUER",
    "OIDC_CLIENT_ID",
    "OIDC_CLIENT_SECRET",
    "OIDC_REDIRECT_URI",
    "OIDC_UI_URL",
)
_TIMEOUT = aiohttp.ClientTimeout(total=30)
# Signatures made with the provider's private key only. The HMAC algorithms would
# make a public value usable as the key, and "none" is no signature at all.
_ID_TOKEN_ALGORITHMS = [
    "RS256",
    "RS384",
    "RS512",
    "PS256",
    "PS384",
    "PS512",
    "ES256",
    "ES384",
    "ES512",
]
_TRANSACTION_AUDIENCE = "cognee:oidc-login"


class OIDCLoginError(Exception):
    """A login that cannot be completed. ``code`` is safe to log and to show."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(f"OIDC login failed: {code}")


@dataclass(frozen=True)
class OIDCConfig:
    issuer: str
    client_id: str
    client_secret: str = field(repr=False)
    redirect_uri: str
    ui_url: str
    provider_name: str


@dataclass(frozen=True)
class OIDCTransaction:
    """What ties the provider's answer to the browser that started the login."""

    state: str
    nonce: str
    code_verifier: str


@dataclass(frozen=True)
class OIDCIdentity:
    issuer: str
    subject: str
    email: str


def get_oidc_config() -> OIDCConfig | None:
    """The OIDC settings, or None when none is set. A partial configuration raises."""
    values = {name: os.getenv(name, "").strip() for name in _REQUIRED_SETTINGS}
    if not any(values.values()):
        return None

    missing = [name for name, value in values.items() if not value]
    if missing:
        raise ValueError(f"OIDC login is partly configured. Also set: {', '.join(missing)}")

    return OIDCConfig(
        issuer=values["OIDC_ISSUER"],
        client_id=values["OIDC_CLIENT_ID"],
        client_secret=values["OIDC_CLIENT_SECRET"],
        redirect_uri=values["OIDC_REDIRECT_URI"],
        ui_url=values["OIDC_UI_URL"].rstrip("/"),
        provider_name=os.getenv("OIDC_PROVIDER_NAME", "").strip() or "SSO",
    )


def new_transaction() -> OIDCTransaction:
    return OIDCTransaction(
        state=secrets.token_urlsafe(32),
        nonce=secrets.token_urlsafe(32),
        code_verifier=secrets.token_urlsafe(64),
    )


def encode_transaction(transaction: OIDCTransaction) -> str:
    """Sign the transaction for the browser's cookie, so that no other value is accepted."""
    return jwt.encode(
        {
            "aud": _TRANSACTION_AUDIENCE,
            "state": transaction.state,
            "nonce": transaction.nonce,
            "code_verifier": transaction.code_verifier,
        },
        get_auth_secret("FASTAPI_USERS_JWT_SECRET"),
        algorithm="HS256",
    )


def decode_transaction(cookie: str | None, state: str | None) -> OIDCTransaction:
    """Return the browser's transaction, checked against the ``state`` the provider sent back."""
    try:
        data = jwt.decode(
            cookie or "",
            get_auth_secret("FASTAPI_USERS_JWT_SECRET"),
            algorithms=["HS256"],
            audience=_TRANSACTION_AUDIENCE,
        )
    except jwt.PyJWTError:
        raise OIDCLoginError("login_expired") from None

    if not hmac.compare_digest(data["state"].encode(), (state or "").encode()):
        raise OIDCLoginError("login_expired")
    return OIDCTransaction(data["state"], data["nonce"], data["code_verifier"])


async def _request_json(
    session: aiohttp.ClientSession, method: str, url: str, **kwargs: Any
) -> dict[str, Any]:
    # A redirect must never replay the client secret or a token to another host.
    try:
        async with session.request(method, url, allow_redirects=False, **kwargs) as response:
            if response.status != 200:
                raise OIDCLoginError("provider_error")
            # Some providers label JSON as text.
            body = await response.json(content_type=None)
    except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
        raise OIDCLoginError("provider_unavailable") from None
    if not isinstance(body, dict):
        raise OIDCLoginError("provider_error")
    return body


async def _discover(session: aiohttp.ClientSession, config: OIDCConfig) -> dict[str, Any]:
    url = f"{config.issuer.rstrip('/')}/.well-known/openid-configuration"
    metadata = await _request_json(session, "GET", url)
    if metadata.get("issuer") != config.issuer:
        raise OIDCLoginError("issuer_mismatch")
    if not all(
        metadata.get(name) for name in ("authorization_endpoint", "token_endpoint", "jwks_uri")
    ):
        raise OIDCLoginError("provider_error")
    return metadata


async def get_authorization_url(config: OIDCConfig, transaction: OIDCTransaction) -> str:
    """The provider's page the browser is sent to."""
    async with aiohttp.ClientSession(timeout=_TIMEOUT) as session:
        endpoint = (await _discover(session, config))["authorization_endpoint"]

    digest = hashlib.sha256(transaction.code_verifier.encode()).digest()
    query = urlencode(
        {
            "response_type": "code",
            "client_id": config.client_id,
            "redirect_uri": config.redirect_uri,
            "scope": "openid email",
            "state": transaction.state,
            "nonce": transaction.nonce,
            "code_challenge": base64.urlsafe_b64encode(digest).rstrip(b"=").decode(),
            "code_challenge_method": "S256",
        }
    )
    return f"{endpoint}{'&' if '?' in endpoint else '?'}{query}"


def _client_authentication(config: OIDCConfig, metadata: dict[str, Any]) -> dict[str, Any]:
    """How the token request names the client: HTTP Basic, the default, or form fields."""
    methods = metadata.get("token_endpoint_auth_methods_supported") or ["client_secret_basic"]
    if "client_secret_basic" in methods:
        return {"auth": aiohttp.BasicAuth(config.client_id, config.client_secret)}
    return {"data": {"client_id": config.client_id, "client_secret": config.client_secret}}


def _verify_id_token(
    id_token: str, jwks: dict[str, Any], config: OIDCConfig, nonce: str
) -> dict[str, Any]:
    try:
        key_id = jwt.get_unverified_header(id_token).get("kid")
        keys = [
            key
            for key in jwt.PyJWKSet.from_dict(jwks).keys
            if key.public_key_use in (None, "sig") and key_id in (None, key.key_id)
        ]
        # Without a kid the key is only known when the provider publishes just one.
        if len(keys) != 1:
            raise OIDCLoginError("invalid_id_token")
        claims = jwt.decode(
            id_token,
            keys[0].key,
            algorithms=_ID_TOKEN_ALGORITHMS,
            audience=config.client_id,
            issuer=config.issuer,
            options={"require": ["exp", "iat", "iss", "aud", "sub"]},
        )
    except jwt.PyJWTError:
        raise OIDCLoginError("invalid_id_token") from None

    if not hmac.compare_digest(str(claims.get("nonce", "")).encode(), nonce.encode()):
        raise OIDCLoginError("invalid_id_token")
    if claims.get("azp", config.client_id) != config.client_id:
        raise OIDCLoginError("invalid_id_token")
    return claims


async def fetch_identity(
    config: OIDCConfig, code: str, transaction: OIDCTransaction
) -> OIDCIdentity:
    """Exchange the authorization code and return the verified identity behind it."""
    async with aiohttp.ClientSession(timeout=_TIMEOUT) as session:
        metadata = await _discover(session, config)
        client = _client_authentication(config, metadata)
        form = {
            "grant_type": "authorization_code",
            "code": code,
            "redirect_uri": config.redirect_uri,
            "code_verifier": transaction.code_verifier,
            **client.pop("data", {}),
        }
        tokens = await _request_json(
            session, "POST", metadata["token_endpoint"], data=form, **client
        )
        if not isinstance(tokens.get("id_token"), str):
            raise OIDCLoginError("provider_error")
        jwks = await _request_json(session, "GET", metadata["jwks_uri"])
        claims = _verify_id_token(tokens["id_token"], jwks, config, transaction.nonce)

        # The email may be in the ID token or only at the userinfo endpoint.
        profile = claims
        if not claims.get("email") and metadata.get("userinfo_endpoint"):
            profile = await _request_json(
                session,
                "GET",
                metadata["userinfo_endpoint"],
                headers={"Authorization": f"Bearer {tokens.get('access_token', '')}"},
            )
            if profile.get("sub") != claims["sub"]:
                raise OIDCLoginError("provider_error")

    email = profile.get("email")
    if not isinstance(email, str) or not email:
        raise OIDCLoginError("email_missing")
    if profile.get("email_verified") in (False, "false"):
        raise OIDCLoginError("email_not_verified")
    return OIDCIdentity(issuer=config.issuer, subject=claims["sub"], email=email)
