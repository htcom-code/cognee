from typing import Literal
from urllib.parse import urlencode

from fastapi import APIRouter, Depends, Form, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse, RedirectResponse
from fastapi.security import OAuth2PasswordRequestForm

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.modules.users.approval.access import may_sign_in
from cognee.modules.users.approval.administrators import claim_first_administrator
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.approval.errors import RequestConflictError
from cognee.modules.users.authentication.default.default_transport import default_transport
from cognee.modules.users.authentication.get_client_auth_backend import get_client_auth_backend
from cognee.modules.users.authentication.mcp_login import (
    MCP_CLIENT_ID,
    McpLoginConfig,
    McpLoginError,
    check_mcp_client,
    get_mcp_login_config,
    redeem_login_code,
)
from cognee.modules.users.authentication.methods.authenticate_user import authenticate_user
from cognee.modules.users.authentication.provider_login import (
    ProviderLoginConfig,
    ProviderLoginError,
    decode_transaction,
    encode_transaction,
    fetch_allowed_email,
    get_authorization_url,
    get_provider_login_config,
    new_transaction,
)
from cognee.modules.users.authentication.refresh_token import (
    create_refresh_token,
    delete_refresh_token,
    get_refresh_token_lifetime,
    redeem_refresh_token,
)
from cognee.modules.users.connections.browser import (
    create_mcp_connection,
    redeem_connection_token,
)
from cognee.modules.users.connections.consent import create_ticket, read_statement
from cognee.modules.users.connections.requests import TooWideError
from cognee.modules.users.methods import get_authenticated_user, get_user
from cognee.modules.users.methods.get_or_create_provider_user import get_or_create_provider_user
from cognee.modules.users.models import User
from cognee.modules.users.tenants.methods.login_team import get_login_team_id
from cognee.shared.logging_utils import get_logger

logger = get_logger()


def _refresh_cookie_name() -> str:
    return f"{default_transport.cookie_name}_refresh"


def _refresh_cookie_path(request: Request) -> str:
    """The path login, refresh and logout share, as this request addressed it.

    The refresh cookie is limited to it, so the browser sends the long-lived
    token to these routes only and not with every API request.
    """
    return request.url.path.rsplit("/", 1)[0]


def _set_cookie(response: Response, name: str, value: str, max_age: int | None, path: str) -> None:
    response.set_cookie(
        key=name,
        value=value,
        max_age=max_age,
        path=path,
        domain=default_transport.cookie_domain,
        secure=default_transport.cookie_secure,
        httponly=default_transport.cookie_httponly,
        samesite=default_transport.cookie_samesite,
    )


def _delete_cookie(response: Response, name: str, path: str) -> None:
    # Same attributes as _set_cookie: a deletion is a Set-Cookie with a past
    # expiry, and a browser only drops the stored cookie when its name, path
    # and domain match.
    response.delete_cookie(
        key=name,
        path=path,
        domain=default_transport.cookie_domain,
        secure=default_transport.cookie_secure,
        httponly=default_transport.cookie_httponly,
        samesite=default_transport.cookie_samesite,
    )


async def _write_session(
    request: Request, response: Response, user: User, refresh_token: str
) -> dict[str, str]:
    """Set a new access token and the refresh token as cookies; return the token body.

    The refresh cookie is written on every call, so the browser keeps it for as
    long as the server keeps the token: its age restarts with each use.
    """
    token = await get_client_auth_backend().get_strategy().write_token(user)

    _set_cookie(
        response,
        default_transport.cookie_name,
        token,
        default_transport.cookie_max_age,
        default_transport.cookie_path,
    )
    _set_cookie(
        response,
        _refresh_cookie_name(),
        refresh_token,
        int(get_refresh_token_lifetime().total_seconds()),
        _refresh_cookie_path(request),
    )

    return {"access_token": token, "token_type": "bearer"}


def _transaction_cookie_name() -> str:
    return f"{default_transport.cookie_name}_provider_login"


def _require_provider_login_config() -> ProviderLoginConfig:
    config = get_provider_login_config()
    if config is None:
        raise HTTPException(status_code=404, detail="PROVIDER_LOGIN_NOT_CONFIGURED")
    return config


def _require_mcp_login_config() -> McpLoginConfig:
    config = get_mcp_login_config()
    if config is None:
        raise HTTPException(status_code=404, detail="MCP_LOGIN_NOT_CONFIGURED")
    return config


def get_auth_router():
    router = APIRouter()

    @router.post("/login")
    async def login(
        request: Request,
        response: Response,
        credentials: OAuth2PasswordRequestForm = Depends(),
    ):
        """Exchange email and password for an access token.

        Takes username and password as form fields. Returns access_token and token_type, and
        sets the same token as the authentication cookie. It also sets a refresh cookie, which
        POST /refresh exchanges for a new access token once this one expires; the browser
        sends that cookie to the login, refresh and logout routes only. Unknown
        credentials, a wrong password or an inactive user return 400 with detail
        LOGIN_BAD_CREDENTIALS, as does a malformed form body. An account without a password,
        such as an agent, returns 400 and must use API key authentication instead.
        """
        user = await authenticate_user(credentials.username, credentials.password)

        if user is None:
            raise HTTPException(status_code=400, detail="LOGIN_BAD_CREDENTIALS")

        return await _write_session(request, response, user, await create_refresh_token(user))

    @router.post("/refresh")
    async def refresh(request: Request, response: Response):
        """Exchange the refresh cookie for a new access token.

        Takes no body: the refresh token is read from the cookie login set. Returns
        access_token and token_type, sets the new token as the authentication cookie, and
        extends the refresh token by REFRESH_TOKEN_LIFETIME_SECONDS, up to
        REFRESH_TOKEN_MAX_LIFETIME_SECONDS after the login. A missing, unknown or
        expired refresh token returns 401 with detail REFRESH_BAD_TOKEN, as does one whose
        user is inactive or has changed their password since logging in, and one issued
        under another FASTAPI_USERS_JWT_SECRET.
        """
        refresh_token = request.cookies.get(_refresh_cookie_name(), "")
        user = await redeem_refresh_token(refresh_token)

        if user is None:
            raise HTTPException(status_code=401, detail="REFRESH_BAD_TOKEN")

        return await _write_session(request, response, user, refresh_token)

    @router.post("/logout")
    async def logout(request: Request, response: Response):
        """End the login of the calling browser.

        Deletes the refresh token named by the refresh cookie and clears the authentication
        and refresh cookies, with the name, path and domain used at login. Returns an empty
        JSON object. It needs no valid access token, since a login must also be endable after
        that has expired. The access token itself is not otherwise invalidated: a copy of it
        works until it expires.
        """
        refresh_token = request.cookies.get(_refresh_cookie_name())
        if refresh_token:
            await delete_refresh_token(refresh_token)

        _delete_cookie(response, default_transport.cookie_name, default_transport.cookie_path)
        _delete_cookie(response, _refresh_cookie_name(), _refresh_cookie_path(request))

        return {}

    # These routes sit beside login and refresh, not below a path of their own: the refresh
    # cookie is limited to the path of the route that sets it (_refresh_cookie_path).
    @router.get("/providers")
    async def login_providers():
        """List the providers the login page offers beside the password form.

        Returns the key and the name of each, or an empty list when none is configured.
        """
        config = get_provider_login_config()
        clients = config.clients.values() if config else ()
        return [{"key": client.provider.key, "name": client.provider.name} for client in clients]

    @router.get("/provider-login")
    async def provider_login(request: Request, provider: str, mcp_login: str | None = None):
        """Start a login with a Google or GitHub account.

        Redirects the browser to the provider and sets a cookie that ties the provider's
        answer to this browser. mcp_login is the query of GET /mcp-login when this login is a
        step of it, and the browser then returns there. Returns 404 when the provider is not
        configured.
        """
        config = _require_provider_login_config()
        client = config.clients.get(provider)
        if client is None:
            raise HTTPException(status_code=404, detail="PROVIDER_LOGIN_NOT_CONFIGURED")

        transaction = new_transaction(client, mcp_login)
        response = RedirectResponse(
            get_authorization_url(config, client, transaction), status_code=303
        )
        _set_cookie(
            response,
            _transaction_cookie_name(),
            encode_transaction(transaction),
            None,
            _refresh_cookie_path(request),
        )
        return response

    @router.get("/provider-callback")
    async def provider_callback(
        request: Request,
        code: str | None = None,
        state: str | None = None,
        error: str | None = None,
    ):
        """Finish a login the provider answered.

        Sets the same cookies as POST /login and redirects to the UI. An allowed address
        that logs in for the first time gets an account without a password. A login that
        cannot be completed redirects to the login page with the reason in login_error.
        With ACCOUNT_APPROVAL on, a new account waits for a server administrator, and the first
        person to log in becomes one.
        Returns 404 when no provider is configured.
        """
        config = _require_provider_login_config()
        response: Response
        mcp_login = None
        try:
            transaction = decode_transaction(request.cookies.get(_transaction_cookie_name()), state)
            mcp_login = transaction.mcp_login
            if error or not code:
                raise ProviderLoginError("provider_refused")
            email = await fetch_allowed_email(config, code, transaction)
            user = await get_or_create_provider_user(email, await get_login_team_id(config))
            if account_approval_enabled() and await claim_first_administrator(user):
                user = await get_user(user.id)
        except ProviderLoginError as login_error:
            logger.warning("Provider login failed: %s", login_error.code)
            query = urlencode(
                {"login_error": login_error.code} | ({"mcp_login": mcp_login} if mcp_login else {})
            )
            response = RedirectResponse(f"{config.ui_url}/local-login?{query}", status_code=303)
        else:
            # Relative to this route, so that it holds behind a path prefix.
            target = f"mcp-login?{mcp_login}" if mcp_login else f"{config.ui_url}/"
            response = RedirectResponse(target, status_code=303)
            await _write_session(request, response, user, await create_refresh_token(user))

        _delete_cookie(response, _transaction_cookie_name(), _refresh_cookie_path(request))
        return response

    @router.get("/mcp-login")
    async def mcp_login(
        request: Request,
        client_id: str,
        redirect_uri: str,
        state: str,
        code_challenge: str,
        response_type: Literal["code"],
        code_challenge_method: Literal["S256"],
        request_statement: str = Query(alias="request"),
    ):
        """Log a browser in for the MCP server (OAuth authorization endpoint).

        A browser that is logged in goes to the page of the UI that asks whether to let the
        tool in; any other goes to the login page first and comes back. request is what the MCP
        server says about the tool, signed by it. Only the configured redirect address is
        accepted. Returns 404 when the login is not configured.
        """
        config = _require_mcp_login_config()
        if client_id != MCP_CLIENT_ID or redirect_uri != config.redirect_uri:
            raise HTTPException(status_code=400, detail="MCP_LOGIN_UNKNOWN_CLIENT")

        user = await redeem_refresh_token(request.cookies.get(_refresh_cookie_name(), ""))
        if user is None:
            query = urlencode({"mcp_login": request.url.query})
            return RedirectResponse(f"{config.ui_url}/local-login?{query}", status_code=303)

        try:
            asking = read_statement(request_statement, config.client_secret, state, code_challenge)
        except McpLoginError:
            raise HTTPException(status_code=400, detail="MCP_LOGIN_BAD_REQUEST") from None
        query = urlencode({"ticket": create_ticket(asking)})
        return RedirectResponse(
            f"{config.ui_url}/connect?{query}",
            status_code=303,
            headers={"Cache-Control": "no-store"},
        )

    @router.post("/mcp-token")
    async def mcp_token(
        grant_type: str = Form(),
        client_id: str = Form(),
        client_secret: str = Form(),
        code: str = Form(""),
        code_verifier: str = Form(""),
        refresh_token: str = Form(""),
    ):
        """Exchange a code of GET /mcp-login, or a refresh token, for an access token.

        For the MCP server only, which proves itself with its client secret. The tokens work
        within the connection the person allowed, and stop when it ends. An account that waits for approval gets
        them too: every call made with them answers with that. A refused request returns an OAuth
        error body with status 400, or 401 for a wrong client.
        """
        config = _require_mcp_login_config()
        try:
            check_mcp_client(config, client_id, client_secret)
            if grant_type == "authorization_code":
                user_id, grant = redeem_login_code(code, code_verifier)
                user = await get_user(user_id)
                if not may_sign_in(user):
                    raise McpLoginError("invalid_grant")
                refresh_token = await create_mcp_connection(user, grant)
                connection_id = grant.id
            elif grant_type == "refresh_token":
                redeemed = await redeem_connection_token(refresh_token)
                if redeemed is None:
                    raise McpLoginError("invalid_grant")
                user, connection_id = redeemed
            else:
                raise McpLoginError("unsupported_grant_type")
        except (RequestConflictError, EntityNotFoundError, TooWideError):
            return JSONResponse({"error": "invalid_grant"}, status_code=400)
        except McpLoginError as error:
            return JSONResponse(
                {"error": error.code}, status_code=401 if error.code == "invalid_client" else 400
            )

        strategy = get_client_auth_backend().get_strategy()
        return JSONResponse(
            {
                "access_token": await strategy.write_token(user, connection_id),
                "token_type": "bearer",
                "expires_in": strategy.lifetime_seconds,
                "refresh_token": refresh_token,
            },
            headers={"Cache-Control": "no-store"},
        )

    @router.get("/me")
    async def get_me(user: User = Depends(get_authenticated_user)):
        """Return the authenticated user's email address.

        The response body contains only the email field.
        """
        return {
            "email": user.email,
        }

    return router
