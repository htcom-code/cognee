"""The title of a session: rows from before are told apart from those in which nothing was asked."""

import importlib.util
from pathlib import Path

import sqlalchemy as sa
from alembic.operations import Operations
from alembic.runtime.migration import MigrationContext

import cognee

_PATH = Path(cognee.__file__).parent / "alembic/versions/a1c7e5b9d3f2_add_session_title.py"
_SPEC = importlib.util.spec_from_file_location("add_session_title", _PATH)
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
            rows = connection.execute(sa.text("SELECT session_id, title FROM session_records"))
            assert rows.all() == [("one", None)]
            for _ in range(2):
                migration.downgrade()
            rows = connection.execute(sa.text("SELECT * FROM session_records"))
            assert rows.all() == [("one",)]
