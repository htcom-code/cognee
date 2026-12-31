"""What a sync did to the documents of a connection.

Each connector counts what it read in its own units, and few count what stayed the same or went.
So the documents of the connection are compared as they were before and after the sync.
"""

from typing import Any
from uuid import UUID

from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.models import Data, Dataset
from cognee.modules.integrations.registry import supported_integrations
from cognee.shared.logging_utils import get_logger

logger = get_logger("sync_counts")

# Where the documents do not carry the provider as their source.
_SOURCE_TAGS = {"github": "code_repo"}

# What is stored of each document: its versions, by what stays the same when it changes.
Documents = dict[Any, set[tuple[UUID, str | None]]]


async def read_documents(credential: Any) -> Documents | None:
    """The stored documents that came through this connection.

    None when they cannot be read: that is logged, and the sync goes on without counts.
    """
    try:
        provider = credential.provider
        name = supported_integrations[provider].dataset_name(credential)
        field = Data.system_metadata
        statement = (
            select(
                Data.id,
                Data.content_hash,
                field["table_name"].as_string(),
                field["external_id"].as_string(),
            )
            .join(Dataset, Data.dataset_id == Dataset.id)
            .where(
                Dataset.name == name,
                Dataset.owner_id == credential.user_id,
                field["source"].as_string() == _SOURCE_TAGS.get(provider, provider),
            )
        )
        documents: Documents = {}
        async with get_relational_engine().get_async_session() as session:
            # As a stream, so that a big dataset does not hold the event loop.
            async for data_id, content_hash, table, external_id in await session.stream(statement):
                key = (table, external_id) if external_id else data_id
                documents.setdefault(key, set()).add((data_id, content_hash))
        return documents
    except Exception:
        logger.exception("Could not read the documents of a connection to count them")
        return None


def compare_documents(before: Documents | None, after: Documents | None) -> dict[str, int]:
    """How many are new or ``changed``, the ``same``, and ``gone``. Empty when it is not known."""
    if before is None or after is None:
        return {}
    same = sum(before.get(key) == versions for key, versions in after.items())
    return {
        "changed": len(after) - same,
        "same": same,
        "gone": len(before.keys() - after.keys()),
    }
