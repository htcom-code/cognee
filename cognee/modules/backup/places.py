"""Where backups are, and whether this server can be backed up."""

from pathlib import Path

from sqlalchemy.engine import make_url

from cognee.base_config import get_base_config
from cognee.context_global_variables import backend_access_control_enabled
from cognee.infrastructure.databases.cache.config import get_cache_config
from cognee.infrastructure.databases.cache.get_cache_engine import _resolve_cache_db_url
from cognee.infrastructure.databases.relational import get_relational_config
from cognee.infrastructure.databases.vector import get_vectordb_config
from cognee.infrastructure.files.storage.remote_storage import get_remote_scheme
from cognee.modules.data.methods.get_dataset_databases import get_dataset_databases

from .errors import BackupConflictError


def get_backup_root() -> Path:
    config = get_base_config()
    return Path(config.backup_root_directory or Path(config.system_root_directory) / "backups")


def get_database_file(backup_id) -> Path:
    return get_backup_root() / "databases" / f"{backup_id}.zip"


def get_repository() -> Path:
    return get_backup_root() / "repository"


def get_session_cache() -> Path | None:
    """The SQLite file of the session cache, None when it is kept elsewhere."""
    config = get_cache_config()
    if config.cache_backend != "sqlite":
        return None
    return Path(make_url(_resolve_cache_db_url("sqlite", config.cache_db_url)).database)


async def list_vector_directories() -> list[Path]:
    """The LanceDB directories. None with pgvector, whose tables are in the database."""
    if get_vectordb_config().vector_db_provider != "lancedb":
        return []
    urls = [get_vectordb_config().vector_db_url]
    urls += [one.vector_database_url for one in await get_dataset_databases()]
    return [path for path in map(Path, dict.fromkeys(urls)) if path.is_dir()]


async def require_supported() -> None:
    """Refuse a server of which a backup would leave out something without saying so.

    Raises:
        BackupConflictError: Naming the setting that is in the way.
    """
    config, relational, vector = get_base_config(), get_relational_config(), get_vectordb_config()
    problem = None
    if relational.db_provider not in ("postgres", "sqlite"):
        problem = f"DB_PROVIDER={relational.db_provider}"
    elif get_remote_scheme(config.system_root_directory) or get_remote_scheme(
        config.data_root_directory
    ):
        problem = "files in an object store"
    elif not backend_access_control_enabled():
        problem = "ENABLE_BACKEND_ACCESS_CONTROL=false"
    elif vector.vector_db_provider == "pgvector":
        # The vectors have to be in the database that is dumped.
        if relational.db_provider != "postgres" or any(
            one.vector_dataset_database_handler != "pgvector_shared"
            for one in await get_dataset_databases()
        ):
            problem = "VECTOR_DATASET_DATABASE_HANDLER other than pgvector_shared"
    elif vector.vector_db_provider != "lancedb" or "://" in vector.vector_db_url:
        problem = f"the vector database {vector.vector_db_provider} on another server"
    if problem:
        raise BackupConflictError(
            "not_supported", f"There is no backup of a server with {problem}."
        )
