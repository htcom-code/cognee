"""Backups of the server: making one, pushing it, and putting it back.

The contract: only server administrators start one; one runs at a time, and never while a
dataset is in use; what a restore gives back is what was there; and no answer, log line,
process argument or file of git holds the token of the remote.
"""

import asyncio
import base64
import json
import os
import shutil
import stat
import subprocess
import sys
import zipfile
from pathlib import Path
from uuid import uuid4

import pytest
from sqlalchemy import delete, select

import cognee
from cognee.base_config import get_base_config
from cognee.context_global_variables import DatabaseContextManager
from cognee.infrastructure.background_tasks import wait_for_background_tasks
from cognee.infrastructure.databases.graph import get_graph_engine
from cognee.infrastructure.databases.graph.get_graph_engine import _create_graph_engine
from cognee.infrastructure.databases.provenance.delete_data import EdgeIdentity
from cognee.infrastructure.databases.provenance.source_refs import make_source_ref_key
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.infrastructure.locks import dataset_lock, get_dataset_lock, try_hold_every_dataset
from cognee.modules.backup import repository as git
from cognee.modules.backup import run
from cognee.modules.backup.contents import _StoredNode, get_path_name
from cognee.modules.backup.errors import BackupConflictError
from cognee.modules.backup.models import Backup
from cognee.modules.backup.places import get_backup_root, get_database_file, get_repository
from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.data.models import Data, Dataset
from cognee.modules.pipelines.operations.log_pipeline_run_start import log_pipeline_run_start
from cognee.modules.pipelines.run_ownership import pipeline_run_ownership
from cognee.modules.users.models import AccessEvent, ServerSetting
from cognee.tests.unit.modules.users.test_account_approval import (
    SETTINGS,
    _as,
    _switch_on,
    _use_database,
    _world,
)

BACKUPS = "/api/v1/backups"
TOKEN = "a-secret-token-of-the-remote"
ADDRESS = "https://git.example.com/team/backup.git"
NAME = "Reports: 2026/보고서 ../.."


@pytest.fixture(autouse=True, scope="module")
def _isolated_db(tmp_path_factory):
    config = get_base_config()
    before = config.data_root_directory
    _use_database("test_backups")
    cognee.config.data_root_directory(str(tmp_path_factory.mktemp("data")))
    shutil.rmtree(get_backup_root(), ignore_errors=True)
    yield
    cognee.config.data_root_directory(before)


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    _switch_on(monkeypatch, SETTINGS)
    monkeypatch.setenv("ENABLE_BACKEND_ACCESS_CONTROL", "true")
    monkeypatch.setenv("INTEGRATION_CREDENTIALS_KEY", base64.b64encode(os.urandom(32)).decode())
    monkeypatch.delenv("INTEGRATION_CREDENTIALS_KEYS", raising=False)


@pytest.fixture
def client():
    from fastapi.testclient import TestClient

    from cognee.api.client import app

    with TestClient(app, raise_server_exceptions=False) as test_client:
        world = test_client.portal.call(_world)
        test_client.world = world
        yield test_client
        test_client.portal.call(_forget)


async def _forget():
    await wait_for_background_tasks()
    async with get_relational_engine().get_async_session() as session:
        for table in (Backup, Data, Dataset, ServerSetting):
            await session.execute(delete(table))
        await session.commit()


async def _get(table, **conditions):
    async with get_relational_engine().get_async_session() as session:
        return (await session.scalars(select(table).filter_by(**conditions))).all()


async def _add_dataset(owner, name=NAME, documents=(("notes", b"one\r\ntwo\xff", "txt"),)):
    """A dataset with files and a small graph, as if it had been built."""
    dataset = await create_authorized_dataset(name, owner)
    root = Path(get_base_config().data_root_directory) / str(owner.tenant_id or owner.id)
    root.mkdir(parents=True, exist_ok=True)
    first, second = str(uuid4()), str(uuid4())
    ref = make_source_ref_key(dataset.id, uuid4())
    async with get_relational_engine().get_async_session() as session:
        for title, content, extension in documents:
            id_ = uuid4()
            (root / f"{id_}.{extension}").write_bytes(content)
            (root / f"text_{id_}.txt").write_text(f"text of {title}")
            session.add(
                Data(
                    id=id_,
                    name=title,
                    extension="txt",
                    original_extension=extension,
                    raw_data_location=f"file://{root}/text_{id_}.txt",
                    original_data_location=f"file://{root}/{id_}.{extension}",
                    owner_id=owner.id,
                    dataset_id=dataset.id,
                )
            )
        await session.commit()
    async with DatabaseContextManager(dataset.id, check_embedding_model=False):
        engine = await get_graph_engine()
        await engine.add_nodes(
            [
                _StoredNode(id=first, name="Ada\u2028", type="Entity", weight=0.5, tags=["a", "b"]),
                _StoredNode(id=second, name="Berlin", type="Entity", belongs_to_set=None),
            ]
        )
        await engine.add_edges([(first, second, "lives_in", {"text": "Ada lives in Berlin"})])
        await engine.attach_node_source_refs([first, second], [ref])
        await engine.attach_edge_source_refs([EdgeIdentity(first, second, "lives_in")], [ref])
        await engine.set_graph_metadata({"layout": "2"})
    return dataset


def _back_up(client, send=None) -> dict:
    send = send or _as(client, client.world.administrator)
    started = send("POST", BACKUPS)
    assert started.status_code == 202, started.text
    assert started.json()["state"] == "running"
    client.portal.call(wait_for_background_tasks)
    [backup] = [
        one for one in send("GET", BACKUPS).json()["backups"] if one["id"] == started.json()["id"]
    ]
    return backup


def _git(*arguments) -> str:
    return subprocess.run(
        ["git", "-C", str(get_repository()), *arguments], check=True, capture_output=True, text=True
    ).stdout


def test_a_backup_holds_the_database_the_documents_and_the_graph(client):
    owner = client.world.owner
    dataset = client.portal.call(_add_dataset, owner)
    twin = client.portal.call(_add_dataset, client.world.admin, NAME, ())
    ontology = Path(get_base_config().data_root_directory) / str(owner.id)
    ontology.mkdir(exist_ok=True)
    (ontology / "metadata.json").write_text("{}")

    backup = _back_up(client)

    assert backup["state"] == "done", backup
    assert (backup["documents"], backup["missingDocuments"]) == (1, 0)
    assert (backup["things"], backup["relations"]) == (4, 2)
    assert backup["by"] == client.world.administrator.email
    assert backup["push"] is None
    file = get_database_file(backup["id"])
    assert backup["sizeBytes"] == file.stat().st_size
    assert stat.S_IMODE(file.stat().st_mode) == 0o600
    with zipfile.ZipFile(file) as archive:
        manifest = json.loads(archive.read("manifest.json"))
    assert manifest["commit"] == backup["commit"] == _git("rev-parse", "HEAD").strip()
    assert {"users", "datasets", "alembic_version"} <= {one["name"] for one in manifest["tables"]}

    names = _git("ls-files", "-z").split("\0")
    assert f"ontologies/{owner.id}/metadata.json" in names
    folder = get_repository() / "datasets" / get_path_name(NAME, dataset.id)
    assert (folder.parent / get_path_name(NAME, twin.id)).is_dir()
    [document] = (folder / "documents").iterdir()
    assert document.read_bytes() == b"one\r\ntwo\xff"
    assert _git("log", "-1", "--format=%an <%ae>").strip() == (
        "cognee backup <backup@cognee.invalid>"
    )

    # The next one is a commit too, and what is gone from the server is gone from its files.
    async def remove():
        async with get_relational_engine().get_async_session() as session:
            await session.execute(delete(Data).where(Data.dataset_id == dataset.id))
            await session.execute(delete(Dataset).where(Dataset.id == dataset.id))
            await session.commit()

    client.portal.call(remove)
    second = _back_up(client)
    assert second["documents"] == 0
    assert not folder.exists()
    assert _git("rev-list", "--count", "HEAD").strip() == "2"


def test_an_unchanged_graph_gives_no_difference(client):
    client.portal.call(_add_dataset, client.world.owner)
    first, second = _back_up(client), _back_up(client)
    assert _git("diff", "--stat", first["commit"], second["commit"]) == ""


def test_a_document_without_its_file_is_counted(client):
    client.portal.call(_add_dataset, client.world.owner)
    [document] = client.portal.call(_get, Data)
    Path(document.original_data_location.removeprefix("file://")).unlink()
    backup = _back_up(client)
    assert (backup["state"], backup["missingDocuments"]) == ("done", 1)


def test_only_administrators(client):
    for person in (client.world.owner, client.world.admin):
        send = _as(client, person)
        assert send("GET", BACKUPS).status_code == 403
        assert send("POST", BACKUPS).status_code == 403
        answer = send("PUT", f"{BACKUPS}/settings", json={"address": None})
        assert answer.status_code == 403
    assert client.portal.call(_get, Backup) == []


def test_one_at_a_time_and_not_while_a_dataset_is_in_use(client):
    send = _as(client, client.world.administrator)
    dataset = client.portal.call(_add_dataset, client.world.owner)

    def refusal() -> str:
        answer = send("POST", BACKUPS)
        assert answer.status_code == 409, answer.text
        return answer.json()["code"]

    with client.portal.wrap_async_context_manager(dataset_lock(dataset.id)):
        assert refusal() == "dataset_busy"
    # A run of another process, or one that still waits for its turn.
    with pipeline_run_ownership() as owner:
        client.portal.call(
            lambda: log_pipeline_run_start(
                uuid4(), "cognify_pipeline", dataset.id, recovery_token=owner.token
            )
        )
        assert refusal() == "dataset_busy"
    turn = run._take_turn()
    assert refusal() == "backup_running"
    turn.release()
    # Nothing was kept by the refusals.
    assert _back_up(client)["state"] == "done"


def test_a_dataset_does_not_change_during_a_backup():
    async def check():
        known, new = uuid4(), uuid4()
        async with dataset_lock(known):
            assert try_hold_every_dataset() is None
        release = try_hold_every_dataset()
        assert try_hold_every_dataset() is None
        writers = [
            asyncio.create_task((await get_dataset_lock(id_)).acquire()) for id_ in (known, new)
        ]
        await asyncio.sleep(0.05)
        assert not any(writer.done() for writer in writers)
        release()
        await asyncio.gather(*writers)
        for id_ in (known, new):
            (await get_dataset_lock(id_)).release()

    asyncio.run(check())


def test_a_backup_that_fails_says_so_and_frees_everything(client, monkeypatch):
    async def fail(*_):
        raise OSError(28, "No space left on device")

    with monkeypatch.context() as patch:
        patch.setattr(run, "write_contents", fail)
        backup = _back_up(client)
    assert (backup["state"], backup["problem"]) == ("failed", "no_space")
    assert _back_up(client)["state"] == "done"


def test_a_backup_of_a_dead_process_is_closed_at_the_start(client):
    async def add():
        async with get_relational_engine().get_async_session() as session:
            session.add(Backup(started_by="a@example.com", state="running"))
            await session.commit()

    client.portal.call(add)
    turn = run._take_turn()
    client.portal.call(run.close_interrupted_backups)
    assert client.portal.call(_get, Backup)[0].state == "running"
    turn.release()
    client.portal.call(run.close_interrupted_backups)
    [backup] = client.portal.call(_get, Backup)
    assert (backup.state, backup.problem) == ("failed", "interrupted")


def test_a_server_that_would_lose_something_is_refused(client, monkeypatch):
    monkeypatch.setenv("ENABLE_BACKEND_ACCESS_CONTROL", "false")
    with pytest.raises(BackupConflictError) as refused:
        client.portal.call(run.start_backup, client.world.administrator)
    assert refused.value.error_code == "not_supported"


def test_the_token_is_told_to_nobody(client):
    send = _as(client, client.world.administrator)
    settings = f"{BACKUPS}/settings"
    assert send("GET", BACKUPS).json()["remote"] is None
    saved = send("PUT", settings, json={"address": ADDRESS, "token": TOKEN})
    assert saved.json()["remote"] == {"address": ADDRESS, "tokenSet": True}
    assert TOKEN not in saved.text
    [stored] = client.portal.call(lambda: _get(ServerSetting, name="backup"))
    assert TOKEN not in json.dumps(stored.value)

    # It stays for this address, and for no other.
    assert send("PUT", settings, json={"address": ADDRESS}).json()["remote"]["tokenSet"]
    other = send("PUT", settings, json={"address": "https://other.example.com/b.git"}).json()
    assert other["remote"]["tokenSet"] is False
    assert send("PUT", settings, json={"address": None}).json()["remote"] is None

    events = client.portal.call(lambda: _get(AccessEvent, action="backup_settings_changed"))
    assert events[0].details["secret"] == "changed"
    assert stored.value["credential"]["ciphertext"] not in json.dumps([e.details for e in events])


@pytest.mark.parametrize(
    "address",
    [
        "http://git.example.com/b.git",
        "ssh://git@git.example.com/b.git",
        "https://user:secret@git.example.com/b.git",
        "https://git.example.com/b.git?token=1",
        "https:///b.git",
        "https://git.example.com:x/b.git",
        "--upload-pack=x",
        "",
    ],
)
def test_an_address_that_is_no_plain_https_address_is_refused(client, address):
    answer = _as(client, client.world.administrator)(
        "PUT", f"{BACKUPS}/settings", json={"address": address}
    )
    assert answer.status_code == 422
    assert answer.json()["code"] == "address_refused"


def test_a_push_never_replaces_what_the_remote_has(client, monkeypatch, tmp_path):
    remote = tmp_path / "remote.git"
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(remote)], check=True)
    monkeypatch.setattr(git, "_PROTOCOLS", "file")

    async def get_remote():
        return f"file://{remote}", TOKEN

    monkeypatch.setattr(run, "get_remote", get_remote)
    shutil.rmtree(get_repository(), ignore_errors=True)
    backup = _back_up(client)
    assert (backup["push"]["state"], backup["push"]["problem"]) == ("done", None)
    pushed = subprocess.check_output(["git", "-C", str(remote), "rev-parse", "main"], text=True)
    assert pushed.strip() == backup["commit"]
    assert _git("remote") == ""
    assert TOKEN not in (get_repository() / ".git" / "config").read_text()

    # A repository that does not go on from there.
    shutil.rmtree(get_repository())
    backup = _back_up(client)
    assert backup["state"] == "done"
    assert (backup["push"]["state"], backup["push"]["problem"]) == ("failed", "rejected")
    answer = _as(client, client.world.administrator)("GET", BACKUPS).json()
    assert answer["lastPush"] == backup["push"]
    still = subprocess.check_output(["git", "-C", str(remote), "rev-parse", "main"], text=True)
    assert still == pushed


def test_the_token_is_only_in_the_environment_of_git(monkeypatch, tmp_path):
    calls = []

    async def run_git(arguments, cwd=None, env=None):
        calls.append((arguments, env))
        return 128, "fatal: Authentication failed for 'https://git.example.com/team/backup.git/'"

    monkeypatch.setattr(git, "_run_git", run_git)
    assert asyncio.run(git.push(tmp_path, ADDRESS, TOKEN)) == "wrong_token"
    [(arguments, environment)] = calls
    assert TOKEN not in " ".join(arguments)
    assert "--force" not in arguments
    assert environment["GIT_CONFIG_KEY_0"] == "http.https://git.example.com/.extraHeader"
    assert environment["GIT_ALLOW_PROTOCOL"] == "https"


@pytest.mark.parametrize(
    ("said", "problem"),
    [
        (
            "fatal: could not read Username for 'https://x': terminal prompts disabled",
            "wrong_token",
        ),
        (
            "fatal: unable to access 'https://x/': The requested URL returned error: 403",
            "wrong_token",
        ),
        ("fatal: repository 'https://x/' not found", "not_found"),
        ("fatal: unable to access 'https://x/': Could not resolve host: x", "no_answer"),
        (" ! [remote rejected] main -> main (pre-receive hook declined)", "rejected"),
        ("something else", "failed"),
    ],
)
def test_why_a_push_failed(said, problem):
    assert git._find_problem(said) == problem


def test_names_of_folders():
    id_ = uuid4()
    assert get_path_name(NAME, id_) == f"Reports_2026_보고서_.._..-{id_}".replace("_.._..", "")
    assert get_path_name("../..", id_) == str(id_)
    assert get_path_name(None, id_) == str(id_)
    assert len(get_path_name("보" * 300, id_).encode()) <= 140


async def _read_graph(dataset_id):
    async with DatabaseContextManager(dataset_id, check_embedding_model=False):
        engine = await get_graph_engine()
        nodes, edges = await engine.get_graph_data()
        return (
            sorted(nodes, key=lambda one: one[0]),
            edges,
            await engine.find_node_source_refs_by_dataset(str(dataset_id)),
            await engine.find_edge_source_refs_by_dataset(str(dataset_id)),
            await engine.get_graph_metadata(),
        )


def test_a_restore_gives_back_what_was_there(client, tmp_path):
    owner = client.world.owner
    dataset = client.portal.call(_add_dataset, owner)
    [document] = client.portal.call(_get, Data)
    files = [
        Path(location.removeprefix("file://"))
        for location in (document.original_data_location, document.raw_data_location)
    ]
    contents = [path.read_bytes() for path in files]
    graph = client.portal.call(_read_graph, dataset.id)
    first = _back_up(client)
    # It is the first that is restored, though there is a newer one.
    _back_up(client)

    system = Path(get_base_config().system_root_directory)
    data = Path(get_base_config().data_root_directory)
    kept = tmp_path / "kept"
    environment = {
        **os.environ,
        "SYSTEM_ROOT_DIRECTORY": str(system),
        "DATA_ROOT_DIRECTORY": str(data),
    }

    def restore() -> subprocess.CompletedProcess:
        return subprocess.run(
            [
                sys.executable,
                "-m",
                "cognee.modules.backup.restore",
                str(kept / "backups" / "databases" / f"{first['id']}.zip"),
                str(kept / "backups" / "repository"),
            ],
            env=environment,
            check=False,
            capture_output=True,
            text=True,
        )

    # Not over an installation that has something.
    shutil.copytree(system / "backups", kept / "backups")
    refused = restore()
    assert refused.returncode != 0
    assert "Nothing was restored: The database is not empty." in refused.stderr

    _create_graph_engine.cache_clear()
    shutil.move(system, kept / "system")
    shutil.move(data, kept / "data")
    done = restore()
    assert done.returncode == 0, done.stderr[-3000:]

    [restored] = [one for one in client.portal.call(_get, Dataset) if one.id == dataset.id]
    assert restored.name == NAME
    assert [path.read_bytes() for path in files] == contents
    assert client.portal.call(_read_graph, dataset.id) == graph
    [backup] = client.portal.call(_get, Backup)
    assert (str(backup.id), backup.state, backup.commit) == (first["id"], "done", first["commit"])
    # The next backup goes on from the newest one.
    after = _back_up(client)
    assert after["state"] == "done"
    assert _git("rev-parse", "HEAD~2").strip() == first["commit"]
