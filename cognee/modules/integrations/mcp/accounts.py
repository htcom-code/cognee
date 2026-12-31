"""The accounts at MCP servers: the one of a team, or everybody's own."""

import re
from datetime import datetime, timezone
from itertools import chain, count
from typing import Any
from uuid import UUID

from sqlalchemy import select

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.models import Dataset
from cognee.modules.integrations.background import spawn_background
from cognee.modules.integrations.credentials import (
    REVOKED_BY_OWNER,
    count_active_credentials,
    decrypt_token_payload,
    revoke_credential_by_account,
    update_provider_metadata,
    upsert_credential,
)
from cognee.modules.integrations.ingestion import dataset_summary
from cognee.modules.integrations.models.IntegrationCredential import IntegrationCredential
from cognee.modules.notifications.errors import SendingError
from cognee.modules.users.approval.administrators import is_administrator, require_administrator
from cognee.modules.users.models import Tenant, User
from cognee.modules.users.team_access.levels import (
    is_limited_to_reading,
    may_write_in_team,
    require_more_than_reading,
)
from cognee.shared.logging_utils import get_logger

from .errors import McpSourceError, UnfinishedSourceError, to_source_error
from .integration import (
    SELECTION_KEY,
    McpIntegration,
    is_connected,
    list_mcp_integrations,
    record_source_event,
    to_account,
)
from .known import find_account, know
from .link import McpLink
from .wish import McpWish, Reach

logger = get_logger("mcp_accounts")


async def list_teams() -> dict[str, str]:
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(select(Tenant.id, Tenant.name).order_by(Tenant.name))
        return {str(id_): name for id_, name in rows}


def list_visible(user: User) -> list[McpIntegration]:
    """Those that are on. One of a team only who works in it sees, and who runs the server."""
    return [
        one
        for one in list_mcp_integrations()
        if one.is_on and (one.is_used_by(user) or is_administrator(user))
    ]


async def is_out_of_reach(user: User, team_id: UUID | None) -> bool:
    """Whether the account of a team is nothing for ``user`` to look after from where they work.

    An administrator looks after those of other teams, but not where they may only read.
    """
    return team_id != user.tenant_id and await is_limited_to_reading(user, team_id)


async def _get_changeable(source_id: UUID, user: User) -> McpIntegration:
    """One whose account ``user`` may connect, change or end.

    Raises:
        EntityNotFoundError: If the user sees no such source.
        PermissionDeniedError: If it is of a team, and the user no administrator, or somebody who
            may only read there or in the team they work in.
    """
    found = next((one for one in list_visible(user) if one.source_id == source_id), None)
    if found is None:
        raise EntityNotFoundError(message="There is no such data source.")
    if found.wish.whose == "team":
        await require_administrator(user)
        await require_more_than_reading(user, user.tenant_id, UUID(found.wish.team_id))
    return found


def get_reach(integration: McpIntegration, credential: IntegrationCredential) -> Reach:
    """Writing takes the administrator and whoever connected the account."""
    chosen = (credential.provider_metadata or {}).get("reach")
    return "write" if integration.wish.reach == chosen == "write" else "read"


async def _describe_account(
    integration: McpIntegration, credential: IntegrationCredential, user: User
) -> dict[str, Any]:
    kept = credential.provider_metadata or {}
    name = integration.dataset_name(credential) if integration.fills_dataset else None
    dataset_id, items = await dataset_summary(credential, name) if name else (None, 0)
    looks_after = integration.wish.whose == "each" or is_administrator(user)
    return {
        "account": credential.account_label,
        "by_email": kept["connected_by"],
        "at": kept["connected_at"],
        "reach": get_reach(integration, credential),
        "last_at": credential.last_synced_at,
        "items": items if dataset_id else None,
        "dataset": {"id": dataset_id, "name": name} if dataset_id else None,
        "ended": not is_connected(credential),
        "source_id": credential.id if integration.fills_dataset and looks_after else None,
    }


async def list_cards(user: User) -> dict[str, Any]:
    teams = await list_teams()
    counts = await count_active_credentials() if is_administrator(user) else None
    may_write = await may_write_in_team(user)
    cards = []
    for one in list_visible(user):
        wish = one.wish
        if wish.whose == "team" and await is_out_of_reach(user, UUID(wish.team_id)):
            continue
        credential = await one.get_credential(user)
        # One the person or an administrator ended is no account any more.
        if credential is not None and credential.revoked_by == REVOKED_BY_OWNER:
            credential = None
        team = {"id": wish.team_id, "name": teams.get(wish.team_id, "")}
        mine = credential and await _describe_account(one, credential, user)
        if mine and not may_write:
            mine["reach"] = "read"
        cards.append(
            {
                "id": one.source_id,
                "name": wish.name,
                "image": wish.image,
                "sign_in": wish.sign_in,
                "whose": wish.whose,
                "team": team if wish.whose == "team" else None,
                "reach": wish.reach if may_write else "read",
                "brings": one.fills_dataset,
                "mine": mine,
                "accounts": None if counts is None else counts.get(one.provider, 0),
            }
        )
    cards.sort(key=lambda card: card["name"].casefold())
    return {"cards": cards, "administers": is_administrator(user), "may_write": may_write}


async def look_at(address: str, payload: dict[str, Any]) -> dict[str, Any]:
    """What is offered at an address to an account: "tools", as they describe themselves,
    "known", "account", and "icons" as the server names them.

    Raises:
        McpSourceError: If it does not answer, takes the account not, or offers nothing.
    """
    from cognee.modules.notifications.mcp_client import check_address
    from cognee.modules.notifications.tools import describe_tool

    try:
        check_address(address)
    except SendingError as error:
        raise to_source_error(error) from error
    async with McpLink(address, to_account(payload)) as link:
        tools = [describe_tool(tool) for tool in await link.list_tools()]
        if not tools:
            raise McpSourceError("no_tools", "The MCP server offers this account no tools.")
        known = know(tools)
        account = await find_account(link, known) if payload else None
        icons = link.icons
    return {"tools": tools, "known": known, "account": account, "icons": icons}


async def _get_team_owner(team_id: str) -> UUID:
    async with get_relational_engine().get_async_session() as session:
        team = await session.get(Tenant, UUID(team_id))
    if team is None:
        raise UnfinishedSourceError("There is no such team.")
    return team.owner_id


async def _find_dataset_name(wish: McpWish, holder: str, owner_id: UUID) -> str:
    """``Outline_Harbor``, with a number when another dataset of the owner has that name.

    One that another account will fill counts too: it exists only after the first sync.
    """
    # A dataset name may hold neither spaces nor dots.
    name = "_".join(re.sub(r"\W+", "_", part).strip("_") for part in (wish.name, holder))
    async with get_relational_engine().get_async_session() as session:
        taken = set(await session.scalars(select(Dataset.name).where(Dataset.owner_id == owner_id)))
        others = await session.scalars(
            select(IntegrationCredential.provider_metadata).where(
                IntegrationCredential.user_id == owner_id
            )
        )
        taken |= {(kept or {}).get("dataset_name") for kept in others}
    numbered = (f"{name}_{number}" for number in count(2))
    return next(one for one in chain([name], numbered) if one not in taken)


async def keep_account(
    integration: McpIntegration,
    user: User,
    payload: dict[str, Any],
    label: str | None,
    reach: Reach,
) -> IntegrationCredential:
    """Work with this account from now on. The one before it ends at the service.

    What an account of a team brings belongs to the owner of the team, so that it stays the
    same dataset whoever connects the account.
    """
    wish = integration.wish
    before = await integration.get_credential(user)
    old = decrypt_token_payload(before) if is_connected(before) else {}
    kept = (before.provider_metadata or {}) if before else {}
    if wish.whose == "team":
        owner_id = before.user_id if before else await _get_team_owner(wish.team_id)
        holder = (await list_teams())[wish.team_id]
    else:
        owner_id, holder = user.id, user.email
    metadata = {
        "reach": reach if wish.reach == "write" else "read",
        "connected_by": user.email,
        "connected_at": datetime.now(timezone.utc).isoformat(),
        "dataset_name": kept.get("dataset_name")
        or await _find_dataset_name(wish, holder, owner_id),
    }
    if SELECTION_KEY not in kept:
        metadata[SELECTION_KEY] = []
    credential = await upsert_credential(
        provider=integration.provider,
        user_id=owner_id,
        workspace_id=UUID(wish.team_id) if wish.whose == "team" else None,
        provider_account_id=integration.get_account_id(user),
        token_payload=payload,
        account_label=label,
        auth_type={"browser": "oauth2", "key": "api_key", "none": "none"}[wish.sign_in],
        provider_metadata=metadata,
    )
    if "login" in old and old != payload:
        await _end_login(old["login"])
    await record_source_event("mcp_source_connected", wish.name, user)
    if integration.fills_dataset:
        spawn_background(
            integration.sync_now(credential), description="First sync of an MCP source"
        )
    return credential


async def _end_login(login: dict[str, str]) -> None:
    from .login import Login, end_login

    await end_login(Login(**login))


async def connect(
    source_id: UUID, reach: Reach, key: str, user: User, session_id: str
) -> str | None:
    """Connect the own account, or that of the team for who runs the server.

    Returns the page of the service to go to, when the sign-in is in the browser.

    Raises:
        PermissionDeniedError: If it is the account of a team, and the user no administrator.
        EntityNotFoundError: If the user sees no such source.
        McpSourceError: If the service does not take it.
    """
    integration = await _get_changeable(source_id, user)
    wish = integration.wish
    if wish.sign_in == "browser":
        from .login import Login, start_login

        data = {"for": "account", "source": str(source_id), "reach": reach}
        return await start_login(Login.new(wish.address, str(user.id)), session_id, data)
    payload = {"key": key} if wish.sign_in == "key" else {}
    found = await look_at(wish.address, payload)
    await keep_account(integration, user, payload, found["account"], reach)
    return None


async def finish_connect(
    source_id: UUID, login: dict[str, str], reach: Reach, user: User
) -> IntegrationCredential:
    """The second half of ``connect``, back from the page of the service."""
    integration = await _get_changeable(source_id, user)
    payload = {"login": login}
    found = await look_at(integration.wish.address, payload)
    return await keep_account(integration, user, payload, found["account"], reach)


async def _get_connected(
    source_id: UUID, user: User
) -> tuple[McpIntegration, IntegrationCredential]:
    integration = await _get_changeable(source_id, user)
    credential = await integration.get_credential(user)
    if credential is None:
        raise EntityNotFoundError(message="No account is connected.")
    return integration, credential


async def change_reach(source_id: UUID, reach: Reach, user: User) -> None:
    integration, credential = await _get_connected(source_id, user)
    if reach == "write" and integration.wish.reach != "write":
        raise UnfinishedSourceError("Nobody may write at this data source.")
    await update_provider_metadata(
        integration.provider, credential.provider_account_id, {"reach": reach}
    )


async def end_account(source_id: UUID, user: User) -> None:
    """Disconnect it. What it brought stays."""
    integration, credential = await _get_connected(source_id, user)
    await revoke_credential_by_account(
        integration.provider, credential.provider_account_id, revoked_by=REVOKED_BY_OWNER
    )
    await integration.on_disconnected(user)
    await tell_service(integration, credential)


async def tell_service(integration: McpIntegration, credential: IntegrationCredential) -> None:
    try:
        await integration.revoke_remote(credential)
    except Exception:  # The connection is over here whatever the service answers.
        logger.exception("Could not end an account at %s", integration.provider)
