"""What a person sees in a dataset: its documents, and the things its graph is about."""

import asyncio
from collections.abc import AsyncIterator
from datetime import datetime
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse

from cognee.api.DTO import OutDTO
from cognee.api.v1.exceptions import DataNotFoundError, DatasetNotFoundError
from cognee.infrastructure.files.utils.open_data_file import open_data_file
from cognee.infrastructure.utils.run_async import run_async
from cognee.modules.cognify.build_state import get_build_state
from cognee.modules.data.methods.get_authorized_dataset import get_authorized_dataset
from cognee.modules.data.methods.read_documents import (
    describe_document,
    find_documents,
    get_document,
    original_file_name,
    read_text,
)
from cognee.modules.data.models import Data, Dataset
from cognee.modules.graph.methods.read_things import (
    describe_connections,
    describe_view,
    find_things,
    read_thing_graph,
    things_of_document,
)
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User

DOCUMENTS_ON_A_PAGE = 50
CONNECTIONS_ON_A_PAGE = 50
# The topics of a dataset, and what was found in one document: the most connected ones.
MOST_TOPICS = 30
CHUNK_BYTES = 1024 * 1024


class BuildDTO(OutDTO):
    state: Literal["empty", "building", "ready", "behind", "failed"]
    done: int
    total: int
    answers: Literal["nothing", "text", "all"]
    reason: str | None


class StoredDocumentDTO(OutDTO):
    id: UUID
    name: str
    kind: Literal["file", "text", "repository"]
    bytes: int | None
    added_at: datetime | None
    ready: bool


class DocumentPageDTO(OutDTO):
    documents: list[StoredDocumentDTO]
    has_more: bool


class ThingDTO(OutDTO):
    id: str
    name: str
    type: str
    links: int


class ContentsDTO(DocumentPageDTO):
    build: BuildDTO
    topics: list[ThingDTO]
    topic_links: list[tuple[str, str]]


class OpenDocumentDTO(OutDTO):
    document: StoredDocumentDTO
    text: str | None
    extracted: bool
    cut: bool
    has_file: bool
    is_pdf: bool
    things: list[ThingDTO]
    thing_count: int


class ThingTypeDTO(OutDTO):
    name: str
    count: int


class GraphViewDTO(OutDTO):
    state: Literal["empty", "building", "ready", "behind", "failed"]
    document_count: int
    things: list[ThingDTO]
    links: list[tuple[str, str]]
    thing_count: int
    link_count: int
    types: list[ThingTypeDTO]


class ConnectionDTO(OutDTO):
    thing: ThingDTO
    label: str
    outward: bool


class DocumentNameDTO(OutDTO):
    id: UUID
    name: str


class ThingDetailsDTO(OutDTO):
    thing: ThingDTO
    note: str | None
    connections: list[ConnectionDTO]
    has_more: bool
    documents: list[DocumentNameDTO]


async def _readable_dataset(
    dataset_id: UUID, user: User = Depends(get_authenticated_user)
) -> Dataset:
    dataset = await get_authorized_dataset(user, dataset_id, "read")
    if dataset is None:
        raise DatasetNotFoundError(message=f"Dataset ({dataset_id}) not found.")
    return dataset


ReadableDataset = Annotated[Dataset, Depends(_readable_dataset)]


async def _document(dataset: ReadableDataset, data_id: UUID) -> Data:
    data = await get_document(dataset.id, data_id)
    if data is None:
        raise DataNotFoundError(message=f"Data ({data_id}) not found in dataset ({dataset.id}).")
    return data


KnownDocument = Annotated[Data, Depends(_document)]


def _is_pdf(data: Data) -> bool:
    return (original_file_name(data) or "").lower().endswith(".pdf")


def get_dataset_contents_router() -> APIRouter:
    router = APIRouter()

    async def page_of_documents(
        dataset: Dataset, find: str, after: UUID | None, limit: int
    ) -> dict:
        last = None if after is None else await _document(dataset, after)
        found, has_more = await find_documents(dataset.id, find=find, after=last, limit=limit)
        return {
            "documents": [describe_document(data, dataset.id) for data in found],
            "has_more": has_more,
        }

    @router.get("/{dataset_id}/contents", response_model=ContentsDTO)
    async def get_contents(dataset: ReadableDataset):
        """
        What is in a dataset: how far its graph is, its topics and its newest documents.

        ## Response
        - **build**: `state` (`empty`, `building`, `ready`, `failed`, or `behind` when documents
          wait for a build), how many documents are in the graph (`done` of `total`), what a
          search `answers` from now (`nothing`, `text`, `all`) and the `reason` of a failure
        - **topics**, **topicLinks**: the most connected things and which of them are connected
        - **documents**, **hasMore**: the first page of `GET /{dataset_id}/documents`
        """
        build = await get_build_state(dataset.id)
        page = await page_of_documents(dataset, "", None, DOCUMENTS_ON_A_PAGE)
        # Without a finished document there is no graph, and reading would create its database.
        view = (
            describe_view(await read_thing_graph(dataset), MOST_TOPICS, None)
            if build.done
            else {"things": [], "links": []}
        )
        return {
            **page,
            "build": vars(build),
            "topics": view["things"],
            "topic_links": view["links"],
        }

    @router.get("/{dataset_id}/documents", response_model=DocumentPageDTO)
    async def list_documents(
        dataset: ReadableDataset,
        find: str = Query("", description="Only documents with this in their name."),
        after: UUID | None = Query(None, description="The last document of the page before."),
        limit: int = Query(DOCUMENTS_ON_A_PAGE, ge=1, le=1000),
    ):
        """The documents of a dataset, the newest first, page by page."""
        return await page_of_documents(dataset, find, after, limit)

    @router.get("/{dataset_id}/documents/{data_id}", response_model=OpenDocumentDTO)
    async def open_document(dataset: ReadableDataset, data: KnownDocument):
        """
        One document to read.

        ## Response
        - **text**: as it was added, or, with `extracted`, what cognee took out of a file of
          another kind. Null when there is none. With `cut` it is only the beginning.
        - **hasFile**: `GET /{dataset_id}/documents/{data_id}/file` answers with the original
        - **isPdf**: that address shows it in the browser with `?show=true`
        - **things**, **thingCount**: the most connected things found in it, and how many in all
        """
        document = describe_document(data, dataset.id)
        read = await read_text(data)
        found = (
            things_of_document(await read_thing_graph(dataset), data.id)
            if document["ready"]
            else []
        )
        return {
            "document": document,
            "text": read.text,
            "extracted": read.extracted,
            "cut": read.cut,
            "has_file": original_file_name(data) is not None,
            "is_pdf": _is_pdf(data),
            "things": [thing.to_dict() for thing in found[:MOST_TOPICS]],
            "thing_count": len(found),
        }

    @router.get("/{dataset_id}/documents/{data_id}/file", response_class=StreamingResponse)
    async def get_original_file(
        data: KnownDocument,
        show: bool = Query(False, description="Show a PDF in the browser. No other kind is shown."),
    ):
        """The file as it was added, under the name it had."""
        name = original_file_name(data)
        if name is None:
            raise DataNotFoundError(message=f"Data ({data.id}) was not added as a file.")
        # Opened before the answer begins, so that a missing file is a 404 and not a broken download.
        opened = open_data_file(data.original_data_location, mode="rb")
        try:
            file = await opened.__aenter__()
        except FileNotFoundError as error:
            raise DataNotFoundError(message=f"The file of data ({data.id}) is gone.") from error

        async def content() -> AsyncIterator[bytes]:
            try:
                while chunk := await run_async(file.read, CHUNK_BYTES):
                    yield chunk
            finally:
                await opened.__aexit__(None, None, None)

        # Any other kind shown under our address could run the code of whoever added it.
        shown = show and _is_pdf(data)
        return StreamingResponse(
            content(),
            media_type="application/pdf" if _is_pdf(data) else "application/octet-stream",
            headers={
                "Content-Disposition": (
                    f"{'inline' if shown else 'attachment'}; filename*=UTF-8''{quote(name, safe='')}"
                ),
                "X-Content-Type-Options": "nosniff",
            },
        )

    @router.get("/{dataset_id}/things", response_model=GraphViewDTO)
    async def get_things(
        dataset: ReadableDataset,
        most: int = Query(120, ge=1, le=1000, description="At most this many things."),
        type_name: str | None = Query(None, alias="type", description="Only things of this type."),
    ):
        """The most connected things of a dataset, and how many of each type there are in all."""
        build = await get_build_state(dataset.id)
        view = (
            describe_view(await read_thing_graph(dataset), most, type_name)
            if build.done
            else {"things": [], "links": [], "thing_count": 0, "link_count": 0, "types": []}
        )
        return {"state": build.state, "document_count": build.total, **view}

    @router.get("/{dataset_id}/things/find", response_model=list[ThingDTO])
    async def find_things_by_name(dataset: ReadableDataset, word: str = Query(min_length=1)):
        """The things with a word in their name, the most connected first."""
        return find_things(await read_thing_graph(dataset), word)

    @router.get("/{dataset_id}/things/{thing_id}", response_model=ThingDetailsDTO)
    async def get_thing(
        dataset: ReadableDataset,
        thing_id: str,
        after: str | None = Query(
            None, description="The thing of the last connection on the page before."
        ),
    ):
        """One thing: what it is, what it is connected with, and which documents tell of it."""
        graph = await read_thing_graph(dataset)
        thing = graph.things.get(thing_id)
        if thing is None:
            raise DataNotFoundError(message=f"Thing ({thing_id}) not found.")
        known = await asyncio.gather(
            *(get_document(dataset.id, UUID(one)) for one in sorted(graph.documents[thing_id]))
        )
        return {
            "thing": thing.to_dict(),
            "note": graph.notes.get(thing_id),
            "documents": [
                {key: described[key] for key in ("id", "name")}
                for described in (describe_document(data, dataset.id) for data in known if data)
            ],
            **describe_connections(graph, thing_id, after, CONNECTIONS_ON_A_PAGE),
        }

    return router
