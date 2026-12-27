"""Making a backup.

All parts have to be of one moment, though they are in several places. For the time of the
backup, up to the push:

* No dataset is built or changed. ``start_backup`` takes the locks of all datasets, which
  every pipeline run, update and deletion takes too, and starts only if all are free. So a
  backup never waits for a build, and what is asked for meanwhile waits for the backup.
* The database is read in one snapshot.

The locks are of this process. Another one that writes to the same databases (a script with
the SDK) is only noticed when it has a pipeline run open as the backup starts, by the file
that such a run holds; what it begins afterwards can tear the backup. What takes no lock of a
dataset goes on as well: conversations, ratings, accounts. In the database those are of one
moment, but a rating can be in the graph and not yet there.
"""

import asyncio
import errno
from collections.abc import Callable
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from filelock import FileLock, Timeout
from sqlalchemy import select, text, update

from cognee.infrastructure.background_tasks import start_detached_background_task
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.infrastructure.locks import try_hold_every_dataset
from cognee.modules.pipelines.methods import get_unterminated_pipeline_runs
from cognee.modules.pipelines.run_ownership import has_live_writer
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.approval.history import record_event
from cognee.modules.users.models import User
from cognee.shared.logging_utils import get_logger

from .contents import write_contents
from .database import write_database
from .errors import BackupConflictError
from .models import Backup
from .places import get_backup_root, get_database_file, get_repository, require_supported
from .remote import describe_remote, get_remote
from .repository import commit_all, prepare_repository, push

logger = get_logger("backup")


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _take_turn() -> FileLock | None:
    """The one backup that may run has it. The system frees it when the process dies."""
    get_backup_root().mkdir(mode=0o700, parents=True, exist_ok=True)
    turn = FileLock(get_backup_root() / "running.lock", thread_local=False)
    try:
        turn.acquire(timeout=0)
    except Timeout:
        return None
    return turn


async def _change(backup_id: UUID, **values) -> None:
    async with get_relational_engine().get_async_session() as session:
        await session.execute(update(Backup).where(Backup.id == backup_id).values(**values))
        await session.commit()


async def _close_interrupted() -> None:
    """Whoever has the turn knows that no other backup runs, whatever the rows say."""
    async with get_relational_engine().get_async_session() as session:
        await session.execute(
            update(Backup)
            .where(Backup.state == "running")
            .values(state="failed", problem="interrupted", finished_at=_now())
        )
        await session.commit()


async def close_interrupted_backups() -> None:
    """At the start of the server: a backup whose process is gone did not succeed."""
    async with get_relational_engine().get_async_session() as session:
        if await session.scalar(select(Backup.id).where(Backup.state == "running")) is None:
            return
    turn = _take_turn()
    if turn is not None:
        try:
            await _close_interrupted()
        finally:
            turn.release()


async def _hold_datasets() -> Callable[[], None]:
    """Raises BackupConflictError while a dataset is in use or a run waits for its turn."""
    release = try_hold_every_dataset()
    if release is not None:
        try:
            runs = await get_unterminated_pipeline_runs()
            if not await asyncio.to_thread(lambda: any(map(has_live_writer, runs))):
                return release
        except BaseException:
            release()
            raise
        release()
    raise BackupConflictError(
        "dataset_busy",
        "A dataset is being built or changed. Start the backup when that has ended.",
    )


async def start_backup(requester: User) -> dict[str, Any]:
    """Start one in the background and give its row.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        BackupConflictError: If another one runs, a dataset is in use, or this server cannot
            be backed up.
    """
    await require_administrator(requester)
    await require_supported()
    turn = _take_turn()
    if turn is None:
        raise BackupConflictError("backup_running", "Another backup is running.")
    try:
        release = await _hold_datasets()
        try:
            await _close_interrupted()
            backup = Backup(started_by=requester.email, state="running")
            async with get_relational_engine().get_async_session() as session:
                session.add(backup)
                record_event(session, "backup_started", actor=requester)
                await session.commit()
        except BaseException:
            release()
            raise
    except BaseException:
        turn.release()
        raise
    start_detached_background_task(_run(backup.id, turn, release))
    return _describe(backup)


async def _get_revision() -> str:
    async with get_relational_engine().get_async_session() as session:
        return await session.scalar(text("SELECT version_num FROM alembic_version"))


async def _make(backup_id: UUID) -> dict[str, Any]:
    repository = get_repository()
    await prepare_repository(repository)
    counts = vars(await write_contents(repository))
    commit = await commit_all(repository, f"Backup {backup_id}")
    about = {"backup_id": str(backup_id), "commit": commit, "counts": counts}
    size = await write_database(get_database_file(backup_id), await _get_revision(), about)
    return {**counts, "commit": commit, "size_bytes": size}


async def _run(backup_id: UUID, turn: FileLock, release: Callable[[], None]) -> None:
    try:
        try:
            result = {"state": "done", **await _make(backup_id)}
        except Exception as error:
            logger.exception("Backup %s failed", backup_id)
            is_full = isinstance(error, OSError) and error.errno in (errno.ENOSPC, errno.EDQUOT)
            result = {"state": "failed", "problem": "no_space" if is_full else "failed"}
        finally:
            release()
        await _change(backup_id, finished_at=_now(), **result)
        if result["state"] == "done":
            await _push(backup_id)
    except Exception:
        logger.exception("The end of backup %s could not be recorded", backup_id)
    finally:
        turn.release()


async def _push(backup_id: UUID) -> None:
    """A backup is good without it, so what goes wrong here is only written down."""
    try:
        remote = await get_remote()
        if remote is None:
            return
        problem = await push(get_repository(), *remote)
    except Exception:
        logger.exception("Backup %s could not be pushed", backup_id)
        problem = "failed"
    if problem:
        logger.warning("Backup %s was not pushed: %s", backup_id, problem)
    await _change(
        backup_id,
        push_state="failed" if problem else "done",
        pushed_at=_now(),
        push_problem=problem,
    )


def _describe(backup: Backup) -> dict[str, Any]:
    return {
        **{
            name: getattr(backup, name)
            for name in (
                "id",
                "started_at",
                "finished_at",
                "state",
                "problem",
                "size_bytes",
                "documents",
                "missing_documents",
                "things",
                "relations",
                "commit",
            )
        },
        "by": backup.started_by,
        "push": {
            "state": backup.push_state,
            "at": backup.pushed_at,
            "problem": backup.push_problem,
        }
        if backup.push_state
        else None,
    }


async def list_backups(requester: User) -> dict[str, Any]:
    """All of them, the newest first, and where they are pushed to.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
    """
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        rows = await session.scalars(
            select(Backup).order_by(Backup.started_at.desc(), Backup.id.desc())
        )
        backups = [_describe(row) for row in rows]
    return {
        "backups": backups,
        "last_push": next((one["push"] for one in backups if one["push"]), None),
        **await describe_remote(),
    }
