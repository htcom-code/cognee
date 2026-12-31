import os

from fastapi import Depends, HTTPException, Request

from cognee.modules.observability.tracing import bind_trace_owner
from cognee.shared.logging_utils import get_logger

from ..connections.credential import current_credential
from ..get_fastapi_users import get_fastapi_users
from ..models import User
from .get_default_user import get_default_user
from .get_user import get_signed_in_user

logger = get_logger("get_authenticated_user")


def _resolve_auth_posture() -> tuple[bool, bool, str]:
    """Resolve authentication + access-control posture from env vars.

    Returns ``(require_authentication, enable_backend_access_control, reason)``.

    Semantics:
      * ``ENABLE_BACKEND_ACCESS_CONTROL`` is the canonical posture switch
        (multi-tenant on/off, default on).
      * ``REQUIRE_AUTHENTICATION`` controls whether endpoints demand a user.
        If unset, it inherits from ``ENABLE_BACKEND_ACCESS_CONTROL`` — turning
        off backend access control disables the auth requirement, matching
        single-user / internal-deployment expectations.
      * Invariant: multi-tenant mode requires authentication. Setting
        ``REQUIRE_AUTHENTICATION=false`` together with
        ``ENABLE_BACKEND_ACCESS_CONTROL=true`` is a misconfiguration; we log
        a warning and force auth on to keep per-user data isolated.
    """

    def _read_bool(name: str) -> tuple[bool | None, bool]:
        raw = os.environ.get(name)
        if raw is None or raw == "":
            return None, False
        return raw.lower() == "true", True

    access_value, access_explicit = _read_bool("ENABLE_BACKEND_ACCESS_CONTROL")
    require_value, require_explicit = _read_bool("REQUIRE_AUTHENTICATION")

    enable_access_control = True if access_value is None else access_value

    if require_explicit:
        assert require_value is not None  # require_explicit implies a parsed value
        require_authentication = require_value
        if enable_access_control and not require_authentication:
            logger.warning(
                "REQUIRE_AUTHENTICATION=false is incompatible with "
                "ENABLE_BACKEND_ACCESS_CONTROL=true: multi-tenant mode requires "
                "authentication. Forcing REQUIRE_AUTHENTICATION=true. "
                "To disable auth for a single-user deployment, also set "
                "ENABLE_BACKEND_ACCESS_CONTROL=false."
            )
            require_authentication = True
            reason = "forced on by multi-tenant mode (REQUIRE_AUTHENTICATION=false was ignored)"
        else:
            reason = "explicit REQUIRE_AUTHENTICATION"
    else:
        require_authentication = enable_access_control
        reason = (
            "inherited from ENABLE_BACKEND_ACCESS_CONTROL"
            if access_explicit
            else "default (no env vars set)"
        )

    return require_authentication, enable_access_control, reason


REQUIRE_AUTHENTICATION, ENABLE_BACKEND_ACCESS_CONTROL, _AUTH_REASON = _resolve_auth_posture()

logger.info(
    "auth posture: authentication=%s, multi_tenant=%s (%s)",
    "required" if REQUIRE_AUTHENTICATION else "disabled",
    "enabled" if ENABLE_BACKEND_ACCESS_CONTROL else "disabled",
    _AUTH_REASON,
)

fastapi_users = get_fastapi_users()

# Inactive accounts included: get_authenticated_user tells one that waits for approval why it is
# refused.
_auth_dependency = fastapi_users.current_user(optional=not REQUIRE_AUTHENTICATION)
_account_dependency = fastapi_users.current_user()


def _note_mcp(request: Request) -> None:
    from cognee.modules.call_log.middleware import CLIENT_HEADER
    from cognee.modules.users.system_accounts.mcp_server import from_mcp_server
    from cognee.modules.users.team_access import via_mcp

    via_mcp.set(request.headers.get(CLIENT_HEADER) == "mcp" or from_mcp_server.get() is True)


async def get_any_account(request: Request, user: User = Depends(_account_dependency)) -> User:
    """Whoever sent the credential, agents and system accounts included, to read who they are."""
    if not user.is_active and user.account_status is None:
        raise HTTPException(status_code=401)
    _note_mcp(request)
    user = await get_signed_in_user(user.id)
    request.state.user = user
    return user


async def get_account_holder(request: Request, user: User = Depends(_account_dependency)) -> User:
    """The person signed in, also while their account waits for approval or was rejected.

    Only for the routes about one's own account and requests. Everything else depends on
    ``get_authenticated_user``.
    """
    from cognee.modules.users.approval.access import may_sign_in

    if not may_sign_in(user) or user.parent_user_id is not None:
        raise HTTPException(status_code=401)
    _note_mcp(request)
    user = await get_signed_in_user(user.id)
    request.state.user = user
    return user


async def _apply_team_settings(request: Request, user: User) -> None:
    """Hold the request to the person's limits in their team, and use the team's LLM choice."""
    # Imported here: both reach back to the user methods.
    from cognee.context_global_variables import llm_config
    from cognee.modules.settings.team_llm import get_team_llm_config
    from cognee.modules.users.team_access.check_request import check_request_access

    await check_request_access(request, user)
    team_config = await get_team_llm_config(user.tenant_id)
    if team_config is not None:
        llm_config.set(team_config)


async def get_authenticated_user(
    user: User | None = Depends(_auth_dependency),
    # FastAPI injects the request; the None default keeps direct callers
    # working. ``Request | None`` would not be injected, hence the ignore.
    request: Request = None,  # type: ignore[assignment]
) -> User:
    """
    Get authenticated user with environment-controlled behavior:
    - If REQUIRE_AUTHENTICATION=true: Enforces authentication (raises 401 if not authenticated)
    - If REQUIRE_AUTHENTICATION=false: Falls back to default user if not authenticated

    Always returns a User object for consistent typing.
    """
    # Imported here: it reaches back to the user methods.
    from cognee.modules.users.approval.access import require_approved_account, require_team

    if user is not None and not user.is_active and user.account_status is None:
        if REQUIRE_AUTHENTICATION:
            raise HTTPException(status_code=401)
        user = None

    if user is None:
        # When authentication is optional and user is None, use default user
        try:
            user = await get_default_user()
        except Exception as e:
            # Convert any get_default_user failure into a proper HTTP 500 error
            logger.error(f"Failed to create default user: {e!s}")
            raise HTTPException(
                status_code=500, detail=f"Failed to create default user: {e!s}"
            ) from e
    else:
        # FastAPI Users returns a session-bound instance without eager-loaded
        # relationships. Re-fetch so callers (including background tasks that
        # outlive the request) can access user.tenants / user.roles without
        # DetachedInstanceError.
        user = await get_signed_in_user(user.id)

    # Who the request is, for code with the request but not this dependency's
    # result: the exception middleware, which runs outside the handler's
    # context, reads it to attribute error telemetry.
    if request is not None:
        request.state.user = user
        credential = current_credential.get()
        request.state.connection_id = credential.id if credential else None

    await require_approved_account(user)
    if request is not None:
        _note_mcp(request)
        await require_team(request, user)
        await _apply_team_settings(request, user)

    # Who owns the spans this request finishes, so GET /activity/spans returns
    # a caller only their own traces.
    bind_trace_owner(user)

    return user
