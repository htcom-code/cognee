"""Browser login for the MCP server, through this API's own login page.

The MCP server in API mode (``cognee-mcp/src/api_sign_in.py``) is an OAuth client of this
API, and the only one: it has a fixed id and redirect address and proves itself with a
secret. The routes are in ``cognee/api/v1/users/routers/get_auth_router.py``. What a client
of the MCP server registers, and the consent of its user, is handled there.
"""

import base64
import hashlib
import hmac
import os
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from uuid import UUID

import jwt

from .get_auth_secret import get_auth_secret

MCP_CLIENT_ID = "cognee-mcp"
_CODE_AUDIENCE = "cognee:mcp-login-code"
# The MCP server exchanges the code while the browser waits for its answer.
_CODE_LIFETIME = timedelta(seconds=60)


class McpLoginError(Exception):
    """A refused request. ``code`` is an OAuth error code (RFC 6749, section 5.2)."""

    def __init__(self, code: str):
        self.code = code
        super().__init__(f"MCP login failed: {code}")


@dataclass(frozen=True)
class McpLoginConfig:
    client_secret: str = field(repr=False)
    redirect_uri: str
    ui_url: str


def get_mcp_login_config() -> McpLoginConfig | None:
    """The settings, or None when the login is off. A partial configuration raises."""
    names = ("MCP_LOGIN_CLIENT_SECRET", "MCP_LOGIN_REDIRECT_URI")
    secret, redirect_uri = (os.getenv(name, "").strip() for name in names)
    if not secret and not redirect_uri:
        return None
    ui_url = os.getenv("LOGIN_UI_URL", "").strip()
    values = {names[0]: secret, names[1]: redirect_uri, "LOGIN_UI_URL": ui_url}
    missing = [name for name, value in values.items() if not value]
    if missing:
        raise ValueError(f"MCP login is partly configured. Also set: {', '.join(missing)}")
    return McpLoginConfig(secret, redirect_uri, ui_url.rstrip("/"))


def create_login_code(user_id: UUID, code_challenge: str) -> str:
    """The code the browser carries to the MCP server.

    Nothing is stored, so within its minute a code can be exchanged again. That takes the
    client secret and the PKCE verifier, which only the MCP server has.
    """
    return jwt.encode(
        {
            "aud": _CODE_AUDIENCE,
            "sub": str(user_id),
            "code_challenge": code_challenge,
            "exp": datetime.now(timezone.utc) + _CODE_LIFETIME,
        },
        get_auth_secret("FASTAPI_USERS_JWT_SECRET"),
        algorithm="HS256",
    )


def redeem_login_code(code: str, code_verifier: str) -> UUID:
    """Return the user who logged in, checked against the PKCE verifier."""
    try:
        data = jwt.decode(
            code,
            get_auth_secret("FASTAPI_USERS_JWT_SECRET"),
            algorithms=["HS256"],
            audience=_CODE_AUDIENCE,
        )
    except jwt.PyJWTError:
        raise McpLoginError("invalid_grant") from None
    digest = hashlib.sha256(code_verifier.encode()).digest()
    challenge = base64.urlsafe_b64encode(digest).rstrip(b"=")
    if not hmac.compare_digest(challenge, data["code_challenge"].encode()):
        raise McpLoginError("invalid_grant")
    return UUID(data["sub"])


def check_mcp_client(config: McpLoginConfig, client_id: str, client_secret: str) -> None:
    if client_id != MCP_CLIENT_ID or not hmac.compare_digest(
        client_secret.encode(), config.client_secret.encode()
    ):
        raise McpLoginError("invalid_client")
