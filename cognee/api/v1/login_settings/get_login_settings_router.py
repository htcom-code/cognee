from typing import Any

from fastapi import APIRouter, Depends

from cognee.api.DTO import InDTO
from cognee.modules.users.authentication.login_settings import (
    ProviderChange,
    ProviderKey,
    check_provider,
    describe_login_settings,
    forget_provider,
    save_allowed_emails,
    save_provider,
    save_sign_up,
)
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.models import User


class ProviderDTO(InDTO):
    """What is left out stays as it is."""

    on: bool | None = None
    client_id: str | None = None
    secret: str | None = None
    organization: str | None = None

    def to_change(self) -> ProviderChange:
        return ProviderChange(**self.model_dump())


class SignUpDTO(InDTO):
    on: bool


class AllowedDTO(InDTO):
    allowed: list[str]


def get_login_settings_router() -> APIRouter:
    """How people get into this server. For its administrators, in the web UI.

    A saved value wins over the environment variable, and counts at once. A refused change is a
    409 with the reason in `code`: `last_way`, `no_mail`, `incomplete`, `organization` or
    `not_an_address`.
    """
    router = APIRouter()

    @router.get("")
    async def get_settings(user: User = Depends(get_web_user)) -> dict[str, Any]:
        """Every value with where it comes from. A secret is only said to be set."""
        return await describe_login_settings(user)

    @router.put("/providers/{provider}")
    async def change_provider(
        provider: ProviderKey, change: ProviderDTO, user: User = Depends(get_web_user)
    ) -> dict[str, Any]:
        await save_provider(provider, change.to_change(), user)
        return await describe_login_settings(user)

    @router.delete("/providers/{provider}")
    async def use_environment(
        provider: ProviderKey, user: User = Depends(get_web_user)
    ) -> dict[str, Any]:
        """Forget what was saved, so that the environment variables count again."""
        await forget_provider(provider, user)
        return await describe_login_settings(user)

    @router.post("/providers/{provider}/check")
    async def check(
        provider: ProviderKey, change: ProviderDTO, user: User = Depends(get_web_user)
    ) -> dict[str, str]:
        """Ask the provider whether it takes these values. Nothing is saved.

        `result` is `works`, `wrong_client`, `wrong_secret`, `wrong_address` or `no_answer`.
        """
        return {"result": await check_provider(provider, change.to_change(), user)}

    @router.put("/sign-up")
    async def change_sign_up(
        change: SignUpDTO, user: User = Depends(get_web_user)
    ) -> dict[str, Any]:
        """Let people make an account with an address and a password, or stop it."""
        await save_sign_up(change.on, user)
        return await describe_login_settings(user)

    @router.put("/allowed")
    async def change_allowed(
        change: AllowedDTO, user: User = Depends(get_web_user)
    ) -> dict[str, Any]:
        """Set the addresses, and domains as `@example.com`, that may get in. None is everybody."""
        await save_allowed_emails(change.allowed, user)
        return await describe_login_settings(user)

    return router
