"""Server administrators: who decides about accounts. There is always at least one."""

from uuid import UUID

from sqlalchemy import and_, exists, or_, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import AccessEvent, User
from cognee.modules.users.system_accounts.kind import account_kind
from cognee.shared.logging_utils import get_logger

from .config import account_approval_enabled
from .errors import LastAdministratorError
from .history import record_event

logger = get_logger("account_approval")

_LOCK_ID = 4_426_120_044
# What is in the history only of a server on which ACCOUNT_APPROVAL was on before.
_UNDER_APPROVAL = ("administrator_named", "account_requested", "account_approved")


def is_administrator(user: User) -> bool:
    """The one place that says who is a server administrator.

    A superuser may do more than decide about accounts (server settings, the whole provenance
    ledger). A smaller right would be asked for here.
    """
    return user.is_superuser and user.is_active and account_kind(user) == "person"


async def require_administrator(user: User) -> None:
    """Refuse everybody else, and an administrator's AI tools without the admin scope.

    Accounts belong to no team, so through MCP it is the scope in the team they work in.

    Raises:
        PermissionDeniedError: If ``user`` is no administrator.
        McpAdminScopeError: If the request comes through MCP without the admin scope.
    """
    from cognee.modules.users.team_access.levels import (
        McpAdminScopeError,
        require_managing_request,
        via_mcp,
    )

    if not is_administrator(user):
        raise PermissionDeniedError(message="Only a server administrator can do this.")
    if via_mcp.get():
        if user.tenant_id is None:
            raise McpAdminScopeError()
        await require_managing_request(user.id, user.tenant_id)


async def lock_accounts(session: AsyncSession) -> None:
    """Let one decision about administrators run at a time. First statement of a transaction."""
    if (await session.connection()).dialect.name == "postgresql":
        await session.execute(text("SELECT pg_advisory_xact_lock(:id)"), {"id": _LOCK_ID})
    else:
        # SQLite has one writer, and any UPDATE makes this transaction it.
        await session.execute(update(User.__table__).where(text("0")).values(is_superuser=True))


def are_administrators():
    """The rows of ``is_administrator`` that somebody can sign in to.

    A default user without a password is a superuser nobody logs in as: the SDK acts as it.
    """
    from cognee.base_config import get_base_config
    from cognee.modules.users.methods.create_default_user import (
        DEFAULT_USER_EMAIL,
        NO_PASSWORD_SENTINEL,
    )

    default_email = get_base_config().default_user_email or DEFAULT_USER_EMAIL
    return and_(
        User.is_superuser.is_(True),
        User.is_active.is_(True),
        User.parent_user_id.is_(None),
        User.kind.is_(None),
        or_(User.email != default_email, User.hashed_password != NO_PASSWORD_SENTINEL),
    )


async def list_administrator_ids() -> list[UUID]:
    async with get_relational_engine().get_async_session() as session:
        return list(await session.scalars(select(User.id).where(are_administrators())))


async def require_another_administrator(session: AsyncSession, user_id: UUID) -> None:
    """Keep the last one. Call after ``lock_accounts``."""
    others = select(User.id).where(are_administrators(), User.id != user_id).limit(1)
    if await session.scalar(others) is None:
        raise LastAdministratorError()


async def _promote(session: AsyncSession, user: User, actor: User | None) -> None:
    await session.execute(
        update(User.__table__)
        .where(User.__table__.c.id == user.id)
        .values(is_superuser=True, is_active=True, account_status=None)
    )
    record_event(session, "administrator_named", user=user, actor=actor)


async def claim_first_administrator(user: User) -> bool:
    """Make the person who logs in the administrator when there is none yet."""
    async with get_relational_engine().get_async_session() as session:
        await lock_accounts(session)
        if await session.scalar(select(User.id).where(are_administrators()).limit(1)):
            return False
        await _promote(session, user, None)
        await session.commit()
    logger.warning("The first person to log in is now the server's administrator.")
    return True


def _has_event(action: str):
    return exists().where(AccessEvent.user_id == User.id, AccessEvent.action == action)


async def ensure_administrator(can_log_in: bool) -> None:
    """At startup: a server that is in use already gets its oldest person as administrator.

    That is a server without an administrator on which nobody was approved or named one, so
    ACCOUNT_APPROVAL is new there. On an empty one the first person to log in becomes it, which takes
    a login that makes accounts (``can_log_in``).

    Raises:
        ValueError: If there is no administrator and nobody can become one.
    """
    if not account_approval_enabled():
        return
    async with get_relational_engine().get_async_session() as session:
        await lock_accounts(session)
        if await session.scalar(select(User.id).where(are_administrators()).limit(1)):
            return
        approved_before = select(AccessEvent.id).where(AccessEvent.action.in_(_UNDER_APPROVAL))
        if await session.scalar(approved_before.limit(1)) is None:
            from cognee.modules.users.methods.create_default_user import NO_PASSWORD_SENTINEL

            query = select(User).where(
                User.is_active.is_(True),
                User.parent_user_id.is_(None),
                User.kind.is_(None),
                # Added ahead of its person, as by LOGIN_TEAM_OWNER. One from before both were
                # written down has neither.
                or_(~_has_event("account_added"), _has_event("signed_in")),
            )
            if not can_log_in:
                query = query.where(User.hashed_password != NO_PASSWORD_SENTINEL)
            people = (await session.scalars(query.order_by(User.created_at, User.id))).all()
            oldest = next((user for user in people if not user.is_superuser), None)
            if oldest is not None:
                await _promote(session, oldest, None)
                await session.commit()
                logger.warning("The oldest account is now the server's administrator.")
                return
    if not can_log_in:
        raise ValueError(
            "ACCOUNT_APPROVAL is on, but the server has no administrator and nobody can become "
            "one. Set up a provider login (LOGIN_*), or DEFAULT_USER_PASSWORD."
        )


async def set_administrator(user_id: UUID, names: bool, requester: User) -> None:
    """Make an approved person an administrator, or take it back.

    Raises:
        PermissionDeniedError: If the requester is no administrator.
        EntityNotFoundError: If there is no such person, or they are not approved.
        LastAdministratorError: If the server has no other one.
    """
    await require_administrator(requester)
    async with get_relational_engine().get_async_session() as session:
        await lock_accounts(session)
        user = await session.get(User, user_id)
        if user is None or account_kind(user) != "person" or not user.is_active:
            raise EntityNotFoundError(message="There is no approved account with this id.")
        if user.is_superuser == names:
            return
        if names:
            await _promote(session, user, requester)
        else:
            await require_another_administrator(session, user_id)
            await session.execute(
                update(User.__table__)
                .where(User.__table__.c.id == user_id)
                .values(is_superuser=False)
            )
            record_event(session, "administrator_removed", user=user, actor=requester)
        await session.commit()
