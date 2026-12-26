from uuid import UUID

from fastapi import status

from cognee.exceptions import CogneeValidationError
from cognee.modules.users.authentication.provider_login import (
    ProviderLoginError,
    get_provider_login_config,
)
from cognee.modules.users.methods.get_or_create_provider_user import get_or_create_provider_user
from cognee.modules.users.methods.get_user_by_email import get_user_by_email
from cognee.modules.users.permissions.methods import has_user_management_permission

from .add_user_to_tenant import add_user_to_tenant
from .login_team import get_login_team_id


async def add_email_to_tenant(email: str, tenant_id: UUID, requester_id: UUID) -> None:
    """Add the person with this address to the tenant, before or after their first login.

    Only an address that may log in with a provider is accepted, which is any address when
    membership of a GitHub organization decides. It is added whether or not it has an
    account yet, so the answer does not tell which addresses have one.

    Someone who already has an account keeps the team they are working in and switches when
    they want to. A new account has nothing to switch away from. It joins the login team as
    it would have at its first login. With ACCOUNT_APPROVAL on, a new account still waits for
    a server administrator; the place in the team is ready for when it is approved.

    Raises:
        PermissionDeniedError: If the requester cannot manage users in the tenant.
        CogneeValidationError: If the address may not log in.
        EntityAlreadyExistsError: If the person is already in the tenant.
    """
    await has_user_management_permission(requester_id=requester_id, tenant_id=tenant_id)

    email = email.lower()
    config = await get_provider_login_config()
    if config is None or not config.may_allow(email):
        raise CogneeValidationError(
            message="This address is not allowed to log in to this server.",
            name="EmailNotAllowedError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )

    user = await get_user_by_email(email)
    is_new = user is None
    login_team_id = None
    if user is None:
        login_team_id = await get_login_team_id(config)
        try:
            user = await get_or_create_provider_user(email, login_team_id, added_by=requester_id)
        except ProviderLoginError as error:
            raise CogneeValidationError(
                message=f"This account cannot be added ({error.code}).",
                name="AccountNotUsableError",
                status_code=status.HTTP_409_CONFLICT,
            ) from None
        if login_team_id == tenant_id:
            return

    await add_user_to_tenant(
        user_id=user.id,
        tenant_id=tenant_id,
        owner_id=requester_id,
        set_as_active_tenant=is_new and login_team_id is None,
    )
