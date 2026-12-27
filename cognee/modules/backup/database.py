"""The database file of a backup: a zip archive with a manifest.

Next to the database it holds the files below the system root directory that are neither a
document nor made again by the server: the session cache, LanceDB directories and the anchors
of the provenance ledger. Graphs are in the git repository.

What reads and writes here blocks, so it runs in a thread with an event loop of its own.
"""

import asyncio
import json
import os
import shutil
import sqlite3
from collections.abc import Callable
from contextlib import closing
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import Any
from zipfile import ZIP_DEFLATED, ZipFile

import asyncpg

from cognee.base_config import get_base_config
from cognee.infrastructure.databases.relational import get_relational_config
from cognee.modules.provenance.anchors import anchor_path
from cognee.version import get_cognee_version

from .places import get_session_cache, list_vector_directories
from .postgres import dump_postgres, is_empty_postgres, load_postgres

FORMAT = 1
_SQLITE_MEMBER = "database.sqlite"
_FILES = "files/"


def get_roots() -> dict[str, str]:
    """The directories that rows and graphs name in full, so that a restore needs the same."""
    config = get_base_config()
    return {
        "data": str(config.data_root_directory),
        "system": str(config.system_root_directory),
    }


async def _connect() -> asyncpg.Connection:
    from cognee.infrastructure.databases.vector.pgvector.PGVectorAdapter import (
        _SQLALCHEMY_ONLY_CONNECT_ARGS,
    )

    config = get_relational_config()
    options = {
        name: value
        for name, value in dict(config.database_connect_args or ()).items()
        if name not in _SQLALCHEMY_ONLY_CONNECT_ARGS
    }
    return await asyncpg.connect(
        host=config.db_host,
        port=int(config.db_port),
        user=config.db_username,
        password=config.db_password,
        database=config.db_name,
        **options,
    )


async def _with_postgres(work: Callable, *args) -> Any:
    connection = await _connect()
    try:
        return await work(connection, *args)
    finally:
        await connection.close()


def _sqlite_file() -> Path:
    config = get_relational_config()
    return Path(config.db_path) / config.db_name


def _copy_sqlite(source: Path, archive: ZipFile, member: str) -> list[dict[str, Any]]:
    """Copy a database that is in use, with SQLite's own backup, and count its rows."""
    with TemporaryDirectory(dir=Path(archive.filename).parent) as directory:
        copy = Path(directory) / "copy.sqlite"
        with closing(sqlite3.connect(source)) as live, closing(sqlite3.connect(copy)) as copied:
            live.backup(copied)
            names = [
                row[0]
                for row in copied.execute(
                    "SELECT name FROM sqlite_master WHERE type = 'table' "
                    "AND name NOT LIKE 'sqlite_%' ORDER BY name"
                )
            ]
            tables = [
                {
                    "name": name,
                    "rows": copied.execute(f'SELECT count(*) FROM "{name}"').fetchone()[0],
                }
                for name in names
            ]
        archive.write(copy, member)
    return tables


def _write_files(archive: ZipFile, vectors: list[Path]) -> None:
    root = Path(get_base_config().system_root_directory)

    def name(path: Path) -> str:
        return _FILES + path.relative_to(root).as_posix()

    cache = get_session_cache()
    if cache is not None and cache.is_file():
        _copy_sqlite(cache, archive, name(cache))
    anchors = Path(anchor_path())
    if anchors.is_file():
        archive.write(anchors, name(anchors))
    for directory in vectors:
        for path in sorted(directory.rglob("*")):
            if path.is_file():
                archive.write(path, name(path))


def _write(path: Path, revision: str, about: dict[str, Any], vectors: list[Path]) -> int:
    provider = get_relational_config().db_provider
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    unfinished = path.with_suffix(".unfinished")
    try:
        # Nobody else can read it at any time, whatever the umask is.
        os.close(os.open(unfinished, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600))
        with ZipFile(unfinished, "w", ZIP_DEFLATED) as archive:
            if provider == "postgres":
                tables = asyncio.run(_with_postgres(dump_postgres, archive))
            else:
                tables = _copy_sqlite(_sqlite_file(), archive, _SQLITE_MEMBER)
            _write_files(archive, vectors)
            manifest = {
                "format": FORMAT,
                "cognee": get_cognee_version(),
                "database": provider,
                "alembic_revision": revision,
                "roots": get_roots(),
                **about,
                "tables": tables,
            }
            archive.writestr("manifest.json", json.dumps(manifest, indent=1))
        unfinished.rename(path)
    finally:
        unfinished.unlink(missing_ok=True)
    return path.stat().st_size


async def write_database(path: Path, revision: str, about: dict[str, Any]) -> int:
    """Write the file and give its size. ``about`` goes into the manifest."""
    return await asyncio.to_thread(_write, path, revision, about, await list_vector_directories())


def read_manifest(path: Path) -> dict[str, Any]:
    with ZipFile(path) as archive:
        return json.loads(archive.read("manifest.json"))


async def is_empty_database() -> bool:
    if get_relational_config().db_provider == "postgres":
        return await _with_postgres(is_empty_postgres)
    return not _sqlite_file().exists()


async def load_database(path: Path, manifest: dict[str, Any]) -> None:
    """Fill an empty database, and put back the other files of the archive."""
    root = Path(get_base_config().system_root_directory)
    with ZipFile(path) as archive:
        if manifest["database"] == "postgres":
            await _with_postgres(load_postgres, archive, manifest["tables"])
        else:
            _sqlite_file().parent.mkdir(parents=True, exist_ok=True)
            with archive.open(_SQLITE_MEMBER) as source, _sqlite_file().open("xb") as target:
                shutil.copyfileobj(source, target)
        for member in archive.namelist():
            if member.startswith(_FILES):
                target = (root / member.removeprefix(_FILES)).resolve()
                if not target.is_relative_to(root.resolve()):
                    raise ValueError(f"{member} is outside of the system root directory")
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(member) as source, target.open("xb") as file:
                    shutil.copyfileobj(source, file)
