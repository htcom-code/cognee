import asyncio
from datetime import datetime, timezone
from typing import Any, Literal, get_args
from uuid import UUID

from cognee.exceptions import CogneeValidationError
from cognee.modules.users.models import User

from .contents import take_out_contents
from .files import read_entries

# The worst first.
Level = Literal["error", "warning", "info", "debug"]


def _as_utc(moment: datetime) -> datetime:
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def _read_cursor(after: str) -> tuple[datetime, int]:
    moment, _, times = after.partition("/")
    try:
        return datetime.fromisoformat(moment), int(times)
    except ValueError as error:
        raise CogneeValidationError(
            message="There is no such line.", name="InvalidLineError", status_code=400
        ) from error


def _read_call_id(text: str) -> str | None:
    try:
        return str(UUID(text))
    except ValueError:
        return None


def _find(
    since: datetime,
    until: datetime,
    level: Level,
    text: str,
    last: tuple[datetime, int] | None,
    limit: int,
) -> dict[str, Any]:
    levels = get_args(Level)
    wanted = levels[: levels.index(level) + 1]
    looked_for = text.lower()
    call_id = _read_call_id(text)
    rows: list[dict[str, Any]] = []
    for entry in read_entries(since, until):
        its_level = "error" if entry.level == "CRITICAL" else entry.level.lower()
        if its_level not in wanted or (last is not None and entry.key >= last):
            continue
        shown, cut = take_out_contents(entry.text)
        # Looked for in what is shown: a match in what was cut would tell what it was.
        if looked_for not in shown.lower() and (call_id is None or entry.call_id != call_id):
            continue
        if len(rows) == limit:
            return {"rows": rows, "has_more": True}
        at, times = entry.key
        rows.append(
            {
                "id": f"{at.isoformat()}/{times}",
                "at": at,
                "level": its_level,
                "source": entry.source,
                "text": shown,
                "cut": cut,
            }
        )
    return {"rows": rows, "has_more": False}


async def get_lines(
    requester: User,
    *,
    since: datetime,
    until: datetime,
    level: Level,
    text: str,
    after: str | None,
    limit: int,
) -> dict[str, Any]:
    """The entries of that time from ``level`` up, the newest first.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
    """
    from cognee.modules.users.approval.administrators import require_administrator

    await require_administrator(requester)
    last = _read_cursor(after) if after else None
    return await asyncio.to_thread(_find, _as_utc(since), _as_utc(until), level, text, last, limit)
