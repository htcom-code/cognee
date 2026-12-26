"""How long the server log and the call log are kept.

Nothing is deleted by age until an administrator says so. What they save wins over
CALL_LOG_RETENTION_DAYS. The audit record (users/approval/history.py) is not among it.
"""

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager, suppress
from datetime import datetime, time, timedelta, timezone
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.server_log.files import (
    delete_entries_before,
    list_days_before,
    write_entries,
)
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import (
    SettingEvent,
    change_server_setting,
    read_server_setting,
)
from cognee.shared.logging_utils import get_logger

from .config import get_call_log_config
from .models import CallLog

logger = get_logger("keeping")

_NAME = "keeping"
_ROUND_SECONDS = 3600


class Keeping(BaseModel):
    """Days, None for no limit. Zero: nothing is written down any more."""

    log: int | None = Field(ge=0, le=36500)
    calls: int | None = Field(ge=0, le=36500)


def _read(stored: dict[str, Any]) -> Keeping:
    return Keeping(
        log=stored.get("log"),
        calls=stored.get("calls", get_call_log_config().call_log_retention_days),
    )


async def get_call_days() -> int | None:
    return _read((await read_server_setting(_NAME))[0]).calls


async def get_keeping(requester: User) -> dict[str, Any]:
    """Raises PermissionDeniedError if the requester is no server administrator."""
    from cognee.modules.users.approval.administrators import require_administrator

    await require_administrator(requester)
    stored, at = await read_server_setting(_NAME)
    return {
        **_read(stored).model_dump(),
        "changed_by": stored.get("changed_by"),
        "changed_at": at,
    }


def oldest_call(days: int) -> datetime:
    return datetime.now(timezone.utc) - timedelta(days=days)


def _oldest_entry(days: int) -> datetime:
    """The log goes day by day. For zero days, all there is."""
    now = datetime.now(timezone.utc)
    return datetime.combine(now - timedelta(days=days), time(), timezone.utc) if days else now


async def _delete(keeping: Keeping) -> None:
    if keeping.calls is not None:
        async with get_relational_engine().get_async_session() as session:
            await session.execute(
                delete(CallLog).where(CallLog.created_at < oldest_call(keeping.calls))
            )
            await session.commit()
    write_entries(keeping.log != 0)
    if keeping.log is not None:
        await asyncio.to_thread(delete_entries_before, _oldest_entry(keeping.log))


async def count_deleted(keeping: Keeping, requester: User) -> dict[str, int]:
    """What saving ``keeping`` would delete at once.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
    """
    from cognee.modules.users.approval.administrators import require_administrator

    await require_administrator(requester)
    calls = 0
    if keeping.calls is not None:
        async with get_relational_engine().get_async_session() as session:
            calls = await session.scalar(
                select(func.count())
                .select_from(CallLog)
                .where(CallLog.created_at < oldest_call(keeping.calls))
            )
    days = (
        set()
        if keeping.log is None
        else await asyncio.to_thread(list_days_before, _oldest_entry(keeping.log))
    )
    return {"calls": calls, "log_days": len(days)}


async def save_keeping(keeping: Keeping, requester: User) -> None:
    """Save it, and delete what is older now.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
    """
    from cognee.modules.users.approval.administrators import require_administrator

    await require_administrator(requester)
    await change_server_setting(
        _NAME,
        lambda stored: {**keeping.model_dump(), "changed_by": requester.email},
        SettingEvent("keeping_changed", requester),
    )
    await _delete(keeping)


async def _run() -> None:
    while True:
        try:
            await _delete(_read((await read_server_setting(_NAME))[0]))
        except Exception:
            logger.exception("Old log entries could not be deleted. The next round tries again.")
        await asyncio.sleep(_ROUND_SECONDS)


@asynccontextmanager
async def keeping_service() -> AsyncIterator[None]:
    """Delete what is due until the API server shuts down."""
    task = asyncio.create_task(_run())
    try:
        yield
    finally:
        task.cancel()
        with suppress(asyncio.CancelledError):
            await task
