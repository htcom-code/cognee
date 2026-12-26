"""Which ways of connecting this server offers, set by its administrators."""

from typing import Literal

from fastapi import status
from pydantic import BaseModel

from cognee.exceptions import CogneeApiError
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import (
    SettingEvent,
    change_server_setting,
    read_server_setting,
)

_NAME = "connection_methods"

Method = Literal["browser", "key"]


class MethodSettings(BaseModel):
    on: bool = True
    needs_approval: bool = False


class ConnectionMethods(BaseModel):
    browser: MethodSettings = MethodSettings()
    key: MethodSettings = MethodSettings()


class MethodRefusedError(CogneeApiError):
    """The administrators switched this way off, or want to be asked first."""

    def __init__(self, method: Method, settings: MethodSettings):
        what = "API keys" if method == "key" else "Browser sign-in for AI tools"
        super().__init__(
            message=f"{what} need the approval of a server administrator. Ask in the web UI."
            if settings.on
            else f"{what} are switched off on this server.",
            name="MethodRefusedError",
            status_code=status.HTTP_403_FORBIDDEN,
            log_level="INFO",
        )


async def get_connection_methods() -> ConnectionMethods:
    stored, _ = await read_server_setting(_NAME)
    return ConnectionMethods.model_validate(stored)


async def require_method(method: Method) -> None:
    """Refuse to make a connection without a request.

    Raises:
        MethodRefusedError: The method is off, or needs an approval.
    """
    settings: MethodSettings = getattr(await get_connection_methods(), method)
    if not settings.on or settings.needs_approval:
        raise MethodRefusedError(method, settings)


async def set_connection_method(method: Method, settings: MethodSettings, requester: User) -> None:
    """Counts for new connections. Those there are stay as they are.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
    """
    await require_administrator(requester)
    await change_server_setting(
        _NAME,
        lambda stored: {**stored, method: settings.model_dump()},
        SettingEvent("connection_method_changed", requester),
    )
