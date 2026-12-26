"""The migrations to the admin level (e3c9a6f1d425) and to account approval (a7d4e1c9b382).

Run on a database of the schema before both.

The rows are what a server in use has: a team with its owner, an admin, a read-only member, a
plain member and an agent, roles, a dataset shared with the whole team by a plain member, and an
API key. Nobody may gain a right, and only what the name "admin" gave a role is written down.
"""

import asyncio
import pathlib
from datetime import datetime, timezone
from uuid import UUID, uuid4

import pytest
from sqlalchemy import MetaData, insert, select

import cognee
from cognee.modules.migrations.startup import run_relational_downgrade, run_relational_migrations

BEFORE = "d2b8f5e0c314"
# With account approval (a7d4e1c9b382), system accounts and access requests on top.
AFTER = "f4c1b7a9e256"
NEW_COLUMNS = {"mcp_admin", "account_status", "kind", "name", "api_access", "renews_keys"}
ALL = {"manage_users", "grant_capabilities", "revoke_capabilities"}
PEOPLE = ("owner", "admin", "reader", "member", "lead", "helper", "outsider", "agent")


@pytest.fixture(autouse=True)
def _own_database(tmp_path):
    from cognee.base_config import get_base_config
    from cognee.infrastructure.databases.relational.create_relational_engine import (
        create_relational_engine,
    )

    previous_root = get_base_config().system_root_directory
    cognee.config.system_root_directory(str(tmp_path))
    pathlib.Path(tmp_path, "databases").mkdir()
    create_relational_engine.cache_clear()
    yield
    cognee.config.system_root_directory(previous_root)
    create_relational_engine.cache_clear()


def _engine():
    from cognee.infrastructure.databases.relational import get_relational_engine

    return get_relational_engine()


async def _tables(connection) -> dict:
    metadata = MetaData()
    await connection.run_sync(metadata.reflect)
    return metadata.tables


async def _seed() -> dict[str, UUID]:
    """Written through the tables as they are, since the models are already the new ones."""
    ids = {name: uuid4() for name in (*PEOPLE, "team", "admins", "leads", "helpers", "dataset")}
    now = datetime.now(timezone.utc)
    async with _engine().engine.begin() as connection:
        tables = await _tables(connection)
        # SQLite keeps an id as text and reflects it as such.
        as_text = connection.dialect.name == "sqlite"

        def stored(value):
            return value.hex if as_text and isinstance(value, UUID) else value

        async def add(table: str, **values) -> None:
            await connection.execute(
                insert(tables[table]).values({k: stored(v) for k, v in values.items()})
            )

        for name in PEOPLE:
            await add("principals", id=ids[name], type="user", created_at=now)
            await add(
                "users",
                id=ids[name],
                email=f"{name}@example.com",
                hashed_password="x",
                is_active=True,
                is_superuser=False,
                is_verified=True,
                **({"parent_user_id": ids["owner"]} if name == "agent" else {}),
            )
        await add("principals", id=ids["team"], type="tenant", created_at=now)
        await add("tenants", id=ids["team"], name="Example", owner_id=ids["owner"])
        limits = {"reader": {"access": "read", "mcp_scope": "off"}, "admin": {"mcp_scope": "write"}}
        for name in ("owner", "admin", "reader", "member", "lead", "helper"):
            await add(
                "user_tenants",
                user_id=ids[name],
                tenant_id=ids["team"],
                created_at=now,
                **limits.get(name, {}),
            )
        grant = {"tenant_id": ids["team"], "capability": "manage_users", "created_at": now}
        await add("principal_capabilities", principal_id=ids["admin"], **grant)
        # One role passes by its name and holds one of the rows already; the others do not pass.
        for role, name, person in (
            ("admins", "admin", "lead"),
            ("helpers", "administrators", "helper"),
        ):
            await add("principals", id=ids[role], type="role", created_at=now)
            await add("roles", id=ids[role], name=name, tenant_id=ids["team"])
            await add("user_roles", user_id=ids[person], role_id=ids[role], created_at=now)
        await add("principal_capabilities", principal_id=ids["admins"], **grant)

        await add(
            "datasets",
            id=ids["dataset"],
            name="notes",
            owner_id=ids["member"],
            tenant_id=ids["team"],
            created_at=now,
        )
        permission_id = uuid4()
        await add("permissions", id=permission_id, name="read", created_at=now)
        await add(
            "acls",
            id=uuid4(),
            principal_id=ids["team"],
            permission_id=permission_id,
            dataset_id=ids["dataset"],
            created_at=now,
        )
        await add("user_api_key", id=uuid4(), user_id=ids["member"], api_key="stored", label="x")
    return ids


async def _rows(*tables: str) -> dict[str, list]:
    """Every row of the tables, without the columns these migrations add."""
    async with _engine().engine.connect() as connection:
        reflected = await _tables(connection)
        found = {}
        for table in tables:
            columns = [c for c in reflected[table].columns if c.name not in NEW_COLUMNS]
            rows = (await connection.execute(select(*columns))).all()
            found[table] = sorted(map(str, rows))
        return found


async def _rights(ids) -> dict[str, set[str]]:
    from cognee.modules.users.permissions.methods import get_effective_capabilities

    return {name: await get_effective_capabilities(ids[name], ids["team"]) for name in PEOPLE}


KEPT = ("users", "tenants", "roles", "user_roles", "user_tenants", "datasets", "acls")


def test_nobody_gains_or_loses_a_right():
    async def _run():
        await run_relational_migrations(BEFORE)
        ids = await _seed()
        before = await _rows(*KEPT, "user_api_key")
        await run_relational_migrations(AFTER)

        assert await _rows(*KEPT, "user_api_key") == before
        # The models are those of the newest schema.
        await run_relational_migrations("head")
        nothing = set()
        assert await _rights(ids) == {
            "owner": ALL,
            "admin": {"manage_users"},
            # Was let through by the name of their role, and now is by its rows.
            "lead": ALL,
            "helper": nothing,
            "reader": nothing,
            "member": nothing,
            "outsider": nothing,
            "agent": nothing,
        }

        from cognee.modules.users.methods import get_user
        from cognee.modules.users.team_access import get_mcp_level, get_own_level

        levels = {}
        for name in ("owner", "admin", "lead", "reader", "member", "agent"):
            user = await get_user(ids[name])
            levels[name] = (
                await get_own_level(user, ids["team"]),
                await get_mcp_level(user, ids["team"]),
            )
        # No AI tool manages a team until the owner says so.
        assert levels == {
            "owner": ("admin", "write"),
            "admin": ("admin", "write"),
            "lead": ("admin", "write"),
            "reader": ("read", "off"),
            "member": ("write", "write"),
            "agent": ("write", "write"),
        }

    asyncio.run(_run())


def test_it_can_run_again_and_back():
    async def _run():
        await run_relational_migrations(BEFORE)
        ids = await _seed()
        await run_relational_migrations(AFTER)
        grants = await _rows("principal_capabilities")
        # 1 of the admin and 3 of the role, one of which was there before.
        assert len(grants["principal_capabilities"]) == 4

        await run_relational_downgrade(BEFORE)
        async with _engine().engine.connect() as connection:
            tables = await _tables(connection)
        assert "mcp_admin" not in tables["user_tenants"].columns
        assert not NEW_COLUMNS - {"name"} & set(tables["users"].columns.keys())
        assert not {"access_events", "team_join_requests", "access_requests"} & tables.keys()
        assert await _rows("principal_capabilities") == grants

        await run_relational_migrations(AFTER)
        assert await _rows("principal_capabilities") == grants
        assert (await _rights(ids))["lead"] == ALL

    asyncio.run(_run())
