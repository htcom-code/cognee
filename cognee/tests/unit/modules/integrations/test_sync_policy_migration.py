"""The migration creates the table the model declares, and can run twice or backwards (SDK-1434).

The lockstep guard compares tables and columns; this also compares indexes (names,
columns, uniqueness, partial conditions) and foreign keys, since the due scan and
the one-default-row rule depend on them.
"""

import importlib.util
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

import cognee

# Registering these tables is what lets the policy table's foreign keys resolve.
import cognee.modules.integrations.models
import cognee.modules.users.models
from cognee.modules.integrations.sync_policy.models import IntegrationSyncPolicy

TABLE = "integration_sync_policies"
VERSIONS = Path(cognee.__file__).parent / "alembic/versions"
CREATES = "91e29f0d0467_add_integration_sync_policies.py"
WITHOUT_INTERVAL = "e4b8d2f6a0c3_sync_policy_without_interval.py"


def _migration(name=CREATES):
    spec = importlib.util.spec_from_file_location("sync_policies_migration", VERSIONS / name)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _engine(path):
    """A database with the tables the policies point to: SQLite makes the table anew for the
    second migration, and reads the foreign keys for it."""
    engine = sa.create_engine(f"sqlite:///{path}")
    with engine.begin() as connection:
        for table in ("principals", "users", "integration_credentials"):
            connection.execute(sa.text(f"CREATE TABLE {table} (id CHAR(32) PRIMARY KEY)"))
    return engine


def _run(engine, step):
    with engine.begin() as connection, Operations.context(MigrationContext.configure(connection)):
        step()


def _shape(engine):
    inspector = sa.inspect(engine)
    columns = sorted(
        (c["name"], str(c["type"]), c["nullable"], str(c["default"]))
        for c in inspector.get_columns(TABLE)
    )
    indexes = sorted(
        (
            index["name"],
            tuple(index["column_names"]),
            bool(index["unique"]),
            str(index.get("dialect_options", {}).get("sqlite_where")),
        )
        for index in inspector.get_indexes(TABLE)
    )
    foreign_keys = sorted(
        (tuple(fk["constrained_columns"]), fk["referred_table"], fk["options"].get("ondelete"))
        for fk in inspector.get_foreign_keys(TABLE)
    )
    return columns, indexes, foreign_keys


def test_the_migrations_create_what_the_model_declares(tmp_path):
    from_model = sa.create_engine(f"sqlite:///{tmp_path}/model.db")
    from_migration = _engine(tmp_path / "migration.db")
    IntegrationSyncPolicy.__table__.create(from_model)

    _run(from_migration, _migration().upgrade)
    _run(from_migration, _migration(WITHOUT_INTERVAL).upgrade)

    assert _shape(from_migration) == _shape(from_model)


def test_the_migration_finishes_a_half_applied_upgrade_and_reverses(tmp_path):
    engine = sa.create_engine(f"sqlite:///{tmp_path}/migration.db")
    migration = _migration()
    _run(engine, migration.upgrade)
    complete = _shape(engine)
    with engine.begin() as connection:
        connection.execute(sa.text("DROP INDEX ix_integration_sync_policies_due"))
    assert _shape(engine) != complete

    _run(engine, migration.upgrade)
    assert _shape(engine) == complete

    _run(engine, migration.downgrade)
    assert not sa.inspect(engine).has_table(TABLE)
    # Reversing a database that is already reversed is a no-op.
    _run(engine, migration.downgrade)


def test_a_policy_without_an_interval_is_deleted_by_the_downgrade_only(tmp_path):
    engine = _engine(tmp_path / "migration.db")
    migration = _migration(WITHOUT_INTERVAL)
    _run(engine, _migration().upgrade)
    before = _shape(engine)
    # Twice: a second run finds the column as it should be.
    _run(engine, migration.upgrade)
    _run(engine, migration.upgrade)
    insert = sa.text(
        f"INSERT INTO {TABLE} (id, principal_id, interval_minutes, weekdays, timezone, created_at,"
        " updated_at) VALUES (:id, :id, :minutes, '[]', 'UTC', '2026-12-27', '2026-12-27')"
    )
    with engine.begin() as connection:
        connection.execute(insert, [{"id": "a", "minutes": 60}, {"id": "b", "minutes": None}])

    _run(engine, migration.downgrade)

    assert _shape(engine) == before
    with engine.connect() as connection:
        assert connection.execute(sa.text(f"SELECT id FROM {TABLE}")).scalars().all() == ["a"]
