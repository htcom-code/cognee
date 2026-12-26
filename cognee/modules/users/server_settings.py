"""What server administrators set in the web UI. It wins over the environment."""

from collections.abc import Callable
from datetime import datetime
from typing import Any

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import ServerSetting


async def read_server_setting(name: str) -> tuple[dict[str, Any], datetime | None]:
    """The value and when it was saved. Empty and None while nobody has set it."""
    async with get_relational_engine().get_async_session() as session:
        stored = await session.get(ServerSetting, name)
    return (stored.value, stored.updated_at) if stored else ({}, None)


async def change_server_setting(
    name: str, change: Callable[[dict[str, Any]], dict[str, Any]]
) -> None:
    """Replace the value with what ``change`` makes of it. The caller checks who may."""
    async with get_relational_engine().get_async_session() as session:
        stored = await session.get(ServerSetting, name, with_for_update=True)
        if stored is None:
            session.add(ServerSetting(name=name, value=change({})))
        else:
            stored.value = change(dict(stored.value))
        await session.commit()
