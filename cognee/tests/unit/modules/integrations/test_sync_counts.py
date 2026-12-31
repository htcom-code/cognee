"""What a sync did to the documents of a connection, read from the real tables."""

from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
import pytest_asyncio

from cognee.modules.data.models import Data, Dataset
from cognee.modules.integrations import ingestion, sync_counts
from cognee.modules.integrations.sync_counts import compare_documents, read_documents
from cognee.modules.integrations.sync_progress import SyncProgressReporter


@pytest_asyncio.fixture
async def connection(database, monkeypatch):
    """A connection of Harbor Files, whose dataset is "files", and ``keep(...)`` for documents."""
    async with database.engine.begin() as raw:
        for table in (Dataset, Data):
            await raw.run_sync(table.__table__.create)
    monkeypatch.setattr(sync_counts, "get_relational_engine", lambda: database)
    monkeypatch.setitem(
        sync_counts.supported_integrations,
        "harbor_files",
        SimpleNamespace(dataset_name=lambda _: "files"),
    )
    person, somebody_else = uuid4(), uuid4()
    mine, theirs = uuid4(), uuid4()
    async with database.get_async_session() as session:
        session.add(Dataset(id=mine, name="files", owner_id=person))
        session.add(Dataset(id=theirs, name="files", owner_id=somebody_else))
        await session.commit()

    async def keep(content, external_id, source="harbor_files", dataset=mine):
        row = Data(
            id=uuid4(),
            dataset_id=dataset,
            content_hash=content,
            system_metadata={"source": source, "table_name": "t", "external_id": external_id},
        )
        async with database.get_async_session() as session:
            session.add(row)
            await session.commit()
        return row

    async def forget(row):
        async with database.get_async_session() as session:
            await session.delete(row)
            await session.commit()

    credential = SimpleNamespace(
        id=uuid4(),
        provider="harbor_files",
        provider_account_id="a",
        user_id=person,
        workspace_id=None,
    )
    return SimpleNamespace(credential=credential, keep=keep, forget=forget, theirs=theirs)


@pytest.mark.asyncio
async def test_documents_are_compared(connection):
    keep = connection.keep
    await keep("a", "same")
    changes, goes = await keep("a", "changes"), await keep("a", "goes")
    # A note somebody put into the dataset, and what another person has.
    await keep("a", "note", source="upload")
    await keep("a", "theirs", dataset=connection.theirs)
    before = await read_documents(connection.credential)
    assert len(before) == 3

    # A changed document is a new row, and the old one goes.
    await connection.forget(changes)
    await keep("b", "changes")
    await connection.forget(goes)
    await keep("a", "new")
    after = await read_documents(connection.credential)
    assert compare_documents(before, after) == {"changed": 2, "same": 1, "gone": 1}


@pytest.mark.asyncio
async def test_what_cannot_be_read_is_not_counted(connection):
    connection.credential.provider = "nothing"
    assert await read_documents(connection.credential) is None
    assert compare_documents(None, {}) == compare_documents({}, None) == {}


@pytest.mark.asyncio
@pytest.mark.parametrize("fails", [False, True])
async def test_a_sync_records_them(connection, monkeypatch, fails):
    monkeypatch.setattr(sync_counts, "read_documents", read_documents)
    monkeypatch.setattr(SyncProgressReporter, "_publish", AsyncMock())
    monkeypatch.setattr(ingestion, "require_active_credential", AsyncMock(side_effect=lambda x: x))
    record = AsyncMock()
    monkeypatch.setattr("cognee.modules.integrations.credentials.record_sync_result", record)
    await connection.keep("a", "same")

    async def sync(_, counts):
        await connection.keep("a", "new")
        if fails:
            raise RuntimeError("no answer")
        return "ok", counts

    run = ingestion.run_sync("harbor_files", connection.credential, sync)
    if fails:
        with pytest.raises(RuntimeError):
            await run
    else:
        await run
    counts = record.await_args.kwargs["counts"]
    assert (counts["changed"], counts["same"], counts["gone"]) == (1, 1, 0)
    assert counts["failed"] == int(fails)
