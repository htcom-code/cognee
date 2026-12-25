"""What a server administrator does with system accounts, each with its row in the history."""

import asyncio
from typing import Any, Literal
from uuid import UUID, uuid4

from fastapi import status
from sqlalchemy import and_, delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.call_log.current_call import note_call
from cognee.modules.users.api_key.create_api_key import apiKeySettings, build_api_key_row
from cognee.modules.users.api_key.get_api_keys import get_api_keys
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.approval.errors import RequestConflictError
from cognee.modules.users.approval.history import Action, record_event
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.methods.create_user import NO_PASSWORD_SENTINEL
from cognee.modules.users.models import (
    ACL,
    Permission,
    PrincipalConfiguration,
    Tenant,
    User,
    UserTenant,
)
from cognee.modules.users.models.UserApiKey import UserApiKey

from .kind import SYSTEM, is_system

Access = Literal["read", "write"]


def _describe_key(key: UserApiKey) -> dict[str, Any]:
    """A key without the key: ``label`` is its first characters."""
    return {
        "id": str(key.id),
        "name": key.name,
        "label": key.label,
        "created_at": key.created_at,
        "last_used_at": key.last_used_at,
    }


async def _get(session: AsyncSession, account_id: UUID) -> User:
    account = await session.get(User, account_id)
    if account is None or not is_system(account):
        raise EntityNotFoundError(message="There is no system account with this id.")
    return account


async def _get_team(session: AsyncSession, team_id: UUID) -> Tenant:
    team = await session.get(Tenant, team_id)
    if team is None:
        raise EntityNotFoundError(message="There is no team with this id.")
    return team


async def list_all_teams(requester: User) -> list[dict[str, str]]:
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        teams = (await session.scalars(select(Tenant).order_by(Tenant.name))).all()
    return [{"id": str(team.id), "name": team.name} for team in teams]


async def list_system_accounts(requester: User) -> list[dict[str, Any]]:
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        rows = (
            await session.execute(
                select(User, Tenant, UserTenant.access)
                .outerjoin(UserTenant, UserTenant.user_id == User.id)
                .outerjoin(Tenant, Tenant.id == UserTenant.tenant_id)
                .where(User.kind == SYSTEM)
                .order_by(User.name)
            )
        ).all()
        keys: dict[UUID, list[dict[str, Any]]] = {}
        for key in await session.scalars(
            select(UserApiKey)
            .where(UserApiKey.user_id.in_([account.id for account, _, _ in rows]))
            .order_by(UserApiKey.created_at)
        ):
            keys.setdefault(key.user_id, []).append(_describe_key(key))
    return [
        {
            "id": str(account.id),
            "name": account.name,
            "status": "active" if account.is_active else "blocked",
            "team_id": str(team.id) if team else None,
            "team": team.name if team else None,
            "access": (access or "write") if team else None,
            "api_access": account.api_access is True,
            "renews_keys": account.renews_keys is True,
            "keys": keys.get(account.id, []),
        }
        for account, team, access in rows
    ]


async def create_system_account(
    name: str, team_id: UUID, access: Access, requester: User, api_access: bool = False
) -> UUID:
    """Create an account without a password or a key in the team.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        CogneeValidationError: If the name is empty or looks like an address.
        EntityNotFoundError: If there is no such team.
        RequestConflictError: If another system account has the name.
    """
    await require_administrator(requester)
    name = name.strip()
    if not name or "@" in name:
        # An address would pass for a person's.
        raise CogneeValidationError(
            message="A system account needs a name, and not an address.",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    async with get_relational_engine().get_async_session() as session:
        team = await _get_team(session, team_id)
        account = User(
            email=f"system-{uuid4().hex}@cognee.system",
            hashed_password=NO_PASSWORD_SENTINEL,
            is_verified=True,
            kind=SYSTEM,
            name=name,
            api_access=api_access,
            tenant_id=team_id,
        )
        session.add(account)
        try:
            await session.flush()
        except IntegrityError as error:
            raise RequestConflictError("Another system account has this name.") from error
        session.add(UserTenant(user_id=account.id, tenant_id=team_id, access=access))
        record_event(session, "system_account_created", user=account, actor=requester)
        if api_access:
            record_event(session, "api_access_on", user=account, actor=requester)
        record_event(
            session, "member_added", user=account, actor=requester, team=team, access=access
        )
        account_id = account.id
        await session.commit()
    note_call(target=name)
    return account_id


async def change_system_account(
    account_id: UUID,
    requester: User,
    *,
    api_access: bool | None = None,
    renews_keys: bool | None = None,
    access: Access | None = None,
    team_id: UUID | None = None,
) -> None:
    """Change what is given. ``team_id`` is for an account that was removed from its team.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        EntityNotFoundError: If there is no such system account or team.
        RequestConflictError: If the account is in a team already, or in none to set a level in.
    """
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        account = await _get(session, account_id)
        switches: list[tuple[str, bool | None, Action, Action]] = [
            ("api_access", api_access, "api_access_on", "api_access_off"),
            ("renews_keys", renews_keys, "own_keys_on", "own_keys_off"),
        ]
        for column, value, turned_on, turned_off in switches:
            if value is None or (getattr(account, column) is True) == value:
                continue
            setattr(account, column, value)
            record_event(session, turned_on if value else turned_off, user=account, actor=requester)
        if team_id is not None:
            if account.tenant_id is not None:
                raise RequestConflictError("This system account is in a team already.")
            team = await _get_team(session, team_id)
            access = access or "read"
            account.tenant_id = team_id
            session.add(UserTenant(user_id=account_id, tenant_id=team_id, access=access))
            record_event(
                session, "member_added", user=account, actor=requester, team=team, access=access
            )
        elif access is not None:
            if account.tenant_id is None:
                raise RequestConflictError("This system account is in no team.")
            await session.execute(
                update(UserTenant)
                .where(UserTenant.user_id == account_id, UserTenant.tenant_id == account.tenant_id)
                .values(access=access)
            )
            record_event(
                session,
                "member_access_changed",
                user=account,
                actor=requester,
                team=await session.get(Tenant, account.tenant_id),
                access=access,
            )
        note_call(target=account.name)
        await session.commit()


async def issue_key(account_id: UUID, requester: User, name: str | None = None) -> dict[str, Any]:
    """A new key of the account. The answer is the only place that has it.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        EntityNotFoundError: If there is no such system account.
        RequestConflictError: If the account has as many keys as it may.
    """
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        account = await _get(session, account_id)
    return await _issue(account, requester, name)


async def _issue(account: User, actor: User, name: str | None) -> dict[str, Any]:
    if len(await get_api_keys(account)) >= apiKeySettings.max_user_api_keys:
        raise RequestConflictError("This system account has as many keys as it may.")
    # In a thread: hashing a key is slow on purpose.
    row, key = await asyncio.to_thread(build_api_key_row, account.id, name)
    async with get_relational_engine().get_async_session() as session:
        session.add(row)
        # The key's name is kept with it, never the key.
        record_event(session, "key_issued", user=account, actor=actor, reason=name)
        await session.commit()
        await session.refresh(row)
        note_call(target=account.name)
        return {**_describe_key(row), "key": key}


async def issue_own_key(account: User, name: str | None = None) -> dict[str, Any]:
    """For ``POST /auth/api-keys``, which has checked ``require_own_keys``."""
    return await _issue(account, account, name)


async def revoke_key(account_id: UUID, key_id: UUID, requester: User) -> None:
    """End a key. The next request with it is refused.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        EntityNotFoundError: If there is no such system account, or it has no such key.
    """
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        account = await _get(session, account_id)
    await revoke_key_of(account, key_id, requester)


async def revoke_key_of(account: User, key_id: UUID, actor: User) -> None:
    async with get_relational_engine().get_async_session() as session:
        key = await session.get(UserApiKey, key_id)
        if key is None or key.user_id != account.id:
            raise EntityNotFoundError(message="This system account has no such key.")
        record_event(session, "key_revoked", user=account, actor=actor, reason=key.name)
        note_call(target=account.name)
        await session.delete(key)
        await session.commit()


async def delete_system_account(account_id: UUID, requester: User) -> None:
    """Delete the account with its keys and grants. What it wrote stays where it is.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        EntityNotFoundError: If there is no such system account.
        RequestConflictError: If it owns datasets, which nobody could manage any more.
    """
    from cognee.modules.agents.delete_sync_policies import delete_sync_policies
    from cognee.modules.data.models import Dataset
    from cognee.modules.users.permissions.methods.delete_grants import delete_grants
    from cognee.modules.users.tenants.methods.revoke_tenant_access import revoke_tenant_access

    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        account = await _get(session, account_id)
        owned = await session.scalar(
            select(func.count()).select_from(Dataset).where(Dataset.owner_id == account_id)
        )
        if owned:
            raise RequestConflictError(
                f"This system account owns {owned} datasets. Delete those first, or block it."
            )
        note_call(target=account.name)
        record_event(session, "system_account_deleted", user=account, actor=requester)
        if account.tenant_id is not None:
            await revoke_tenant_access(session, account_id, account.tenant_id)
        await delete_grants(session, ACL.principal_id == account_id)
        await session.execute(delete(UserApiKey).where(UserApiKey.user_id == account_id))
        await session.execute(
            delete(PrincipalConfiguration).where(PrincipalConfiguration.owner_id == account_id)
        )
        await delete_sync_policies(session, [account_id])
        await session.delete(account)
        await session.commit()


async def list_grants_on_dataset(dataset_id: UUID, requester: User) -> list[dict[str, Any]]:
    """The system accounts of the dataset's team, with what each was given on it directly.

    For whoever may share the dataset, who could not name such an account otherwise.

    Raises:
        PermissionDeniedError: If the requester may not share the dataset.
    """
    from cognee.modules.data.methods import get_authorized_dataset

    dataset = await get_authorized_dataset(requester, dataset_id, "share")
    if dataset is None:
        raise PermissionDeniedError(message="You cannot share this dataset.")
    async with get_relational_engine().get_async_session() as session:
        rows = await session.execute(
            select(User.id, User.name, Permission.name)
            .outerjoin(ACL, and_(ACL.principal_id == User.id, ACL.dataset_id == dataset_id))
            .outerjoin(Permission, Permission.id == ACL.permission_id)
            .where(User.kind == SYSTEM, User.tenant_id == dataset.tenant_id)
            .order_by(User.name, Permission.name)
        )
        accounts: dict[UUID, dict[str, Any]] = {}
        for id_, name, permission in rows:
            account = accounts.setdefault(id_, {"id": str(id_), "name": name, "permissions": []})
            if permission is not None:
                account["permissions"].append(permission)
    return list(accounts.values())
