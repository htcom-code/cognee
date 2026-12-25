"""The team of ``LOGIN_TEAM_NAME``, which accounts made by a provider login join."""

from uuid import UUID

from sqlalchemy import select

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.authentication.provider_login import (
    ProviderLoginConfig,
    ProviderLoginError,
)
from cognee.modules.users.methods.get_or_create_provider_user import get_or_create_provider_user
from cognee.modules.users.models import Tenant, User

from .create_tenant import create_tenant


async def _find_login_team(config: ProviderLoginConfig) -> UUID | None:
    # By owner as well: anyone may give their own team the same name.
    async with get_relational_engine().get_async_session() as session:
        result = await session.execute(
            select(Tenant.id)
            .join(User, User.id == Tenant.owner_id)
            .where(Tenant.name == config.team_name, User.email == config.team_owner)
            .order_by(Tenant.created_at)
        )
        return result.scalars().first()


async def ensure_login_team(config: ProviderLoginConfig) -> None:
    """Create the configured team, and its owner's account, unless they exist.

    Runs at startup, so that two people logging in for the first time cannot create it twice.
    """
    if config.team_name is None or config.team_owner is None:
        return
    if await _find_login_team(config) is not None:
        return
    try:
        owner = await get_or_create_provider_user(config.team_owner, approved=True)
    except ProviderLoginError as error:
        raise ValueError(
            f"LOGIN_TEAM_OWNER names an account that cannot log in this way ({error.code})"
        ) from None
    await create_tenant(config.team_name, owner.id)


async def get_login_team_id(config: ProviderLoginConfig) -> UUID | None:
    """The team a new account joins, or None: also when people ask to join (ACCOUNT_APPROVAL)."""
    if config.team_name is None or account_approval_enabled():
        return None
    team_id = await _find_login_team(config)
    if team_id is None:
        raise RuntimeError("The team of LOGIN_TEAM_NAME does not exist. It is created at startup.")
    return team_id
