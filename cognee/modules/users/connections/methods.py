"""Which ways of connecting this server offers, set by its administrators."""

from typing import Literal

from fastapi import status
from pydantic import BaseModel

from cognee.exceptions import CogneeApiError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.models import ServerSetting, User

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
    async with get_relational_engine().get_async_session() as session:
        stored = await session.get(ServerSetting, _NAME)
    return ConnectionMethods.model_validate(stored.value if stored else {})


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
    async with get_relational_engine().get_async_session() as session:
        stored = await session.get(ServerSetting, _NAME, with_for_update=True)
        value = {**(stored.value if stored else {}), method: settings.model_dump()}
        if stored is None:
            session.add(ServerSetting(name=_NAME, value=value))
        else:
            stored.value = value
        await session.commit()
