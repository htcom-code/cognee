"""Put a backup back into an empty installation.

    python -m cognee.modules.backup.restore <backup>.zip <repository>

``<repository>`` is the ``repository`` directory of the backups, or a clone of the remote. Run
it with the environment of the server, before the server starts for the first time, and with
the version of cognee that made the backup or a newer one: the next start migrates the
database. The same INTEGRATION_CREDENTIALS_KEYS are needed to read the stored credentials.
"""

import argparse
import asyncio
from pathlib import Path
from typing import Any
from uuid import UUID

from alembic.script import ScriptDirectory
from sqlalchemy import update

from cognee.base_config import get_base_config
from cognee.infrastructure.databases.relational import get_relational_config, get_relational_engine
from cognee.modules.migrations.startup import _build_alembic_config

from .contents import load_contents
from .database import FORMAT, get_roots, is_empty_database, load_database, read_manifest
from .errors import RestoreError
from .models import Backup
from .places import get_repository, require_supported
from .repository import clone_at, return_to_branch


def _has_files(directory: Path) -> bool:
    return any(path.is_file() for path in directory.rglob("*"))


async def _require_empty() -> None:
    config = get_base_config()
    if not await is_empty_database():
        raise RestoreError("The database is not empty.")
    for directory in (
        Path(config.data_root_directory),
        Path(config.system_root_directory) / "databases",
        get_repository(),
    ):
        if await asyncio.to_thread(_has_files, directory):
            raise RestoreError(f"There are files in {directory}.")


def _require_fitting(manifest: dict[str, Any]) -> None:
    provider = get_relational_config().db_provider
    if manifest["format"] != FORMAT:
        raise RestoreError(f"Format {manifest['format']} of the backup is not known here.")
    if manifest["database"] != provider:
        raise RestoreError(f"The backup is of {manifest['database']}, and DB_PROVIDER={provider}.")
    if manifest["roots"] != get_roots():
        raise RestoreError(
            "The database names files by their full path. Set DATA_ROOT_DIRECTORY and "
            f"SYSTEM_ROOT_DIRECTORY as they were: {manifest['roots']}."
        )
    scripts = ScriptDirectory.from_config(_build_alembic_config())
    if manifest["alembic_revision"] not in {one.revision for one in scripts.walk_revisions()}:
        raise RestoreError(
            f"The backup is of a newer version of cognee than this one: {manifest['cognee']}."
        )


async def restore(file: Path, repository: Path) -> list[str]:
    """Restore everything, and give the locations of documents that were not put back.

    Nothing is written unless the installation is empty and fits. What fails later leaves an
    installation to be emptied before the next try.

    Raises:
        RestoreError: If the installation is not empty, or not one for this backup.
    """
    manifest = await asyncio.to_thread(read_manifest, file)
    _require_fitting(manifest)
    await _require_empty()
    await clone_at(repository.resolve(), get_repository(), manifest["commit"])
    await load_database(file, manifest)
    # Now that there are datasets to ask about their databases.
    await require_supported()
    elsewhere = await load_contents(get_repository())
    await return_to_branch(get_repository())
    async with get_relational_engine().get_async_session() as session:
        # When the database was copied, the backup was still running.
        await session.execute(
            update(Backup)
            .where(Backup.id == UUID(manifest["backup_id"]))
            .values(
                state="done",
                finished_at=Backup.started_at,
                commit=manifest["commit"],
                size_bytes=file.stat().st_size,
                **manifest["counts"],
            )
        )
        await session.commit()
    return elsewhere


def main() -> None:
    parser = argparse.ArgumentParser(description="Restore a backup into an empty installation.")
    parser.add_argument("file", type=Path, help="The .zip file of the backup.")
    parser.add_argument("repository", type=Path, help="The git repository of the backups.")
    arguments = parser.parse_args()
    try:
        elsewhere = asyncio.run(restore(arguments.file, arguments.repository))
    except RestoreError as error:
        raise SystemExit(f"Nothing was restored: {error}") from error
    print("Restored. Start the server now.")
    for location in elsewhere:
        print(f"Not put back, as it was outside of the data root directory: {location}")


if __name__ == "__main__":
    main()
