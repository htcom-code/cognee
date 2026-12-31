"""Bringing the documents of an MCP server into a dataset.

Every sync goes through the whole list. A document is read again when it changed, or each time
where the service does not say when it did. One that is gone from the list is forgotten, but only
when the list is whole and a second look does not find it either: a list that is read page by page
can skip one while others are deleted.
"""

import asyncio
import hashlib
import json
from collections.abc import AsyncIterator, Callable, Iterator
from typing import Any

from cognee.modules.integrations.models.IntegrationCredential import IntegrationCredential
from cognee.shared.logging_utils import get_logger
from cognee.tasks.ingestion import dlt_utils
from cognee.tasks.ingestion.dlt_utils import DOCUMENT_SOURCE_ATTR, PIPELINE_SCOPE_ATTR

from .errors import McpSourceError, SignInEndedError
from .integration import SELECTION_KEY, McpIntegration
from .reading import iterate_documents, read_text
from .wish import Bring, NoMore

logger = get_logger("mcp_sync")


def _digest(address: str, bring: Bring) -> str:
    written = json.dumps([address, bring.to_json()], sort_keys=True)
    return hashlib.sha256(written.encode()).hexdigest()


async def _iterate_rows(
    integration: McpIntegration,
    credential: IntegrationCredential,
    part: str | None,
    state: dict[str, Any],
    stats: dict[str, int],
) -> AsyncIterator[dict[str, Any]]:
    """The documents that are new or changed, and then a mark for each that is gone.

    ``state`` has the documents that are stored, each with the time of its last change, and is
    written after the last row.
    """
    bring = integration.wish.bring
    way = _digest(integration.wish.address, bring)
    stored: dict[str, str | None] = dict(state.get("documents", {}))
    if state.get("way") != way:
        # Where things stand was changed, so that what is stored may be wrong.
        stored = dict.fromkeys(stored)
    kept: dict[str, str | None] = {}
    async with integration.open_account(credential) as link:
        listed = [one async for one in iterate_documents(link, bring, part)]
        for one in listed:
            stats["scanned"] += 1
            if one.changed_at is not None and stored.get(one.id) == one.changed_at:
                kept[one.id] = one.changed_at
                stats["skipped"] += 1
                # Told apart from a document without a text.
                stats["skipped_unchanged"] = stats.get("skipped_unchanged", 0) + 1
                continue
            try:
                text = await read_text(link, bring, one.id)
            except SignInEndedError:
                raise
            except McpSourceError as error:
                if error.error_code != "tool_fails":
                    raise
                logger.warning("A document of %s was not read: %s", integration.provider, error)
                text = None
            if text is None:
                # It keeps what is stored. One without a text that was never stored is empty.
                if one.id in stored:
                    kept[one.id] = None
                    stats["failed"] += 1
                    stats["failed_read"] += 1
                else:
                    stats["skipped"] += 1
                continue
            if not text.strip():
                # Empty now. It is gone as far as the dataset is concerned.
                stats["skipped"] += 1
                if one.id in stored:
                    yield {"id": one.id, "_deleted": True}
                    stats["deleted"] += 1
                    del stored[one.id]
                continue
            yield {
                "id": one.id,
                "title": one.title,
                "content": text,
                "url": "",
                "_deleted": False,
            }
            kept[one.id] = one.changed_at
            stats["synced"] += 1
        gone = stored.keys() - {one.id for one in listed}
        if gone and isinstance(bring.list.more, NoMore):
            kept |= {id_: stored[id_] for id_ in gone}
        elif gone:
            again = {one.id async for one in iterate_documents(link, bring, part)}
            for id_ in sorted(gone):
                if id_ in again:
                    kept[id_] = stored[id_]
                else:
                    yield {"id": id_, "_deleted": True}
                    stats["deleted"] += 1
    state.update(way=way, documents=kept)


def _from_loop(rows: AsyncIterator[Any], loop: asyncio.AbstractEventLoop) -> Iterator[Any]:
    """dlt takes the rows in a thread of its own, and the connection belongs to the loop."""

    def wait(coroutine) -> Any:
        return asyncio.run_coroutine_threadsafe(coroutine, loop).result()

    end = object()

    async def take() -> Any:
        return await anext(rows, end)

    try:
        while (row := wait(take())) is not end:
            yield row
    finally:
        wait(rows.aclose())


def mcp_source(
    *,
    integration: McpIntegration,
    credential: IntegrationCredential,
    part: str | None,
    resource_name: str,
    check_active: Callable[[], None],
):
    """A ``dlt`` resource with one row for each document. Call it on the loop of the server."""
    import dlt

    loop = asyncio.get_running_loop()
    stats: dict[str, int] = {}

    @dlt.resource(
        name=resource_name,
        primary_key="id",
        write_disposition="merge",
        columns={"_deleted": {"data_type": "bool", "hard_delete": True}},
    )
    def mcp_documents():
        stats.update(scanned=0, skipped=0, synced=0, deleted=0, failed=0, failed_read=0)
        rows = _iterate_rows(integration, credential, part, dlt.current.resource_state(), stats)
        yield from dlt_utils.guarded_rows(_from_loop(rows, loop), check_active)

    resource = mcp_documents()
    setattr(resource, DOCUMENT_SOURCE_ATTR, integration.provider)
    setattr(resource, PIPELINE_SCOPE_ATTR, resource_name)
    resource.cognee_sync_stats = stats
    return resource


async def _open_to_team(credential: IntegrationCredential, dataset_name: str) -> None:
    """All of a team read what its account brings."""
    from cognee.modules.data.methods import create_authorized_dataset
    from cognee.modules.integrations.ingestion import get_owner
    from cognee.modules.users.permissions.methods import get_tenant, give_permission_on_dataset

    dataset = await create_authorized_dataset(dataset_name, await get_owner(credential))
    team = await get_tenant(credential.workspace_id)
    await give_permission_on_dataset(team, dataset.id, "read")


def _chosen(bring: Bring, credential: IntegrationCredential) -> list[str] | None:
    """The parts that somebody chose, or None for everything."""
    return (credential.provider_metadata or {}).get(SELECTION_KEY) if bring.pick else None


async def sync_mcp_source(integration: McpIntegration, credential: IntegrationCredential) -> None:
    from cognee.modules.integrations import ingestion

    provider, bring = integration.provider, integration.wish.bring
    if _chosen(bring, credential) == [] and credential.last_synced_at is None:
        # Just connected. To record a sync now would say that something was brought.
        return

    async def sync(
        credential: IntegrationCredential, counts: dict[str, int]
    ) -> tuple[str, dict[str, int]]:
        name = integration.dataset_name(credential)
        chosen = _chosen(bring, credential)
        if chosen == []:
            await ingestion.retire_resources(provider, credential, name, set())
            return "ok", counts
        if credential.workspace_id is not None:
            await _open_to_team(credential, name)

        def make_source(scope: str, resource_name: str, check_active: Callable[[], None]):
            return mcp_source(
                integration=integration,
                credential=credential,
                part=scope or None,
                resource_name=resource_name,
                check_active=check_active,
            )

        retained = await ingestion.sync_scopes(
            provider,
            credential,
            counts,
            scopes=[""] if chosen is None else list(chosen),
            dataset_name=name,
            make_source=make_source,
        )
        if not ingestion.retirement_blocked(counts):
            await ingestion.retire_resources(provider, credential, name, retained)
        return ("degraded" if counts["failed"] else "ok"), counts

    await ingestion.run_sync(provider, credential, sync)
