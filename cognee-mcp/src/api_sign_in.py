"""Browser sign-in for the sse / streamable http transports in API mode.

The cognee API logs the user in, on its own login page, and FastMCP's ``OAuthProxy`` stands
between it and the MCP clients: it registers the clients, asks the user for consent and
keeps the API's tokens, encrypted, in its data directory (``FASTMCP_HOME``). A client gets
a token of this server only. The API's token behind it is what a tool call is made with, so
the call runs as the user, and the API is asked about it on every request.

The API's side is ``cognee/modules/users/authentication/mcp_login.py``.
"""

import os

from fastmcp.server.auth import OAuthProxy

try:
    from .api_auth import ApiCredentialVerifier
    from .oauth import _allowed_redirect_uris
except ImportError:
    from api_auth import ApiCredentialVerifier
    from oauth import _allowed_redirect_uris

# The id the API knows this server by (MCP_CLIENT_ID there).
CLIENT_ID = "cognee-mcp"


def api_sign_in_is_configured() -> bool:
    """Whether MCP_LOGIN_CLIENT_SECRET and MCP_LOGIN_URL are set. Only one of them raises."""
    values = [os.getenv(name, "").strip() for name in ("MCP_LOGIN_CLIENT_SECRET", "MCP_LOGIN_URL")]
    if any(values) and not all(values):
        raise ValueError("MCP_LOGIN_CLIENT_SECRET and MCP_LOGIN_URL must be set together.")
    return all(values)


class _ApiSignIn(OAuthProxy):
    def _get_resource_url(self, path=None):
        """The address clients connect to, without a trailing slash.

        Served at ``/`` behind a proxy that strips a path prefix, FastMCP announces
        ``<MCP_BASE_URL>/``. MCP clients accept a server only when the address they were given
        starts with the announced one, so everybody who left the slash out was refused.
        """
        return super()._get_resource_url(None if path == "/" else path)


def create_api_sign_in(cognee_client, base_url: str) -> OAuthProxy:
    if cognee_client.api_auth_scheme == "x-api-key":
        raise ValueError(
            "Browser sign-in sends the API login tokens. Remove --api-auth-scheme x-api-key "
            "(COGNEE_API_AUTH_SCHEME), which sends API keys, or unset MCP_LOGIN_URL."
        )
    return _ApiSignIn(
        # The browser opens the first address, this server the second.
        upstream_authorization_endpoint=os.environ["MCP_LOGIN_URL"].strip(),
        upstream_token_endpoint=f"{cognee_client.api_url}/api/v1/auth/mcp-token",
        upstream_client_id=CLIENT_ID,
        upstream_client_secret=os.environ["MCP_LOGIN_CLIENT_SECRET"].strip(),
        token_endpoint_auth_method="client_secret_post",
        token_verifier=ApiCredentialVerifier(cognee_client),
        base_url=base_url,
        allowed_client_redirect_uris=_allowed_redirect_uris(),
        # The API has one kind of token and no use for the MCP server's address.
        forward_resource=False,
    )
