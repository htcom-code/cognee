"""What a person sees in a dataset: documents under their own names, and the things in its graph.

The contract: a document is listed and handed out as it was added; only a PDF is ever shown in
the browser; how the graph is stored is not among the things; who may not read the dataset gets
nothing.
"""

import json
from importlib import import_module
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest

from cognee.modules.data.methods import get_dataset_data
from cognee.modules.graph.methods import read_things
from cognee.modules.graph.methods.read_things import build_thing_graph, describe_connections
from cognee.modules.users.permissions.methods import authorized_give_permission_on_datasets
from cognee.shared.pipeline_names import COGNIFY_PIPELINE_NAME
from cognee.tests.unit.modules.users.test_account_approval import _as, _use_database
from cognee.tests.unit.modules.users.test_notifications import (
    _settings,
    client,
    world,
)

# The package exports the function of the same name.
router_module = import_module("cognee.api.v1.datasets.routers.get_dataset_contents_router")
DATASETS = "/api/v1/datasets"
CSV = 'ship,port\n"Ida, old",Bergen\n'


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    _use_database("test_dataset_contents")


@pytest.fixture
def owner(client, world):  # noqa: F811
    return _as(client, world.owner)


@pytest.fixture
def dataset(owner):
    answer = owner("POST", DATASETS, json={"name": f"ships_{uuid4().hex}", "mustBeNew": True})
    assert answer.status_code == 200, answer.text
    return answer.json()["id"]


def _add(owner, dataset, *files, text=None, title=None):
    """The way the web UI does it: files as uploads, a pasted text as such with its title."""
    form = {"datasetId": dataset}
    if text:
        form |= {"raw_data": text, "labels": json.dumps([title])}
    parts = [("data", (name, content, kind)) for name, content, kind in files]
    answer = owner("POST", "/api/v1/add", data=form, files=parts or None)
    assert answer.status_code == 200, answer.text


def _graph(*documents):
    """Two ships and a port, told of in the first document; Bergen in all of them."""
    named = lambda name: {"type": "Entity", "name": name}
    nodes = [
        ("ida", named("Ida") | {"description": " An old ship. "}),
        ("eva", named("Eva") | {"description": "Eva"}),
        ("bergen", named("Bergen")),
        ("ship", {"type": "EntityType", "name": "ship"}),
        ("port", {"type": "EntityType", "name": "port"}),
        ("summary", {"type": "TextSummary", "text": "Ships."}),
    ]
    edges = [
        ("ida", "bergen", "lies_in", {}),
        ("ida", "bergen", "was_built_in", {}),
        ("eva", "bergen", "lies_in", {}),
        ("ida", "ship", "is_a", {}),
        ("eva", "ship", "is_a", {}),
        ("bergen", "port", "is_a", {}),
        ("summary", "piece0", "made_from", {}),
    ]
    for number, document in enumerate(documents):
        nodes += [
            (str(document), {"type": "PdfDocument" if number else "TextDocument", "name": "d"}),
            (f"piece{number}", {"type": "DocumentChunk", "text": "About ships."}),
        ]
        edges += [
            (f"piece{number}", str(document), "is_part_of", {}),
            (f"piece{number}", "bergen", "contains", {}),
        ]
    edges.append(("piece0", "ida", "contains", {}))
    return nodes, edges


@pytest.fixture
def built(client, monkeypatch):  # noqa: F811
    """Mark every document as built, and answer with a graph of them."""

    def build(dataset):
        async def mark():
            from cognee.infrastructure.databases.relational import get_relational_engine
            from cognee.modules.pipelines.models.DataItemStatus import DataItemStatus

            rows = await get_dataset_data(UUID(dataset), order_by="created_at")
            async with get_relational_engine().get_async_session() as session:
                for row in rows:
                    done = {dataset: DataItemStatus.DATA_ITEM_PROCESSING_COMPLETED.value}
                    row.pipeline_status = {
                        **(row.pipeline_status or {}),
                        COGNIFY_PIPELINE_NAME: done,
                    }
                    session.add(row)
                await session.commit()
            return [row.id for row in rows]

        ids = client.portal.call(mark)

        async def get_graph_data():
            return _graph(*ids)

        async def engine():
            return SimpleNamespace(get_graph_data=get_graph_data)

        monkeypatch.setattr(read_things, "get_graph_engine", engine)
        return [str(id_) for id_ in ids]

    return build


def test_a_name_in_use_is_refused_only_on_demand(owner):
    name = f"ships_{uuid4().hex}"
    first = owner("POST", DATASETS, json={"name": name, "mustBeNew": True}).json()
    again = owner("POST", DATASETS, json={"name": name, "mustBeNew": True})
    assert (again.status_code, again.json()["code"]) == (409, "name_taken")
    assert owner("POST", DATASETS, json={"name": name}).json()["id"] == first["id"]


def test_an_empty_dataset(owner, dataset):
    contents = owner("GET", f"{DATASETS}/{dataset}/contents").json()
    assert contents == {
        "documents": [],
        "hasMore": False,
        "build": {"state": "empty", "done": 0, "total": 0, "answers": "nothing", "reason": None},
        "topics": [],
        "topicLinks": [],
    }


def test_documents_as_they_were_added(owner, dataset):
    _add(owner, dataset, ("harbour notes.csv", CSV, "text/csv"))
    _add(owner, dataset, text="The Ida lies in Bergen.", title="A thought. Of mine")
    listed = owner("GET", f"{DATASETS}/{dataset}/documents").json()["documents"]
    assert [(one["name"], one["kind"], one["ready"]) for one in listed] == [
        ("A thought. Of mine", "text", False),
        ("harbour notes.csv", "file", False),
    ]
    pasted, table = (
        owner("GET", f"{DATASETS}/{dataset}/documents/{one['id']}").json() for one in listed
    )
    assert (pasted["text"], pasted["hasFile"]) == ("The Ida lies in Bergen.", False)
    assert (table["text"], table["extracted"], table["cut"]) == (CSV, False, False)

    path = f"{DATASETS}/{dataset}/documents"
    file = owner("GET", f"{path}/{table['document']['id']}/file?show=true")
    assert file.text == CSV
    assert file.headers["content-disposition"] == "attachment; filename*=UTF-8''harbour%20notes.csv"
    assert file.headers["content-type"] == "application/octet-stream"
    assert file.headers["x-content-type-options"] == "nosniff"
    assert owner("GET", f"{path}/{pasted['document']['id']}/file").status_code == 404
    # Nothing was built of them yet.
    build = owner("GET", f"{DATASETS}/{dataset}/contents").json()["build"]
    assert (build["state"], build["done"], build["total"]) == ("behind", 0, 2)


@pytest.mark.parametrize(
    ("part", "text", "title", "expected"),
    [
        (("harbour. notes.md", "Ida", "text/markdown"), None, None, ("harbour. notes.md", "file")),
        (None, "The Ida lies in Bergen.", "A thought. Of mine", ("A thought. Of mine", "text")),
    ],
)
def test_a_new_version_keeps_the_name(owner, dataset, part, text, title, expected):
    """An update stores the new file under a name of its own, which nobody should see."""
    import asyncio
    from io import BytesIO

    from fastapi import UploadFile

    from cognee.api.v1.update.incremental import _stage_new_content
    from cognee.modules.data.methods.publish_updated_data import publish_updated_data

    _add(owner, dataset, *([part] if part else []), text=text, title=title)
    documents = f"{DATASETS}/{dataset}/documents"
    [before] = owner("GET", documents).json()["documents"]
    filename = part[0] if part else f"text_{uuid4().hex}.txt"

    async def update():
        staged = await _stage_new_content(UploadFile(BytesIO(b"new"), filename=filename), None)
        assert "staged_original_" in staged.original_data_location
        await publish_updated_data(UUID(before["id"]), UUID(dataset), staged, 1, None)

    asyncio.run(update())

    [after] = owner("GET", documents).json()["documents"]
    assert (after["name"], after["kind"]) == (before["name"], before["kind"]) == expected
    assert owner("GET", f"{documents}/{after['id']}").json()["text"] == "new"


def test_only_the_beginning_of_a_long_text(owner, dataset, monkeypatch):
    from cognee.modules.data.methods import read_documents

    monkeypatch.setattr(read_documents, "SHOWN_CHARACTERS", 3)
    _add(owner, dataset, ("a.md", "가나다라".encode(), "text/markdown"))
    [listed] = owner("GET", f"{DATASETS}/{dataset}/documents").json()["documents"]
    opened = owner("GET", f"{DATASETS}/{dataset}/documents/{listed['id']}").json()
    assert (opened["text"], opened["cut"]) == ("가나다", True)


def test_finding_and_reading_on(owner, dataset):
    for number in range(5):
        _add(owner, dataset, (f"note_{number}.txt", f"Text {number}", "text/plain"))
    path = f"{DATASETS}/{dataset}/documents"
    seen, after = [], None
    while True:
        page = owner("GET", path, params={"limit": 2, **({"after": after} if after else {})}).json()
        seen += [one["name"] for one in page["documents"]]
        if not page["hasMore"]:
            break
        after = page["documents"][-1]["id"]
    assert seen == [f"note_{number}.txt" for number in (4, 3, 2, 1, 0)]
    names = lambda word: [
        one["name"] for one in owner("GET", path, params={"find": word}).json()["documents"]
    ]
    assert names("E_3") == ["note_3.txt"]
    assert names("%") == []
    assert owner("GET", path, params={"after": str(uuid4())}).status_code == 404


def test_things(owner, dataset, built):
    _add(owner, dataset, ("one.txt", "Ida and Eva lie in Bergen.", "text/plain"))
    _add(owner, dataset, ("two.txt", "Bergen has a port.", "text/plain"))
    first, second = built(dataset)

    contents = owner("GET", f"{DATASETS}/{dataset}/contents").json()
    assert [topic["name"] for topic in contents["topics"]] == ["Bergen", "Ida", "Eva"]
    assert sorted(contents["topicLinks"]) == [["eva", "bergen"], ["ida", "bergen"]]

    view = owner("GET", f"{DATASETS}/{dataset}/things", params={"type": "ship", "most": 1}).json()
    assert [thing["id"] for thing in view["things"]] == ["ida"]
    assert (view["links"], view["thingCount"], view["linkCount"]) == ([], 3, 3)
    assert view["types"] == [{"name": "ship", "count": 2}, {"name": "port", "count": 1}]
    found = owner("GET", f"{DATASETS}/{dataset}/things/find", params={"word": "ER"}).json()
    assert [thing["name"] for thing in found] == ["Bergen"]

    every = owner("GET", f"{DATASETS}/{dataset}/things/all").json()
    assert (every["ids"], every["names"]) == (["bergen", "ida", "eva"], ["Bergen", "Ida", "Eva"])
    assert (every["types"], every["type"], every["links"]) == (
        ["ship", "port"],
        [1, 0, 0],
        [3, 2, 1],
    )
    assert [one["id"] for one in every["sets"]] == [dataset]
    # Ida has two connections with Bergen, which are one line in the picture.
    assert (every["datasets"], every["pairs"]) == ([[0], [0], [0]], [1, 0, 2, 0])

    ida = owner("GET", f"{DATASETS}/{dataset}/things/ida").json()
    assert ida["note"] == "An old ship."
    # A description that only repeats the name says nothing.
    assert owner("GET", f"{DATASETS}/{dataset}/things/eva").json()["note"] is None
    assert [(one["thing"]["name"], one["label"], one["outward"]) for one in ida["connections"]] == [
        ("Bergen", "lies_in", True),
        ("Bergen", "was_built_in", True),
    ]
    assert [one["id"] for one in ida["documents"]] == [first]
    assert owner("GET", f"{DATASETS}/{dataset}/things/ship").status_code == 404

    opened = owner("GET", f"{DATASETS}/{dataset}/documents/{second}").json()
    assert ([thing["id"] for thing in opened["things"]], opened["thingCount"]) == (["bergen"], 1)


def test_several_datasets_are_one_graph(client, world, owner, dataset, monkeypatch):  # noqa: F811
    other = owner("POST", DATASETS, json={"name": f"ports_{uuid4().hex}"}).json()["id"]
    _add(owner, dataset, ("one.txt", "Ida lies in Bergen.", "text/plain"))
    _add(owner, other, ("two.txt", "Bergen has a crane.", "text/plain"))
    named = lambda name: {"type": "Entity", "name": name}
    port = named("Bergen") | {"description": "A port."}
    [first] = owner("GET", f"{DATASETS}/{dataset}/documents").json()["documents"]
    [second] = owner("GET", f"{DATASETS}/{other}/documents").json()["documents"]

    def part(document, nodes, link):
        told = (document["id"], {"type": "TextDocument", "name": "d"})
        piece = (f"piece-{document['id']}", {"type": "DocumentChunk", "text": "About."})
        edges = [(piece[0], told[0], "is_part_of", {}), (piece[0], "bergen", "contains", {}), link]
        return [told, piece, *nodes], edges

    graphs = iter(
        [
            part(
                first,
                [("ida", named("Ida")), ("bergen", named("Bergen"))],
                ("ida", "bergen", "lies_in", {}),
            ),
            part(
                second,
                [("bergen", port), ("crane", named("Crane"))],
                ("bergen", "crane", "has", {}),
            ),
        ]
        * 7
    )

    async def engine():
        async def get_graph_data():
            return next(graphs)

        return SimpleNamespace(get_graph_data=get_graph_data)

    async def built_one(_dataset_id):
        return 1, 1

    monkeypatch.setattr(read_things, "get_graph_engine", engine)
    monkeypatch.setattr(router_module, "count_documents_in_graph", built_one)

    things = f"{DATASETS}/{dataset}/things"
    both = {"with": [other, dataset]}
    view = owner("GET", things, params=both).json()
    assert {one["id"]: one["datasetCount"] for one in view["things"]} == {
        "bergen": 2,
        "crane": 1,
        "ida": 1,
    }
    assert (view["sharedCount"], view["linkCount"], view["documentCount"]) == (1, 2, 2)
    view = owner("GET", things, params=both | {"shared": True}).json()
    assert ([one["id"] for one in view["things"]], view["thingCount"]) == (["bergen"], 3)

    every = owner("GET", f"{things}/all", params=both).json()
    assert [one["id"] for one in every["sets"]] == [dataset, other]
    assert dict(zip(every["ids"], every["datasets"])) == {
        "bergen": [0, 1],
        "crane": [1],
        "ida": [0],
    }

    bergen = owner("GET", f"{things}/bergen", params=both).json()
    assert bergen["note"] == "A port."
    assert [one["id"] for one in bergen["datasets"]] == [dataset, other]
    assert {one["id"]: one["dataset"]["id"] for one in bergen["documents"]} == {
        first["id"]: dataset,
        second["id"]: other,
    }

    # Only together the two are connected.
    [way] = owner("GET", f"{things}/ida/paths", params=both | {"to": "crane"}).json()
    assert [(step["thing"]["id"], step["label"]) for step in way] == [
        ("ida", None),
        ("bergen", "lies_in"),
        ("crane", "has"),
    ]
    assert owner("GET", f"{things}/ida/paths", params=both | {"to": "eva"}).status_code == 404

    # A dataset that one may not read is no part of it, and is not left out in silence either.
    async def share_one():
        await authorized_give_permission_on_datasets(
            world.member.id, [UUID(dataset)], "read", world.owner.id
        )

    client.portal.call(share_one)
    member = _as(client, world.member)
    assert member("GET", things).status_code == 200
    assert member("GET", things, params={"with": [other]}).status_code == 403


def test_ways_between_two_things():
    named = lambda name: {"type": "Entity", "name": name}
    links = ["ab", "cb", "ad", "de", "ec", "af", "fg", "gh", "hc", "ag"]
    nodes = [(name, named(name)) for name in "abcdefghz"]
    graph = build_thing_graph({uuid4(): (nodes, [(*link, f"to_{link[1]}", {}) for link in links])})
    ways = read_things.find_paths(graph, "a", "c", 3)
    names = ["".join(step["thing"]["id"] for step in way) for way in ways]
    assert (names[0], sorted(names[1:])) == ("abc", ["adec", "aghc"])
    assert [(step["label"], step["outward"]) for step in ways[0][1:]] == [
        ("to_b", True),
        ("to_b", False),
    ]
    assert read_things.find_paths(graph, "a", "z", 3) == []


def test_a_file_nobody_reads_refuses_all_of_them(owner, dataset):
    parts = [
        ("data", (name, content, "application/octet-stream"))
        for name, content in (("a note.md", "# Ships"), ("run.exe", b"MZ\x00\x01"))
    ]
    answer = owner("POST", "/api/v1/add", data={"datasetId": dataset}, files=parts)

    assert answer.status_code == 415, answer.text
    assert answer.json()["files"] == ["run.exe"]
    assert "/data/" not in answer.text
    assert owner("GET", f"{DATASETS}/{dataset}/data").json() == []

    parts = [("data", ("a note.txt", "Ships", "text/plain"))]
    assert owner("POST", "/api/v1/add", data={"datasetId": dataset}, files=parts).status_code == 200
    parts = [("data", ("a note.txt", "Other ships", "text/plain"))]
    answer = owner("POST", "/api/v1/add", data={"datasetId": dataset}, files=parts)
    assert (answer.status_code, answer.json()["files"]) == (409, ["a note.txt"])


def test_reading_on_in_connections():
    graph = build_thing_graph({uuid4(): _graph("document")})
    first = describe_connections(graph, "bergen", None, 1)
    # Both connections with the same thing, or the next page would leave one out.
    assert [one["label"] for one in first["connections"]] == ["lies_in", "was_built_in"]
    assert first["has_more"]
    rest = describe_connections(graph, "bergen", "ida", 1)
    assert [one["thing"]["id"] for one in rest["connections"]] == ["eva"]
    assert not rest["has_more"]


def test_nobody_else_reads_it(client, world, owner, dataset):  # noqa: F811
    _add(owner, dataset, ("one.txt", "Text", "text/plain"))
    [listed] = owner("GET", f"{DATASETS}/{dataset}/documents").json()["documents"]
    document = f"documents/{listed['id']}"
    things = ("things", "things/all", "things/ida")
    for path in ("contents", "documents", document, f"{document}/file", *things):
        answer = _as(client, world.member)("GET", f"{DATASETS}/{dataset}/{path}")
        assert answer.status_code == 403, (path, answer.text)


def test_types_that_differ_only_in_capitals_are_one():
    engine = {"type": "Timestamp", "metadata": {"identity_fields": ["time_at"]}}
    nodes = [
        *((f"engine{number}", engine | {"name": f"2024-0{number}"}) for number in "123"),
        ("model", {"type": "Entity", "name": "2024-04"}),
        ("kind", {"type": "EntityType", "name": "timestamp"}),
    ]
    graph = build_thing_graph({uuid4(): (nodes, [("model", "kind", "is_a", {})])})
    view = read_things.describe_view(graph, 10, "Timestamp")
    assert view["types"] == [{"name": "Timestamp", "count": 4}]
    assert len(view["things"]) == 4
