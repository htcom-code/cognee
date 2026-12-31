"""The documents of a dataset as people see them: by name, page by page, and one to read."""

import re
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Any
from urllib.parse import unquote, urlparse
from uuid import UUID

from sqlalchemy import and_, func, or_, select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.infrastructure.files.utils.open_data_file import open_data_file
from cognee.infrastructure.utils.run_async import run_async
from cognee.modules.data.models import Data
from cognee.shared.pipeline_names import COGNIFY_PIPELINE_NAME

from .get_dataset_data import count_dataset_data, get_dataset_data, pending_data_condition
from .resolve_data_id import resolve_data_id

# How much of a text a page shows. It says so when there is more, and offers the original.
SHOWN_CHARACTERS = 200_000

# Of these the original is what a person reads. Of the others it is what cognee took out of them.
_TEXT_ENDINGS = frozenset({".txt", ".md", ".csv", ".json"})

# The name that ``save_data_to_file`` gives to a text that came without a file.
_PASTED_NAME = re.compile(r"text_[0-9a-f]{32}\.txt")

# The name that an update stores the new file under. The document's own is in ``Data.name``.
_STAGED_NAME = re.compile(r"staged_original_[0-9a-f]+(\.[^.]+)?")


@dataclass(frozen=True)
class ReadText:
    text: str | None
    extracted: bool
    cut: bool


def _stored_name(data: Data) -> str:
    stored = PurePosixPath(unquote(urlparse(data.original_data_location or "").path)).name
    staged = _STAGED_NAME.fullmatch(stored)
    return f"{data.name}{staged[1] or ''}" if staged else stored


def document_kind(data: Data) -> str:
    """``repository``, ``text`` for what was added without a file, or ``file``."""
    from cognee.tasks.code_graph.code_repo import is_code_repo_sourced

    if is_code_repo_sourced(data):
        return "repository"
    return "text" if _PASTED_NAME.fullmatch(_stored_name(data)) else "file"


def original_file_name(data: Data) -> str | None:
    """The name of the file as it was added; None for what was not added as a file."""
    if document_kind(data) != "file":
        return None
    return _stored_name(data) or None


def document_name(data: Data) -> str:
    # A repository of code that was given no label has one that begins with how it is stored.
    label = (data.label or "").removeprefix("code_repo:")
    return original_file_name(data) or label or data.name


def describe_document(data: Data, dataset_id: UUID) -> dict[str, Any]:
    from cognee.modules.pipelines.models.DataItemStatus import is_item_stamped

    return {
        "id": str(data.id),
        "name": document_name(data),
        "kind": document_kind(data),
        "bytes": data.data_size,
        "added_at": data.created_at,
        "ready": is_item_stamped(data, COGNIFY_PIPELINE_NAME, dataset_id),
    }


async def find_documents(
    dataset_id: UUID, *, find: str = "", after: Data | None = None, limit: int
) -> tuple[list[Data], bool]:
    """A page of documents, the newest first, and whether more follow ``after``."""
    query = select(Data).where(Data.dataset_id == dataset_id)
    if word := find.strip():
        query = query.where(
            or_(
                *(
                    column.icontains(word, autoescape=True)
                    for column in (Data.name, Data.label, Data.original_extension)
                )
            )
        )
    if after is not None and after.created_at is None:
        query = query.where(Data.created_at.is_(None), Data.id > after.id)
    elif after is not None:
        query = query.where(
            or_(
                Data.created_at < after.created_at,
                and_(Data.created_at == after.created_at, Data.id > after.id),
                Data.created_at.is_(None),
            )
        )
    async with get_relational_engine().get_async_session() as session:
        rows = await session.scalars(
            query.order_by(Data.created_at.desc().nullslast(), Data.id).limit(limit + 1)
        )
        found = list(rows)
    return found[:limit], len(found) > limit


async def get_document(dataset_id: UUID, data_id: UUID) -> Data | None:
    """One document of the dataset, by any id it ever had."""
    known = await resolve_data_id(dataset_id, data_id)
    if known is None:
        return None
    async with get_relational_engine().get_async_session() as session:
        return await session.get(Data, known)


async def find_repositories(dataset_id: UUID, name: str, folder: str | None) -> list[Data]:
    """The documents that a repository of the code graph was read from.

    That is the repository added from ``folder``, or the one file of code that the graph has
    as a repository of its own.
    """
    from cognee.tasks.code_graph.cluster import code_repo_path
    from cognee.tasks.code_graph.code_files import is_code_sourced

    return [
        data
        for data in await get_dataset_data(dataset_id)
        if (is_code_sourced(data) and name.endswith((f"_{data.id}", f"_{data.legacy_id}")))
        or (folder is not None and code_repo_path(data) == Path(folder))
    ]


async def name_documents(dataset_id: UUID, data_ids: set[str]) -> dict[str, dict[str, Any]]:
    """The present id and name of the documents that are still there, by the ids asked for."""
    ids = {UUID(data_id) for data_id in data_ids}
    if not ids:
        return {}
    async with get_relational_engine().get_async_session() as session:
        rows = await session.scalars(
            select(Data).where(
                Data.dataset_id == dataset_id, or_(Data.id.in_(ids), Data.legacy_id.in_(ids))
            )
        )
        found = {}
        for data in rows:
            described = {"id": data.id, "name": document_name(data)}
            found[str(data.id)] = described
            found.setdefault(str(data.legacy_id), described)
    return found


async def count_documents_in_graph(dataset_id: UUID) -> tuple[int, int]:
    """How many documents are in the graph, and how many there are."""
    total = await count_dataset_data(dataset_id)
    async with get_relational_engine().get_async_session() as session:
        pending = await session.scalar(
            select(func.count())
            .select_from(Data)
            .where(
                Data.dataset_id == dataset_id,
                pending_data_condition(dataset_id, COGNIFY_PIPELINE_NAME),
            )
        )
    return max(total - pending, 0), total


async def read_text(data: Data) -> ReadText:
    """The text of a document, as it was added where that is a text."""
    extracted = PurePosixPath(_stored_name(data)).suffix.lower() not in _TEXT_ENDINGS
    location = data.raw_data_location if extracted else data.original_data_location
    try:
        async with open_data_file(location, mode="rb") as file:
            # No character takes more than four bytes.
            content = await run_async(file.read, SHOWN_CHARACTERS * 4 + 4)
    except FileNotFoundError:
        return ReadText(None, extracted, False)
    text = content.decode("utf-8-sig", errors="replace")
    return ReadText(
        text[:SHOWN_CHARACTERS] if text.strip() else None, extracted, len(text) > SHOWN_CHARACTERS
    )
