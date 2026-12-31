"""The migration makes the table the model declares, and can run twice and backwards."""

import importlib.util
from pathlib import Path

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

import cognee
from cognee.modules.users.models import SourceWish

TABLE = "source_wishes"
FILE = Path(cognee.__file__).parent / "alembic/versions/b6e1d9a4c372_add_source_wishes.py"


def _shape(engine):
    found = sa.inspect(engine)
    columns = [
        (one["name"], str(one["type"]), one["nullable"], one["primary_key"])
        for one in found.get_columns(TABLE)
    ]
    keys = [
        (one["constrained_columns"], one["referred_table"], one["options"])
        for one in found.get_foreign_keys(TABLE)
    ]
    return columns, keys


def test_the_table_is_that_of_the_model(tmp_path):
    spec = importlib.util.spec_from_file_location("source_wishes_migration", FILE)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    of_model = sa.create_engine(f"sqlite:///{tmp_path}/model.db")
    migrated = sa.create_engine(f"sqlite:///{tmp_path}/migrated.db")
    SourceWish.__table__.create(of_model)

    def run(step):
        with migrated.begin() as raw, Operations.context(MigrationContext.configure(raw)):
            step()

    for _ in range(2):
        run(migration.upgrade)
    assert _shape(migrated) == _shape(of_model)
    for _ in range(2):
        run(migration.downgrade)
    assert TABLE not in sa.inspect(migrated).get_table_names()
