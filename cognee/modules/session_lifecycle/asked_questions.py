"""The questions just answered from one dataset, for a page that asks for them all the time."""

import asyncio
from datetime import datetime, timezone
from typing import Any

from sqlalchemy import and_, or_, select

from cognee.infrastructure.databases.cache.cache_db_interface import qa_entry_time
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.infrastructure.session.get_session_manager import get_session_manager
from cognee.modules.data.models import Dataset
from cognee.modules.graph.methods.name_things import name_things
from cognee.modules.users.methods import get_visible_user_ids
from cognee.modules.users.models import User

from .conversations import is_search_session, make_conversation_id
from .metrics import DEFAULT_SESSION_ID
from .models import SessionRecord


async def _list_used_since(user: User, dataset: Dataset, after: datetime) -> list[tuple]:
    """Whose sessions about the dataset were used, by the rule of ``list_sessions_for_datasets``."""
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(SessionRecord.user_id, SessionRecord.session_id).where(
                SessionRecord.user_id.in_(await get_visible_user_ids(user.id)),
                SessionRecord.last_activity_at >= after,
                or_(
                    SessionRecord.dataset_id == dataset.id,
                    and_(
                        SessionRecord.dataset_id.is_(None),
                        SessionRecord.session_id == f"{DEFAULT_SESSION_ID}_{dataset.id}",
                    ),
                ),
            )
        )
        return [tuple(row) for row in rows]


async def list_asked_questions(
    user: User, dataset: Dataset, after: datetime | None
) -> dict[str, Any]:
    """What the user and their agents asked the dataset after ``after``, the oldest first.

    ``now`` is where to go on: the time of the last turn that was read, and not that of the
    clock, because a turn has the time of its answer and can be read only a little later. While
    nobody asks this takes no more than a look for sessions used since, and only what was asked
    outside the search page is looked up in the graph.

    A turn from outside the search page counts when it tells what it was answered from. An agent
    also keeps what was said to it, which nobody asked the dataset. A session belongs to the
    first dataset that it was used with.
    """
    clock = datetime.now(timezone.utc)
    if after is None:
        return {"questions": [], "now": clock}
    after = after.replace(tzinfo=timezone.utc) if after.tzinfo is None else after
    after = after.astimezone(timezone.utc)
    manager = get_session_manager()
    if not manager.is_available:
        return {"questions": [], "now": after}

    sessions = await _list_used_since(user, dataset, after)
    kept = await asyncio.gather(
        *(
            manager.get_session(user_id=str(owner), session_id=session_id, since=after)
            for owner, session_id in sessions
        )
    )
    # A program may give a turn a time of its own. One from the future waits until then.
    turns = sorted(
        (
            (at, owner, session_id, entry)
            for (owner, session_id), entries in zip(sessions, kept)
            for entry in entries
            if after < (at := qa_entry_time(entry)) <= clock
        ),
        key=lambda turn: turn[0],
    )
    asked = []
    for at, owner, session_id, entry in turns:
        on_page = is_search_session(session_id)
        used = (entry.used_graph_element_ids or {}).get("node_ids") or []
        if not entry.question or not (on_page or used):
            continue
        # The answer of the search page is kept first, and what it was found in right after.
        known = entry.found.things if entry.found else None
        asked.append(
            {
                "id": entry.qa_id,
                "question": entry.question,
                "at": at,
                "talk_id": make_conversation_id(user, session_id)
                if on_page and owner == user.id
                else None,
                "thing_ids": used if known is None else [thing.id for thing in known],
                "sure": known is not None,
            }
        )
    unsure = [id_ for one in asked if not one["sure"] for id_ in one["thing_ids"]]
    things = {thing["id"] for thing in await name_things(dataset, unsure)}
    for one in asked:
        if not one.pop("sure"):
            one["thing_ids"] = [id_ for id_ in one["thing_ids"] if id_ in things]
    return {"questions": asked, "now": turns[-1][0] if turns else after}
