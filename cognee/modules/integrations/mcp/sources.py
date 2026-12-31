"""Registering MCP servers as data sources, for those who run the server.

What an administrator writes is kept at once, before they leave for the sign-in of the service:
a new one as a draft, a change of one in use as ``pending``, beside what counts. It counts once
it is saved.
"""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from typing import Any
from uuid import UUID, uuid4

from sqlalchemy import select

from cognee.exceptions import CogneeConfigurationError
from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.integrations.credentials import (
    count_active_credentials,
    decrypt_token_payload,
    revoke_credentials_of_providers,
)
from cognee.modules.integrations.models.McpSource import McpSource
from cognee.modules.integrations.outbound import OutboundHttpDisabledError
from cognee.modules.notifications.secret_box import lock, unlock
from cognee.modules.notifications.tools import find_fields, sounds_deleting
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.approval.history import Action, record_event, record_setting
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import SettingEvent

from .accounts import keep_account, list_teams, look_at, tell_service
from .errors import McpSourceError, UnfinishedSourceError, to_source_error
from .icons import find_icon
from .images import forget_other_images, keep_image
from .integration import (
    McpIntegration,
    get_mcp_integration,
    is_connected,
    load_mcp_sources,
    to_account,
)
from .known import suggest
from .link import McpLink
from .reading import try_out
from .wish import Bring, McpWish


async def _get(session, source_id: UUID, *, for_update: bool = False) -> McpSource:
    row = await session.get(McpSource, source_id, with_for_update=for_update)
    if row is None:
        raise EntityNotFoundError(message="There is no such data source.")
    return row


def _record(session, action: Action, name: str, requester: User) -> None:
    record_event(session, action, actor=requester, details={"subject": name})


async def _read(source_id: UUID, requester: User) -> McpSource:
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        return await _get(session, source_id)


def _written(row: McpSource) -> McpWish:
    """What the administrators see in the form: what is not saved, else what counts."""
    return McpWish.model_validate((row.pending or {}).get("wish") or row.wish)


async def _get_team_account(row: McpSource, user: User):
    integration = get_mcp_integration(row.id)
    if integration is None or integration.wish.whose != "team":
        return None
    return await integration.get_credential(user)


async def _describe(row: McpSource, accounts: dict[str, int], user: User) -> dict[str, Any]:
    wish = McpWish.model_validate(row.wish or row.pending["wish"])
    team_account = await _get_team_account(row, user)
    has_ended = team_account is not None and team_account.revoked_by == "provider"
    key_set = "key" in (row.pending or {}) or (
        wish.sign_in == "key" and wish.whose == "team" and is_connected(team_account)
    )
    pending = row.pending if row.state != "draft" else None
    return {
        **wish.model_dump(),
        "id": row.id,
        "state": row.state,
        "trouble": "ended" if has_ended else row.trouble,
        "accounts": accounts.get(str(row.id), 0),
        "key_set": key_set,
        "changed": {"by_email": row.changed_by, "at": row.changed_at},
        "pending": pending and McpWish.model_validate(pending["wish"]).model_dump(),
    }


async def list_sources(requester: User) -> dict[str, Any]:
    await require_administrator(requester)
    accounts = await count_active_credentials()
    async with get_relational_engine().get_async_session() as session:
        rows = list(await session.scalars(select(McpSource).order_by(McpSource.created_at)))
    teams = await list_teams()
    return {
        "sources": [await _describe(row, accounts, requester) for row in rows],
        "teams": [{"id": id_, "name": name} for id_, name in teams.items()],
    }


def _to_checked(found: dict[str, Any] | None) -> dict[str, Any] | None:
    if found is None:
        return None
    guess = suggest(found["tools"])
    # What was looked at before "deletes" was kept does not have it.
    tools = [
        {"deletes": not one["reads"] and sounds_deleting(one["name"]), **one}
        for one in found["tools"]
    ]
    return {**found, "tools": tools, "suggest": guess and guess.model_dump()}


async def get_checked(source_id: UUID, requester: User) -> dict[str, Any] | None:
    """What was offered when somebody last looked. None when nobody has got that far."""
    row = await _read(source_id, requester)
    return _to_checked(row.pending.get("checked") if row.pending else row.checked)


async def _get_payload(row: McpSource, requester: User) -> dict[str, Any] | None:
    """What the check was made with, else the account in use. None when there is none."""
    wish, pending = _written(row), row.pending or {}
    if wish.sign_in == "none":
        return {}
    checked = _get_checked_payload(pending)
    if checked is not None:
        return checked
    integration = get_mcp_integration(row.id)
    if integration is None or not _is_same_service(integration.wish, wish):
        return None
    credential = await integration.get_credential(requester)
    return decrypt_token_payload(credential) if is_connected(credential) else None


def _is_same_service(one: McpWish, other: McpWish) -> bool:
    return (one.address, one.sign_in) == (other.address, other.sign_in)


async def _look(
    address: str, payload: dict[str, Any], *, wants_icon: bool
) -> tuple[dict[str, Any], str | None]:
    """What is offered there, and a picture for it if one is wanted and found."""
    found = await look_at(address, payload)
    named = found.pop("icons")
    return found, await find_icon(address, named) if wants_icon else None


async def _keep(
    source_id: UUID,
    wish: McpWish,
    requester: User,
    *,
    is_new: bool,
    icon: str | None = None,
    **parts: Any,
) -> str | None:
    """Keep what is written as not saved, with ``parts`` of ``McpSource.pending``.

    ``icon`` is a picture that was found. Returns the address of the picture there is now.
    """
    async with get_relational_engine().get_async_session() as session:
        if is_new:
            row = McpSource(id=source_id, state="draft", changed_by=requester.email)
            session.add(row)
            await session.flush()
        else:
            row = await _get(session, source_id, for_update=True)
        image = await keep_image(session, row.id, icon or wish.image)
        if icon:
            parts["found_image"] = image
        row.pending = {"wish": wish.model_copy(update={"image": image}).to_json(), **parts}
        if row.state == "draft":
            row.changed_by, row.changed_at = requester.email, datetime.now(timezone.utc)
        await session.commit()
    return image


async def check(
    source_id: UUID | None,
    wish: McpWish,
    key: str,
    requester: User,
    session_id: str,
    *,
    image_removed: bool = False,
) -> dict[str, Any]:
    """Look what stands at the address, and keep what is written.

    Returns the "id", the "image" there is now, and "checked", or else "leave", the page of the
    service to go to first. What stands there is looked at when the browser comes back
    (``finish_check``). An empty ``key`` is the one there is, while the address is the same.
    Without a picture one is looked for, unless the administrator removed it (``image_removed``).

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        McpSourceError: If it does not work. Then nothing of this is kept.
    """
    await require_administrator(requester)
    row = await _read(source_id, requester) if source_id else None
    is_new, source_id = row is None, source_id or uuid4()
    is_same = row is not None and _is_same_service(_written(row), wish)
    before = (row.pending or {}) if row else {}
    pending = before if is_same else {}
    # What was found, and said of the picture, before the browser left and came back.
    kept = {one: before[one] for one in ("found_image", "image_removed") if one in before}
    if image_removed:
        kept["image_removed"] = True
    if (
        wish.image
        and wish.image == kept.get("found_image")
        and wish.address != _written(row).address
    ):
        # It was found for another service.
        wish = wish.model_copy(update={"image": None})
    try:
        if wish.sign_in == "browser":
            from .login import Login, start_login

            leave = await start_login(
                Login.new(wish.address, str(requester.id)),
                session_id,
                {"for": "check", "source": str(source_id)},
            )
            # Until the browser is back, what was there before still counts.
            parts = {one: pending[one] for one in ("login", "checked") if one in pending}
            image = await _keep(source_id, wish, requester, is_new=is_new, **kept, **parts)
            return {"id": source_id, "leave": leave, "image": image, "checked": None}
        payload: dict[str, Any] | None = {}
        if wish.sign_in == "key":
            payload = {"key": key} if key else None
            if payload is None and is_same:
                payload = await _get_payload(row, requester)
            if payload is None:
                raise McpSourceError("wrong_key", "A key is missing.")
        parts = {"key": lock(payload["key"])} if payload else {}
        found, icon = await _look(wish.address, payload, wants_icon=_wants_icon(wish, kept))
    except OutboundHttpDisabledError:
        raise
    except CogneeConfigurationError as error:
        raise to_source_error(error) from error
    parts = {**kept, **parts, "checked": found}
    image = await _keep(source_id, wish, requester, is_new=is_new, icon=icon, **parts)
    return {"id": source_id, "leave": None, "image": image, "checked": _to_checked(found)}


def _wants_icon(wish: McpWish, pending: dict[str, Any]) -> bool:
    return not wish.image and not pending.get("image_removed")


async def _keep_login(
    source_id: UUID, login: dict[str, str], found: dict[str, Any], icon: str | None
) -> None:
    async with get_relational_engine().get_async_session() as session:
        row = await _get(session, source_id, for_update=True)
        if row.pending is None or row.pending["wish"]["address"] != login["address"]:
            raise EntityNotFoundError(message="These changes were dropped meanwhile.")
        pending = {**row.pending, "login": login, "checked": found}
        if icon and _wants_icon(_written(row), pending):
            image = await keep_image(session, row.id, icon)
            pending["found_image"] = image
            pending["wish"] = {**pending["wish"], "image": image}
        row.pending = pending
        await session.commit()


async def finish_check(source_id: UUID, login: dict[str, str], requester: User) -> None:
    """The second half of ``check``, back from the page of the service."""
    row = await _read(source_id, requester)
    pending = row.pending or {}
    wants_icon = _wants_icon(_written(row), pending)
    found, icon = await _look(login["address"], {"login": login}, wants_icon=wants_icon)
    before = pending.get("login")
    await _keep_login(row.id, login, found, icon)
    if before:
        await _end_login(before)


async def _end_login(login: dict[str, str]) -> None:
    from .login import Login, end_login

    await end_login(Login(**login))


@asynccontextmanager
async def _open(source_id: UUID, requester: User) -> AsyncIterator[tuple[McpWish, McpLink]]:
    row = await _read(source_id, requester)
    payload = await _get_payload(row, requester)
    if payload is None:
        raise McpSourceError("refused", "Nobody has signed in there for this.")
    wish = _written(row)
    async with McpLink(wish.address, to_account(payload)) as link:
        yield wish, link


async def call_tool(
    source_id: UUID, tool: str, values: dict[str, str], requester: User
) -> dict[str, Any]:
    """Run a tool that does not say that it writes, and say what stands where in its answer.

    Raises:
        McpSourceError: If the tool does not run with these values, or writes.
    """
    from cognee.modules.notifications.tools import describe_tool

    async with _open(source_id, requester) as (_, link):
        tools = {one["name"]: describe_tool(one) for one in await link.list_tools()}
        if tool not in tools or tools[tool]["reads"] is False:
            raise McpSourceError("tool_fails", "This tool cannot be tried.")
        answer = await link.call(tool, values)
    return {"count": _count(answer), "found": find_fields(answer)}


def _count(answer: Any) -> int:
    """How many things came: the entries of the first list, or the one thing."""
    if isinstance(answer, list):
        return len(answer)
    if isinstance(answer, dict):
        lists = [value for value in answer.values() if isinstance(value, list)]
        return len(lists[0]) if lists else int(bool(answer))
    return 1


async def try_bringing(source_id: UUID, bring: Bring, requester: User) -> list[dict[str, Any]]:
    """The first few documents that would come. None is kept."""
    if not bring.is_complete():
        raise UnfinishedSourceError("It is not chosen yet where everything stands.")
    async with _open(source_id, requester) as (_, link):
        return await try_out(link, bring)


async def _require_usable(row: McpSource, wish: McpWish) -> None:
    if not wish.name.strip():
        raise UnfinishedSourceError("A name is missing.")
    if wish.bring is None and not wish.tools:
        raise UnfinishedSourceError("Choose a tool, or what is brought.")
    if wish.bring is not None and not wish.bring.is_complete():
        raise UnfinishedSourceError("It is not chosen yet where everything stands.")
    if wish.sign_in == "none" and wish.whose != "team":
        raise UnfinishedSourceError("Without a sign-in there is one account for a team.")
    if (wish.whose == "team") != (wish.team_id is not None):
        raise UnfinishedSourceError("One account for a team needs the team.")
    if wish.team_id is not None and wish.team_id not in await list_teams():
        raise UnfinishedSourceError("There is no such team.")
    was_checked = (row.pending or {}).get("checked") and _is_same_service(_written(row), wish)
    is_unchanged = row.wish is not None and _is_same_service(McpWish.model_validate(row.wish), wish)
    if not was_checked and not is_unchanged:
        raise UnfinishedSourceError("The address was not checked.")


async def save(source_id: UUID, wish: McpWish, requester: User) -> None:
    """Put it to use as it is written.

    The accounts end when the address, the sign-in, or whose account it is has changed. The one
    of a team is then the one the check was made with.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        UnfinishedSourceError: If something is missing, or was not checked.
    """
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        row = await _get(session, source_id, for_update=True)
        await _require_usable(row, wish)
        before = McpWish.model_validate(row.wish) if row.wish else None
        pending = row.pending or {}
        image = await keep_image(session, row.id, wish.image)
        wish = wish.model_copy(update={"name": wish.name.strip(), "image": image})
        await forget_other_images(session, row.id, {image})
        row.wish = wish.to_json()
        row.checked = pending.get("checked") or row.checked
        row.pending, row.trouble = None, None
        row.state = "on" if row.state == "draft" else row.state
        row.changed_by, row.changed_at = requester.email, datetime.now(timezone.utc)
        if before is None:
            _record(session, "mcp_source_added", wish.name, requester)
        else:
            event = SettingEvent("mcp_source_changed", requester, subject=wish.name)
            record_setting(session, event, before.to_json(), wish.to_json())
        await session.commit()
        checked = row.checked
    payload = _get_checked_payload(pending)
    moved = before is not None and before.account_of() != wish.account_of()
    if moved:
        integration = get_mcp_integration(source_id)
        if payload is None and wish.whose == before.whose == "team":
            # Only the team is another one.
            credential = await integration.get_credential(requester)
            payload = decrypt_token_payload(credential) if is_connected(credential) else None
        await _end_accounts(integration, keep=payload)
    if payload is None and wish.sign_in == "none" and (before is None or moved):
        payload = {}
    await load_mcp_sources()
    if payload is None:
        return
    if wish.whose == "team":
        integration = get_mcp_integration(source_id)
        await keep_account(integration, requester, payload, checked["account"], wish.reach)
    elif "login" in payload:
        # Everybody connects their own, the administrator as well.
        await _end_login(payload["login"])


def _get_checked_payload(pending: dict[str, Any]) -> dict[str, Any] | None:
    if "login" in pending:
        return {"login": pending["login"]}
    return {"key": unlock(pending["key"])} if "key" in pending else None


async def _end_accounts(integration: McpIntegration, keep: dict[str, Any] | None = None) -> None:
    """End them all. The sign-in ``keep`` stays one at the service: it goes on elsewhere."""
    for credential in await revoke_credentials_of_providers([integration.provider]):
        if keep is None or decrypt_token_payload(credential) != keep:
            await tell_service(integration, credential)


async def drop_changes(source_id: UUID, requester: User) -> None:
    """Forget what was not saved. A draft is removed with ``remove``."""
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        row = await _get(session, source_id, for_update=True)
        if row.state == "draft" or row.pending is None:
            return
        pending, row.pending = row.pending, None
        await forget_other_images(session, row.id, {row.wish["image"]})
        await session.commit()
    if "login" in pending:
        await _end_login(pending["login"])


async def turn(source_id: UUID, on: bool, requester: User) -> None:
    """Off keeps the accounts and what is set, and nobody uses it meanwhile."""
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        row = await _get(session, source_id, for_update=True)
        if row.state == "draft":
            raise UnfinishedSourceError("It was not saved yet.")
        if (row.state == "on") == on:
            return
        row.state = "on" if on else "off"
        action = "mcp_source_turned_on" if on else "mcp_source_turned_off"
        _record(session, action, row.wish["name"], requester)
        await session.commit()
    await load_mcp_sources()


async def remove(source_id: UUID, requester: User) -> None:
    """End its accounts and forget it. What they brought stays."""
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        row = await _get(session, source_id, for_update=True)
        pending = row.pending or {}
        if row.state != "draft":
            _record(session, "mcp_source_removed", row.wish["name"], requester)
        await forget_other_images(session, row.id, set())
        await session.delete(row)
        await session.commit()
    integration = get_mcp_integration(source_id)
    if integration is not None:
        await _end_accounts(integration)
    if "login" in pending:
        await _end_login(pending["login"])
    await load_mcp_sources()
