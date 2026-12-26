"""The cookies of a login of the web UI."""

from fastapi import Request, Response

from cognee.modules.users.authentication.default.default_transport import default_transport
from cognee.modules.users.authentication.get_client_auth_backend import get_client_auth_backend
from cognee.modules.users.authentication.refresh_token import get_refresh_token_lifetime
from cognee.modules.users.models import User


def refresh_cookie_name() -> str:
    return f"{default_transport.cookie_name}_refresh"


def refresh_cookie_path(request: Request) -> str:
    """The path login, refresh and logout share, as this request addressed it.

    The refresh cookie is limited to it, so the browser sends the long-lived
    token to these routes only and not with every API request.
    """
    return request.url.path.rsplit("/", 1)[0]


def set_cookie(response: Response, name: str, value: str, max_age: int | None, path: str) -> None:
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


def delete_cookie(response: Response, name: str, path: str) -> None:
    # Same attributes as set_cookie: a deletion is a Set-Cookie with a past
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


async def write_session(
    request: Request, response: Response, user: User, refresh_token: str
) -> dict[str, str]:
    """Set a new access token and the refresh token as cookies; return the token body.

    The refresh cookie is written on every call, so the browser keeps it for as
    long as the server keeps the token: its age restarts with each use.
    """
    token = await get_client_auth_backend().get_strategy().write_token(user)

    set_cookie(
        response,
        default_transport.cookie_name,
        token,
        default_transport.cookie_max_age,
        default_transport.cookie_path,
    )
    set_cookie(
        response,
        refresh_cookie_name(),
        refresh_token,
        int(get_refresh_token_lifetime().total_seconds()),
        refresh_cookie_path(request),
    )

    return {"access_token": token, "token_type": "bearer"}
