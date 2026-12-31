"""How many answers of a session were rated low: rows from before begin with 0."""

import importlib.util
from pathlib import Path

import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

import cognee

_PATH = Path(cognee.__file__).parent / "alembic/versions/c3f8a1d6e9b4_add_low_rated_count.py"
_SPEC = importlib.util.spec_from_file_location("add_low_rated_count", _PATH)
migration = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(migration)


def test_there_and_back():
    engine = sa.create_engine("sqlite://", poolclass=sa.pool.StaticPool)
    with engine.begin() as connection:
        connection.execute(sa.text("CREATE TABLE session_records (session_id TEXT PRIMARY KEY)"))
        connection.execute(sa.text("INSERT INTO session_records VALUES ('one')"))
        with Operations.context(MigrationContext.configure(connection)):
            for _ in range(2):
                migration.upgrade()
            rows = connection.execute(
                sa.text("SELECT session_id, low_rated_count FROM session_records")
            )
            assert rows.all() == [("one", 0)]
            for _ in range(2):
                migration.downgrade()
            rows = connection.execute(sa.text("SELECT * FROM session_records"))
            assert rows.all() == [("one",)]
