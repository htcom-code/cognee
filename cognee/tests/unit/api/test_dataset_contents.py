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
from cognee.tasks.code_graph.extract_code_graph import (
    build_code_graph_edges,
    map_facts_to_data_points,
)
from cognee.tests.unit.modules.users.test_account_approval import _as, _use_database
from cognee.tests.unit.modules.users.test_notifications import (
    _settings,
    client,
    world,
)
from cognee.tests.utils.enola import is_enola_installed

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
    # Nothing says "code" where there is none.
    assert view["codeCount"] == 0
    assert view["things"] == [
        {"id": "ida", "name": "Ida", "type": "ship", "links": 2, "datasetCount": 1}
    ]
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
    assert every["codes"] == [None, None]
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
    assert view["types"] == [{"name": "Timestamp", "count": 4, "code": None}]
    assert len(view["things"]) == 4


HARBOR = {
    "pyproject.toml": '[project]\nname = "harbor"\nversion = "1"\ndependencies = ["fastapi"]\n',
    "app/__init__.py": "",
    "app/ships.py": """import os
from fastapi import FastAPI
from httpx import get
from app.store import Store

app = FastAPI()


@app.get("/ships")
def list_ships():
    \"\"\"List every ship.\"\"\"
    return Store().load(get(os.environ["SHIPS"]))
""",
    "app/store.py": """class Store:
    \"\"\"Keeps ships.\"\"\"

    def load(self, answer):
        return answer
""",
}


async def _add_code(world, dataset, folder):  # noqa: F811
    """Read a repository with the real enola, into the embedded graph store of the dataset."""
    import cognee

    for name, text in HARBOR.items():
        (folder / name).parent.mkdir(parents=True, exist_ok=True)
        (folder / name).write_text(text)
    options = {"dataset_id": UUID(dataset), "user": world.owner}
    await cognee.add(str(folder), **options, codegraph_config={"include_documents": False})
    await cognee.cognify(datasets=[UUID(dataset)], user=world.owner)


async def _add_ship(world, dataset, document):  # noqa: F811
    """What a build with a language model would write about a ship, into the same store."""
    from cognee.context_global_variables import set_database_global_context_variables
    from cognee.infrastructure.databases.graph import get_graph_engine
    from cognee.modules.data.processing.document_types import TextDocument
    from cognee.modules.engine.models import Entity, EntityType
    from cognee.tasks.storage.add_data_points import add_data_points

    kind = EntityType(name="file", description="file")
    ida = Entity(name="Ida", is_a=kind, description="An old ship.")
    told = TextDocument(
        id=UUID(document), name="d", raw_data_location="d", external_metadata=None, mime_type="text"
    )
    piece = _piece(told)
    async with set_database_global_context_variables(UUID(dataset), world.owner.id):
        await add_data_points([ida, told, piece], graph_only=True)
        await (await get_graph_engine()).add_edges(
            [(str(piece.id), str(ida.id), "contains", {"relationship_name": "contains"})]
        )
    return str(ida.id)


def _piece(document):
    from cognee.modules.chunking.models import DocumentChunk

    return DocumentChunk(
        text="About Ida.",
        chunk_size=2,
        chunk_index=0,
        cut_type="end",
        is_part_of=document,
        contains=[],
    )


@pytest.mark.skipif(not is_enola_installed(), reason="enola binary is not installed")
def test_code_of_a_repository(client, world, owner, dataset, tmp_path):  # noqa: F811
    client.portal.call(_add_code, world, dataset, tmp_path / "harbor")
    things = f"{DATASETS}/{dataset}/things"

    # Only code: a graph like any other.
    view = owner("GET", things, params={"most": 1000}).json()
    assert (view["state"], view["documentCount"]) == ("ready", 1)
    assert view["thingCount"] == view["codeCount"] == len(view["things"])
    by_name = {(one["name"], one["type"]): one for one in view["things"]}
    assert {one: by_name[one]["code"] for one in by_name if one[1] != "file"} == {
        ("app/ships.list_ships", "function"): {
            "kind": "symbol",
            "file": "app/ships.py",
            "line": 10,
        },
        ("app/store.Store", "class"): {"kind": "symbol", "file": "app/store.py", "line": 1},
        ("app/store.Store.load", "method"): {"kind": "symbol", "file": "app/store.py", "line": 4},
        ("/ships", "route"): {"kind": "route", "file": "app/ships.py", "line": 9},
        ("fastapi", "package"): {"kind": "outside", "file": "pyproject.toml", "line": None},
        # Not declared, but used. What comes with Python is no package from elsewhere.
        ("httpx", "package"): {"kind": "outside", "file": None, "line": None},
    }
    files = {name for name, type_ in by_name if type_ == "file"}
    assert {"app", "app/ships.py", "app/store.py"} <= files
    assert {(one["name"], one["code"]) for one in view["types"]} == {
        ("file", "file"),
        ("function", "symbol"),
        ("class", "symbol"),
        ("method", "symbol"),
        ("route", "route"),
        ("package", "outside"),
    }

    listing = by_name["app/ships.list_ships", "function"]["id"]
    opened = owner("GET", f"{things}/{listing}").json()
    assert opened["note"] == "List every ship."
    assert [one["name"] for one in opened["documents"]] == ["harbor"]
    assert ("/ships", "handled_by", False) in {
        (one["thing"]["name"], one["label"], one["outward"]) for one in opened["connections"]
    }
    assert ("app", "declares", False) in {
        (one["thing"]["name"], one["label"], one["outward"]) for one in opened["connections"]
    }
    httpx = by_name["httpx", "package"]["id"]
    asked = owner("GET", f"{things}/{httpx}").json()
    assert [(one["thing"]["name"], one["label"]) for one in asked["connections"]] == [
        ("app/ships.py", "imports")
    ]
    assert asked["note"] is None
    [found] = owner("GET", f"{things}/find", params={"word": "HTTPX"}).json()
    assert found == by_name["httpx", "package"]
    route = by_name["/ships", "route"]["id"]
    load = by_name["app/store.Store.load", "method"]["id"]
    [way, *_] = owner("GET", f"{things}/{route}/paths", params={"to": load}).json()
    assert [way[0]["thing"]["code"]["kind"], way[-1]["thing"]["type"]] == ["route", "method"]

    # With a document beside it, that tells of an entity whose type is called "file" too.
    _add(owner, dataset, ("one.txt", "Ida is old.", "text/plain"))
    documents = owner("GET", f"{DATASETS}/{dataset}/documents").json()["documents"]
    [document] = [one["id"] for one in documents if one["kind"] == "file"]
    ida = client.portal.call(_add_ship, world, dataset, document)
    mixed = owner("GET", things, params={"most": 1000}).json()
    assert (mixed["thingCount"], mixed["codeCount"]) == (view["codeCount"] + 1, view["codeCount"])
    assert {"name": "file", "count": 1} in mixed["types"]
    [ship] = [one for one in mixed["things"] if "code" not in one]
    assert (ship["id"], ship["type"]) == (ida, "file")
    only = owner("GET", things, params={"most": 1000, "code": True}).json()
    assert only["things"] == view["things"]
    assert only["thingCount"] == mixed["thingCount"]
    other = owner("GET", things, params={"most": 1000, "code": False}).json()
    assert other["things"] == [ship]

    every = owner("GET", f"{things}/all").json()
    kinds = dict(zip(every["ids"], (every["codes"][place] for place in every["type"])))
    assert len(every["codes"]) == len(every["types"])
    assert kinds[ida] is None
    assert {one["id"]: one["code"]["kind"] for one in view["things"]} == {
        id_: kind for id_, kind in kinds.items() if id_ != ida
    }
    told = owner("GET", f"{things}/{ida}").json()
    assert [one["id"] for one in told["documents"]] == [document]
    # The topics of a dataset are what its documents tell of.
    contents = owner("GET", f"{DATASETS}/{dataset}/contents").json()
    assert [one["name"] for one in contents["topics"]] == ["Ida"]


@pytest.mark.skipif(not is_enola_installed(), reason="enola binary is not installed")
def test_code_of_a_single_file(client, world, owner, dataset, tmp_path):  # noqa: F811
    async def add():
        import cognee

        file = tmp_path / "store.py"
        file.write_text(HARBOR["app/store.py"])
        await cognee.add(str(file), dataset_id=UUID(dataset), user=world.owner)
        await cognee.cognify(datasets=[UUID(dataset)], user=world.owner)

    client.portal.call(add)
    [document] = owner("GET", f"{DATASETS}/{dataset}/documents").json()["documents"]
    [found] = owner("GET", f"{DATASETS}/{dataset}/things/find", params={"word": "load"}).json()
    opened = owner("GET", f"{DATASETS}/{dataset}/things/{found['id']}").json()
    assert (found["code"]["file"], found["type"]) == ("store.py", "method")
    assert [one["id"] for one in opened["documents"]] == [document["id"]]


def test_what_of_the_code_graph_is_a_thing():
    """Four of the fourteen kinds of nodes; an import is a connection, not a thing."""

    def fact(kind, name, file, *relations, **props):
        relations = [{"kind": kind_, "target": target} for kind_, target in relations]
        return {"kind": kind, "name": name, "file": file, "props": props, "relations": relations}

    facts = [
        fact("module", "web", "web"),
        fact("symbol", "web.Port", "web/a.ts", ("declares", "web"), symbol_kind="interface"),
        fact("symbol", "web.LIMIT", "web/a.ts", ("declares", "web"), symbol_kind="constant"),
        fact(
            *("symbol", "README.md", "README.md", ("declares", "README.md#nodejs")),
            symbol_kind="document",
        ),
        fact("symbol", "README.md#nodejs", "README.md", symbol_kind="section", title="Node.js"),
        fact("dependency", "pkg:npm/uuid", "package.json", type="package", package_name="uuid"),
        fact(
            "dependency", "web -> uuid", "web/a.ts", ("imports", "pkg:npm/uuid"), source="external"
        ),
        fact("dependency", "web -> web/b", "web/a.ts", ("imports", "web"), source="internal"),
        fact("dependency", "web -> lodash", "web/a.ts", ("imports", "lodash"), source="external"),
        # Python's own uuid, which has nothing to do with the package of that name.
        fact("module", "app", "app"),
        fact("dependency", "app -> uuid", "app/a.py", ("imports", "uuid"), source="stdlib"),
        *(
            fact(kind, f"a {kind}", "web/a.ts", ("names", "web"))
            for kind in (
                *("storage", "service", "test_ref", "insight", "flow"),
                *("intent", "extraction", "association", "lint"),
            )
        ),
    ]
    nodes = [
        (str(one.id), one.model_dump(exclude={"part_of"}))
        for one in map_facts_to_data_points(facts, "/repositories/harbor")
    ]
    edges, _ = build_code_graph_edges(facts, "/repositories/harbor")
    # Some stores hand nested properties out as JSON.
    as_json = [
        (id_, info | {"fact_properties": json.dumps(info.get("fact_properties"))})
        for id_, info in nodes
    ]
    first, second = uuid4(), uuid4()
    for parts in ({first: (nodes, edges)}, {first: (as_json, edges), second: (nodes, edges)}):
        graph = build_thing_graph(parts)
        assert {(one.name, one.type, one.code.kind) for one in graph.things.values()} == {
            ("web", "file", "file"),
            ("app", "file", "file"),
            ("README.md", "file", "file"),
            ("Node.js", "section", "symbol"),
            ("web.Port", "class", "symbol"),
            ("web.LIMIT", "constant", "symbol"),
            ("uuid", "package", "outside"),
            ("lodash", "package", "outside"),
        }
        assert {one.dataset_count for one in graph.things.values()} == {len(parts)}
        names = {id_: one.name for id_, one in graph.things.items()}
        assert sorted((names[a], label, names[b]) for a, b, label in graph.links) == [
            ("README.md", "declares", "Node.js"),
            ("web", "declares", "web.LIMIT"),
            ("web", "declares", "web.Port"),
            ("web", "imports", "lodash"),
            ("web", "imports", "uuid"),
        ]
