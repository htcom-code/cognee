"""Services that administrators took off the data sources page.

Hiding is not stopping: accounts that are connected go on, and only nobody adds one. Which ones
are hidden is loaded with the apps (``load_source_apps``), before each request.
"""

from uuid import UUID

from fastapi import status

from cognee.exceptions import CogneeValidationError
from cognee.modules.integrations.credentials import (
    REVOKED_BY_PROVIDER,
    STATUS_ACTIVE,
    list_credentials_of_user,
)
from cognee.modules.integrations.source_apps import get_service
from cognee.modules.integrations.source_requests import accept_requests
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import (
    SettingEvent,
    change_server_setting,
    read_server_setting,
)

_SETTING = "hidden_services"
_hidden: set[str] = set()


class ServiceHiddenError(CogneeValidationError):
    error_code = "hidden"

    def __init__(self):
        super().__init__(
            message="An administrator has hidden this service, so no account can be added.",
            name="ServiceHiddenError",
            status_code=status.HTTP_409_CONFLICT,
            log=False,
        )


async def load_hidden_services() -> None:
    stored, _ = await read_server_setting(_SETTING)
    _hidden.clear()
    _hidden.update(stored)


def is_hidden(service: str) -> bool:
    return service in _hidden


async def set_hidden(service: str, hidden: bool, requester: User) -> None:
    """Take a service off the page, or put it back. Then those who waited for it are answered.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        EntityNotFoundError: If there is no such service.
    """
    await require_administrator(requester)
    integration = get_service(service)

    def change(stored: dict[str, bool]) -> dict[str, bool]:
        others = {one: True for one in stored if one != service}
        return {**others, service: True} if hidden else others

    await change_server_setting(
        _SETTING,
        change,
        SettingEvent(
            "source_hidden" if hidden else "source_shown",
            requester,
            subject=integration.display_name,
        ),
    )
    await load_hidden_services()
    if not hidden and integration.is_ready():
        await accept_requests([service], requester)


async def require_connectable(service: str, user_id: UUID, account_id: str | None = None) -> None:
    """Of a hidden service only an account that is there can be signed in to again.

    It is there while it is connected, or when the service ended it. ``account_id`` is the one
    that signed in, once that is known.

    Raises:
        ServiceHiddenError: If it would be a new account.
    """
    if not is_hidden(service):
        return
    for one in await list_credentials_of_user(user_id, [service]):
        is_there = one.status == STATUS_ACTIVE or one.revoked_by == REVOKED_BY_PROVIDER
        if is_there and account_id in (None, one.provider_account_id):
            return
    raise ServiceHiddenError()
