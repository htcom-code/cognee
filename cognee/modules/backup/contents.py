"""The documents and graphs of a backup, as files in the work tree of its git repository.

    datasets/<name>-<id>/dataset.json
    datasets/<name>-<id>/documents.jsonl       what each document is and where its files were
    datasets/<name>-<id>/documents/<name>-<id>.<extension>    as it was uploaded
    datasets/<name>-<id>/text/<name>-<id>.txt                 the text read from it, if other
    datasets/<name>-<id>/graph/nodes.jsonl, edges.jsonl, metadata.json
    ontologies/<user id>/...

Names may hold any characters and two owners may use the same, so a path has a safe form of
the name for the reader, and the id.
"""

import asyncio
import json
import re
import shutil
import unicodedata
from collections.abc import Iterable, Iterator
from contextlib import suppress
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict
from sqlalchemy import select

from cognee.base_config import get_base_config
from cognee.context_global_variables import DatabaseContextManager
from cognee.infrastructure.databases.graph import get_graph_engine
from cognee.infrastructure.databases.provenance.delete_data import EdgeIdentity
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.infrastructure.files.storage import get_file_storage
from cognee.infrastructure.files.utils.get_data_file_path import get_data_file_path
from cognee.infrastructure.files.utils.open_data_file import open_data_file
from cognee.modules.data.methods.get_dataset_databases import get_dataset_databases
from cognee.modules.data.models import Data, Dataset
from cognee.modules.storage.utils import JSONEncoder

# So that a path stays within what file systems take, with the id and the folders before it.
_NAME_BYTES = 100


@dataclass
class Counts:
    documents: int = 0
    missing_documents: int = 0
    things: int = 0
    relations: int = 0


class _StoredNode(BaseModel):
    """A node as a graph database gave it, for ``add_nodes`` to store it unchanged."""

    model_config = ConfigDict(extra="allow")


def get_path_name(name: str | None, id_: UUID) -> str:
    """A name that any file system takes, that a reader knows, and that no other thing has."""
    safe = re.sub(r"[^\w.()-]+", "_", unicodedata.normalize("NFC", name or ""))
    safe = safe.encode()[:_NAME_BYTES].decode(errors="ignore").strip("._-")
    return f"{safe}-{id_}" if safe else str(id_)


def _dump(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, cls=JSONEncoder)


def _write_lines(path: Path, records: Iterable[dict[str, Any]], *keys: str) -> None:
    lines = sorted(records, key=lambda one: tuple(one[key] for key in keys))
    with path.open("w", encoding="utf-8", newline="\n") as file:
        file.writelines(_dump(one) + "\n" for one in lines)


def _read_lines(path: Path) -> Iterator[dict[str, Any]]:
    # Not splitlines(): a text may hold other line separators than this one.
    with path.open(encoding="utf-8", newline="\n") as file:
        for line in file:
            yield json.loads(line)


async def _copy_file(location: str, target: Path) -> bool:
    try:
        async with open_data_file(location) as source:
            with target.open("wb") as file:
                await asyncio.to_thread(shutil.copyfileobj, source, file)
    except (FileNotFoundError, IsADirectoryError):
        target.unlink(missing_ok=True)
        return False
    return True


async def _write_documents(folder: Path, documents: list[Data]) -> int:
    """Copy the files, and give the number of documents of which one could not be read."""
    (folder / "documents").mkdir()
    (folder / "text").mkdir()
    records, missing = [], 0
    for document in documents:
        name = get_path_name(document.name, document.id)
        original, text = document.original_data_location, document.raw_data_location
        extension = re.sub(r"\W", "", document.original_extension or document.extension or "")
        wanted = {"file": (original or text, f"documents/{name}.{extension or 'bin'}")}
        if original and text and text != original:
            wanted["text_file"] = (text, f"text/{name}.txt")
        record: dict[str, Any] = {"id": str(document.id), "name": document.name}
        is_missing = False
        for key, (location, path) in wanted.items():
            is_there = bool(location) and await _copy_file(location, folder / path)
            record[key] = {"location": location, "path": path if is_there else None}
            is_missing |= not is_there
        missing += is_missing
        records.append(record)
    await asyncio.to_thread(_write_lines, folder / "documents.jsonl", records, "id")
    return missing


async def _write_graph(folder: Path, dataset_id: UUID) -> tuple[int, int]:
    # Reading a graph needs no embedding model, so it does not matter whether that changed.
    async with DatabaseContextManager(dataset_id, check_embedding_model=False):
        engine = await get_graph_engine()
        nodes, edges = await engine.get_graph_data()
        node_refs = await engine.find_node_source_refs_by_dataset(str(dataset_id))
        edge_refs = await engine.find_edge_source_refs_by_dataset(str(dataset_id))
        metadata = await engine.get_graph_metadata()

    def write() -> None:
        folder.mkdir()
        _write_lines(
            folder / "nodes.jsonl",
            (
                {"id": str(id_), "properties": values, "refs": sorted(node_refs.get(str(id_), []))}
                for id_, values in nodes
            ),
            "id",
        )
        _write_lines(
            folder / "edges.jsonl",
            (
                {
                    "source": str(source),
                    "relationship": name,
                    "target": str(target),
                    "properties": values,
                    "refs": sorted(edge_refs.get(EdgeIdentity(str(source), str(target), name), [])),
                }
                for source, target, name, values in edges
            ),
            "source",
            "relationship",
            "target",
        )
        (folder / "metadata.json").write_text(_dump(metadata) + "\n", encoding="utf-8")

    await asyncio.to_thread(write)
    return len(nodes), len(edges)


async def _write_ontologies(target: Path) -> None:
    """They are kept in a folder for each user, next to the ones of the documents."""
    root = Path(get_base_config().data_root_directory)
    storage = get_file_storage(str(root))
    for index in await asyncio.to_thread(lambda: sorted(root.glob("*/metadata.json"))):
        for path in (index, *sorted(index.parent.glob("*.owl"))):
            name = path.relative_to(root)
            (target / name).parent.mkdir(parents=True, exist_ok=True)
            async with storage.open(name.as_posix(), "rb") as source:
                with (target / name).open("wb") as file:
                    await asyncio.to_thread(shutil.copyfileobj, source, file)


def _clear(work_tree: Path) -> None:
    for name in ("datasets", "ontologies"):
        with suppress(FileNotFoundError):
            shutil.rmtree(work_tree / name)
        (work_tree / name).mkdir(parents=True)


async def write_contents(work_tree: Path) -> Counts:
    """Replace what is in the work tree, so that what is gone from the server goes there too."""
    await asyncio.to_thread(_clear, work_tree)
    async with get_relational_engine().get_async_session() as session:
        datasets = (await session.scalars(select(Dataset))).all()
    with_graph = {one.dataset_id for one in await get_dataset_databases()}
    counts = Counts()
    for dataset in datasets:
        folder = work_tree / "datasets" / get_path_name(dataset.name, dataset.id)
        folder.mkdir()
        about = {"id": dataset.id, "name": dataset.name, "owner_id": dataset.owner_id}
        (folder / "dataset.json").write_text(_dump(about) + "\n", encoding="utf-8")
        async with get_relational_engine().get_async_session() as session:
            documents = (
                await session.scalars(select(Data).where(Data.dataset_id == dataset.id))
            ).all()
        counts.documents += len(documents)
        counts.missing_documents += await _write_documents(folder, documents)
        # A dataset that nobody has used has no databases, and reading them would make them.
        if dataset.id in with_graph:
            things, relations = await _write_graph(folder / "graph", dataset.id)
            counts.things += things
            counts.relations += relations
    await _write_ontologies(work_tree / "ontologies")
    return counts


async def _load_file(source: Path, location: str) -> bool:
    """Put a file where it was, if that is below the data root directory."""
    root = Path(get_base_config().data_root_directory).resolve()
    target = Path(get_data_file_path(location)).resolve()
    if not target.is_relative_to(root):
        return False
    with source.open("rb") as file:
        await get_file_storage(str(root)).store(
            target.relative_to(root).as_posix(), file, overwrite=True
        )
    return True


def _by_ref(records: list[dict[str, Any]], key) -> dict[str, list[Any]]:
    refs: dict[str, list[Any]] = {}
    for record in records:
        for ref in record["refs"]:
            refs.setdefault(ref, []).append(key(record))
    return refs


async def _load_graph(folder: Path, dataset_id: UUID) -> None:
    nodes = list(_read_lines(folder / "nodes.jsonl"))
    edges = list(_read_lines(folder / "edges.jsonl"))
    async with DatabaseContextManager(dataset_id, check_embedding_model=False):
        engine = await get_graph_engine()
        # A graph that is kept in Postgres came with the database.
        if not await engine.is_empty():
            return
        await engine.add_nodes(
            [_StoredNode(**{**one["properties"], "id": one["id"]}) for one in nodes]
        )
        await engine.add_edges(
            [
                (one["source"], one["target"], one["relationship"], one["properties"])
                for one in edges
            ]
        )
        for ref, ids in _by_ref(nodes, lambda one: one["id"]).items():
            await engine.attach_node_source_refs(ids, [ref])
        for ref, identities in _by_ref(
            edges, lambda one: EdgeIdentity(one["source"], one["target"], one["relationship"])
        ).items():
            await engine.attach_edge_source_refs(identities, [ref])
        await engine.set_graph_metadata(
            json.loads((folder / "metadata.json").read_text(encoding="utf-8"))
        )


async def load_contents(work_tree: Path) -> list[str]:
    """Put back documents, ontologies and graphs. The database has to be there already.

    Returns:
        The locations of documents that were not in the data root directory, and are not
        written there: a backup must not decide where on a server it writes.
    """
    elsewhere = []
    for folder in sorted((work_tree / "datasets").iterdir()):
        for document in _read_lines(folder / "documents.jsonl"):
            for file in (document["file"], document.get("text_file")):
                if (
                    file
                    and file["path"]
                    and not await _load_file(folder / file["path"], file["location"])
                ):
                    elsewhere.append(file["location"])
        if (folder / "graph").is_dir():
            about = json.loads((folder / "dataset.json").read_text(encoding="utf-8"))
            await _load_graph(folder / "graph", UUID(about["id"]))
    storage = get_file_storage(str(get_base_config().data_root_directory))
    for path in sorted((work_tree / "ontologies").glob("*/*")):
        with path.open("rb") as file:
            await storage.store(path.relative_to(work_tree / "ontologies").as_posix(), file)
    return elsewhere
