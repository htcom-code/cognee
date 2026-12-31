"""What a person sees in a dataset: its documents, and the things its graph is about."""

import asyncio
from collections.abc import AsyncIterator
from datetime import datetime
from typing import Annotated, Any, Literal
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import Field

from cognee.api.DTO import OutDTO
from cognee.api.v1.exceptions import DataNotFoundError, DatasetNotFoundError
from cognee.infrastructure.files.utils.open_data_file import open_data_file
from cognee.infrastructure.utils.run_async import run_async
from cognee.modules.cognify.build_state import get_build_state, state_of_several
from cognee.modules.data.methods.get_authorized_dataset import get_authorized_dataset
from cognee.modules.data.methods.read_documents import (
    count_documents_in_graph,
    describe_document,
    find_documents,
    find_repositories,
    get_document,
    original_file_name,
    read_text,
)
from cognee.modules.data.models import Data, Dataset
from cognee.modules.graph.methods.read_things import (
    Thing,
    ThingGraph,
    describe_all,
    describe_connections,
    describe_view,
    find_paths,
    find_things,
    read_thing_graph,
    things_of_document,
)
from cognee.modules.retrieval.code_places import list_places_of_file
from cognee.modules.session_lifecycle.asked_questions import list_asked_questions
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User

DOCUMENTS_ON_A_PAGE = 50
CONNECTIONS_ON_A_PAGE = 50
# The topics of a dataset, and what was found in one document: the most connected ones.
MOST_TOPICS = 30
# Ways between two things, the shortest ones.
MOST_PATHS = 3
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


CodeKind = Literal["file", "symbol", "route", "outside"]


def _only_of_code() -> Any:
    """A field that everything else goes without."""
    return Field(None, exclude_if=lambda value: value is None)


class CodePlaceDTO(OutDTO):
    kind: CodeKind
    file: str | None
    line: int | None


class ThingDTO(OutDTO):
    id: str
    name: str
    type: str
    links: int
    dataset_count: int
    code: CodePlaceDTO | None = _only_of_code()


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
    code: CodeKind | None = _only_of_code()


class GraphViewDTO(OutDTO):
    state: Literal["empty", "building", "ready", "behind", "failed"]
    document_count: int
    things: list[ThingDTO]
    links: list[tuple[str, str]]
    thing_count: int
    link_count: int
    shared_count: int
    code_count: int
    types: list[ThingTypeDTO]


class ConnectionDTO(OutDTO):
    thing: ThingDTO
    label: str
    outward: bool


class PathStepDTO(OutDTO):
    thing: ThingDTO
    label: str | None
    outward: bool


class DatasetNameDTO(OutDTO):
    id: UUID
    name: str


class DocumentNameDTO(OutDTO):
    id: UUID
    name: str
    dataset: DatasetNameDTO


class WholeGraphDTO(OutDTO):
    types: list[str]
    codes: list[CodeKind | None]
    ids: list[str]
    names: list[str]
    type: list[int]
    links: list[int]
    sets: list[DatasetNameDTO]
    datasets: list[list[int]]
    pairs: list[int]


class PlaceInFileDTO(OutDTO):
    id: str
    kind: Literal["function", "class", "module", "route", "other"]
    name: str
    file: str
    line: int | None
    about: str | None


class AskedQuestionDTO(OutDTO):
    id: str
    question: str
    at: datetime
    # None when it was not asked on the search page.
    talk_id: str | None
    thing_ids: list[str]


class AskedQuestionsDTO(OutDTO):
    questions: list[AskedQuestionDTO]
    now: datetime


class ThingDetailsDTO(OutDTO):
    thing: ThingDTO
    note: str | None
    connections: list[ConnectionDTO]
    has_more: bool
    documents: list[DocumentNameDTO]
    datasets: list[DatasetNameDTO]


async def _readable_dataset(
    dataset_id: UUID, user: User = Depends(get_authenticated_user)
) -> Dataset:
    dataset = await get_authorized_dataset(user, dataset_id, "read")
    if dataset is None:
        raise DatasetNotFoundError(message=f"Dataset ({dataset_id}) not found.")
    return dataset


ReadableDataset = Annotated[Dataset, Depends(_readable_dataset)]


async def _graph_datasets(
    dataset: ReadableDataset,
    others: list[UUID] = Query(
        [], alias="with", description="More datasets, shown with this one as one graph."
    ),
    user: User = Depends(get_authenticated_user),
) -> list[Dataset]:
    """All of them, or nothing: a graph without one of them would not say that it is missing."""
    more = [await _readable_dataset(one, user) for one in dict.fromkeys(others)]
    return [dataset, *(one for one in more if one.id != dataset.id)]


GraphDatasets = Annotated[list[Dataset], Depends(_graph_datasets)]


async def _built_graph(datasets: GraphDatasets) -> ThingGraph:
    # Without a finished document there is no graph, and reading would create its database.
    return await read_thing_graph(
        [one for one in datasets if (await count_documents_in_graph(one.id))[0]]
    )


BuiltGraph = Annotated[ThingGraph, Depends(_built_graph)]


def _known_thing(graph: ThingGraph, thing_id: str) -> Thing:
    thing = graph.things.get(thing_id)
    if thing is None:
        raise DataNotFoundError(message=f"Thing ({thing_id}) not found.")
    return thing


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
        - **topics**, **topicLinks**: the most connected things and which of them are connected,
          without code
        - **documents**, **hasMore**: the first page of `GET /{dataset_id}/documents`
        """
        build = await get_build_state(dataset.id)
        page = await page_of_documents(dataset, "", None, DOCUMENTS_ON_A_PAGE)
        # Without a finished document there is no graph, and reading would create its database.
        view = (
            describe_view(await read_thing_graph([dataset]), MOST_TOPICS, code=False)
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
            things_of_document(await read_thing_graph([dataset]), data.id)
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
        datasets: GraphDatasets,
        graph: BuiltGraph,
        most: int = Query(120, ge=1, le=1000, description="At most this many things."),
        type_name: str | None = Query(None, alias="type", description="Only things of this type."),
        shared: bool = Query(False, description="Only things that are in several datasets."),
        code: bool | None = Query(None, description="Only code, or with false all else."),
    ):
        """
        The most connected things of a dataset, and how many of each type there are in all.

        With other datasets (`with`) their graphs are one, where things of the same id are one
        thing. An entity gets its id from its name, so different things of one name are one too.

        Things of a repository's code have `code`: its `kind`, `file` and `line`. The kind is
        `file` (also a module, which is a folder in most languages), `symbol`, `route`, or
        `outside` for a package from elsewhere. `codeCount` says how many there are, and
        `types` has the kind of those of code. The counts are of the whole graph.
        """
        builds = [await get_build_state(one.id) for one in datasets]
        return {
            "state": state_of_several([build.state for build in builds]),
            "document_count": sum(build.total for build in builds),
            **describe_view(graph, most, type_name, shared, code),
        }

    @router.get("/{dataset_id}/things/find", response_model=list[ThingDTO])
    async def find_things_by_name(graph: BuiltGraph, word: str = Query(min_length=1)):
        """The things with a word in their name, the most connected first."""
        return find_things(graph, word)

    @router.get("/{dataset_id}/things/all", response_model=WholeGraphDTO)
    async def get_all_things(datasets: GraphDatasets, graph: BuiltGraph):
        """
        Every thing and every connection, for drawing the whole graph.

        `ids`, `names`, `type`, `links` and `datasets` are lists of equal length, the most
        connected thing first. `type` is a place in `types`, `datasets` has places in `sets`.
        `codes` is as long as `types`: the kind of code each is, or null.
        `pairs` has the places of two connected things after each other: from, to, from, to.
        """
        return {
            "sets": [{"id": one.id, "name": one.name} for one in datasets],
            **await asyncio.to_thread(describe_all, graph, [one.id for one in datasets]),
        }

    @router.get("/{dataset_id}/things/{thing_id}", response_model=ThingDetailsDTO)
    async def get_thing(
        datasets: GraphDatasets,
        graph: BuiltGraph,
        thing_id: str,
        after: str | None = Query(
            None, description="The thing of the last connection on the page before."
        ),
    ):
        """One thing: what it is, what it is connected with, and which documents tell of it.

        The `note` of code is its docstring, and its document the repository it is in.
        """
        thing = _known_thing(graph, thing_id)
        named = {one.id: {"id": one.id, "name": one.name} for one in datasets}
        places = [
            (dataset_id, UUID(document))
            for document in sorted(graph.documents[thing_id])
            for dataset_id in graph.datasets[document]
        ]
        known = list(await asyncio.gather(*(get_document(*place) for place in places)))
        if thing.code:
            repository = graph.repositories[thing_id]
            for dataset_id in graph.datasets[thing_id]:
                folder = graph.places.get((dataset_id, repository))
                for data in await find_repositories(dataset_id, repository, folder):
                    places.append((dataset_id, data.id))
                    known.append(data)
        return {
            "thing": thing.to_dict(),
            "note": graph.notes.get(thing_id),
            "datasets": [named[one] for one in graph.datasets[thing_id]],
            "documents": [
                {
                    "id": data.id,
                    "name": describe_document(data, dataset_id)["name"],
                    "dataset": named[dataset_id],
                }
                for (dataset_id, _), data in zip(places, known)
                if data
            ],
            **describe_connections(graph, thing_id, after, CONNECTIONS_ON_A_PAGE),
        }

    @router.get("/{dataset_id}/things/{thing_id}/paths", response_model=list[list[PathStepDTO]])
    async def get_paths(
        graph: BuiltGraph,
        thing_id: str,
        to: str = Query(description="The thing at the other end."),
    ):
        """
        The shortest ways from one thing to another, at most three, the shortest first.

        A connection counts in both directions; `outward` says whether it goes from the step
        before to this one. The list is empty when the two are not connected.
        """
        start, end = _known_thing(graph, thing_id), _known_thing(graph, to)
        return await asyncio.to_thread(find_paths, graph, start.id, end.id, MOST_PATHS)

    @router.get("/{dataset_id}/code", response_model=list[PlaceInFileDTO])
    async def get_code_of_file(
        dataset: ReadableDataset,
        file: str = Query(min_length=1, description="Its path, as a place in the code names it."),
    ):
        """
        Everything that is known of one file of code, from its top to its end.

        `kind` is `function`, `class`, `module`, `route` or `other`, which is also what the file
        imports. `about` is the docstring. The list is empty for a file that is not known. Where
        two repositories of the dataset have a file of this path, one follows the other.
        """
        # Without a finished document there is no graph, and reading would create its database.
        if not (await count_documents_in_graph(dataset.id))[0]:
            return []
        return await list_places_of_file(dataset, file)

    @router.get("/{dataset_id}/questions", response_model=AskedQuestionsDTO)
    async def get_asked_questions(
        dataset: ReadableDataset,
        after: datetime | None = Query(None, description="`now` of the answer before."),
        user: User = Depends(get_authenticated_user),
    ):
        """
        The questions just answered from a dataset, the oldest first, to ask again and again.

        These are the caller's own and those of their agents. Without `after` there are none,
        only `now` to go on from.

        ## Response
        - **questions**: `talkId` is the conversation on the search page, null for a question
          that was asked elsewhere. `thingIds` are what of the graph it was answered from, with
          the ids of `GET /{dataset_id}/things`
        - **now**: `after` of the next request
        """
        return await list_asked_questions(user, dataset, after)

    return router
