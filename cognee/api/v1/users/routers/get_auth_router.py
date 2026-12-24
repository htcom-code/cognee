from urllib.parse import urlencode

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from fastapi.security import OAuth2PasswordRequestForm

from cognee.modules.users.authentication.default.default_transport import default_transport
from cognee.modules.users.authentication.get_client_auth_backend import get_client_auth_backend
from cognee.modules.users.authentication.methods.authenticate_user import authenticate_user
from cognee.modules.users.authentication.oidc import (
    OIDCConfig,
    OIDCLoginError,
    decode_transaction,
    encode_transaction,
    fetch_identity,
    get_authorization_url,
    get_oidc_config,
    new_transaction,
)
from cognee.modules.users.authentication.refresh_token import (
    create_refresh_token,
    delete_refresh_token,
    get_refresh_token_lifetime,
    redeem_refresh_token,
)
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.methods.get_or_create_oidc_user import get_or_create_oidc_user
from cognee.modules.users.models import User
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


def _oidc_cookie_name() -> str:
    return f"{default_transport.cookie_name}_oidc"


def _require_oidc_config() -> OIDCConfig:
    config = get_oidc_config()
    if config is None:
        raise HTTPException(status_code=404, detail="OIDC_NOT_CONFIGURED")
    return config


def _oidc_error_redirect(config: OIDCConfig, code: str) -> RedirectResponse:
    logger.warning("OIDC login failed: %s", code)
    query = urlencode({"oidc_error": code})
    return RedirectResponse(f"{config.ui_url}/local-login?{query}", status_code=303)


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

    # The OIDC routes sit beside login and refresh, not below an /oidc/ path: the refresh
    # cookie is limited to the path of the route that sets it (_refresh_cookie_path).
    @router.get("/oidc-config")
    async def oidc_config():
        """Tell the login page whether to offer login through an OpenID Connect provider.

        Returns enabled, and provider_name, the name to show, which is null when disabled.
        """
        config = get_oidc_config()
        return {
            "enabled": config is not None,
            "provider_name": config.provider_name if config else None,
        }

    @router.get("/oidc-login")
    async def oidc_login(request: Request):
        """Start a login at the OpenID Connect provider.

        Redirects the browser to the provider and sets a cookie that ties the provider's
        answer to this browser. If the provider cannot be used, redirects to the login page
        with the reason in oidc_error. Returns 404 when OIDC is not configured.
        """
        config = _require_oidc_config()
        transaction = new_transaction()
        try:
            url = await get_authorization_url(config, transaction)
        except OIDCLoginError as error:
            return _oidc_error_redirect(config, error.code)

        response = RedirectResponse(url, status_code=303)
        _set_cookie(
            response,
            _oidc_cookie_name(),
            encode_transaction(transaction),
            None,
            _refresh_cookie_path(request),
        )
        return response

    @router.get("/oidc-callback")
    async def oidc_callback(
        request: Request,
        code: str | None = None,
        state: str | None = None,
        error: str | None = None,
    ):
        """Finish a login the OpenID Connect provider answered.

        Sets the same cookies as POST /login and redirects to the UI. A user the provider
        names for the first time gets an account without a password. A login that cannot be
        completed redirects to the login page with the reason in oidc_error. Returns 404 when
        OIDC is not configured.
        """
        config = _require_oidc_config()
        response: Response
        try:
            transaction = decode_transaction(request.cookies.get(_oidc_cookie_name()), state)
            if error or not code:
                raise OIDCLoginError("provider_refused")
            user = await get_or_create_oidc_user(await fetch_identity(config, code, transaction))
        except OIDCLoginError as login_error:
            response = _oidc_error_redirect(config, login_error.code)
        else:
            response = RedirectResponse(f"{config.ui_url}/", status_code=303)
            await _write_session(request, response, user, await create_refresh_token(user))

        _delete_cookie(response, _oidc_cookie_name(), _refresh_cookie_path(request))
        return response

    @router.get("/me")
    async def get_me(user: User = Depends(get_authenticated_user)):
        """Return the authenticated user's email address.

        The response body contains only the email field.
        """
        return {
            "email": user.email,
        }

    return router
