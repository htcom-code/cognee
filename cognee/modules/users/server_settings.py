"""What server administrators set in the web UI. It wins over the environment."""

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import ServerSetting, User


@dataclass(frozen=True)
class SettingEvent:
    """How the history names a change (``approval/history.py``)."""

    action: str
    actor: User
    # Which part was changed, where the action does not say it.
    subject: str | None = None
    # The key in the value that was changed, when the names of what is in it are enough.
    part: str | None = None
    # What to call the ids that are in the value.
    names: dict[str, str] = field(default_factory=dict)


async def read_server_setting(name: str) -> tuple[dict[str, Any], datetime | None]:
    """The value and when it was saved. Empty and None while nobody has set it."""
    async with get_relational_engine().get_async_session() as session:
        stored = await session.get(ServerSetting, name)
    return (stored.value, stored.updated_at) if stored else ({}, None)


async def change_server_setting(
    name: str, change: Callable[[dict[str, Any]], dict[str, Any]], event: SettingEvent
) -> None:
    """Replace the value with what ``change`` makes of it. The caller checks who may."""
    from cognee.modules.users.approval.history import record_setting

    async with get_relational_engine().get_async_session() as session:
        stored = await session.get(ServerSetting, name, with_for_update=True)
        before = dict(stored.value) if stored else {}
        after = change(dict(before))
        if stored is None:
            session.add(ServerSetting(name=name, value=after))
        else:
            stored.value = after
        if event.part:
            before, after = before.get(event.part, {}), after.get(event.part, {})
        record_setting(session, event, before, after)
        await session.commit()
