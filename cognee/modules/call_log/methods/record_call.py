import hashlib
import time
from datetime import datetime, timedelta, timezone
from uuid import UUID

from sqlalchemy import delete, select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.models import Role, Tenant, User
from cognee.modules.users.system_accounts.kind import shown_name_column
from cognee.shared.logging_utils import get_logger

from ..config import get_call_log_config
from ..models import CallLog

logger = get_logger("call_log")

_PURGE_INTERVAL_SECONDS = 3600
_last_purge: float | None = None


async def _name_of(session, principal_id: UUID) -> str | None:
    for column, key in (
        (shown_name_column(), User.id),
        (Tenant.name, Tenant.id),
        (Role.name, Role.id),
    ):
        if name := await session.scalar(select(column).where(key == principal_id)):
            return name
    return None


async def _purge_expired(session) -> None:
    """Delete rows older than CALL_LOG_RETENTION_DAYS, at most once an hour per process."""
    global _last_purge
    days = get_call_log_config().call_log_retention_days
    now = time.monotonic()
    if days is None or (_last_purge is not None and now - _last_purge < _PURGE_INTERVAL_SECONDS):
        return
    _last_purge = now
    oldest = datetime.now(timezone.utc) - timedelta(days=days)
    await session.execute(delete(CallLog).where(CallLog.created_at < oldest))


async def record_call(
    *,
    user_id: UUID,
    tenant_id: UUID | None,
    source: str,
    action: str,
    success: bool,
    duration_ms: int,
    tool: str | None = None,
    dataset_ids: list[UUID] | None = None,
    target: str | None = None,
    target_id: UUID | None = None,
    call_id: str | None = None,
    connection_id: UUID | None = None,
) -> None:
    """Write one row. A failure is logged and goes no further: the call itself is done.

    Requests with the same ``call_id`` that did the same to the same target share one row.
    Anything that differs or was refused has its own, so a repeated ``call_id`` hides nothing.
    """
    try:
        datasets = [str(dataset_id) for dataset_id in dataset_ids or []]
        async with get_relational_engine().get_async_session() as session:
            merge_key = None
            if call_id and success:
                same = (user_id, call_id, source, action, target_id, *sorted(datasets))
                merge_key = hashlib.sha256(repr(same).encode()).hexdigest()
                row = await session.scalar(select(CallLog).where(CallLog.merge_key == merge_key))
                if row is not None:
                    row.duration_ms += duration_ms
                    await session.commit()
                    return
            if target is None and target_id is not None:
                target = await _name_of(session, target_id)
            session.add(
                CallLog(
                    user_id=user_id,
                    connection_id=connection_id,
                    tenant_id=tenant_id,
                    source=source,
                    action=action,
                    tool=tool,
                    dataset_ids=datasets,
                    target=target,
                    success=success,
                    duration_ms=duration_ms,
                    merge_key=merge_key,
                )
            )
            await _purge_expired(session)
            await session.commit()
    except Exception as error:  # noqa: BLE001
        logger.warning("A call was not written to the call log: %s", type(error).__name__)
