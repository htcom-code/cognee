from typing import Annotated, Any

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from pydantic import EmailStr, Field

from cognee.api.DTO import InDTO
from cognee.api.v1.notifications.request_language import get_request_language
from cognee.api.v1.users.session_cookies import write_session
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.authentication.login_settings import sign_up_is_open
from cognee.modules.users.authentication.provider_login import get_provider_login_config
from cognee.modules.users.authentication.refresh_token import create_refresh_token
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.models import User
from cognee.modules.users.password_accounts.passwords import (
    PASSWORD_LENGTH,
    change_own_password,
    read_reset_link,
    require_mail_server,
    reset_password,
    send_reset_link,
)
from cognee.modules.users.password_accounts.sign_up import (
    confirm_sign_up,
    send_confirmation_again,
    sign_up,
)

Token = Annotated[str, Field(min_length=1)]


class EmailDTO(InDTO):
    email: EmailStr


class SignUpDTO(EmailDTO):
    password: str


class TokenDTO(InDTO):
    token: Token


class ResetDTO(TokenDTO):
    password: str


class ChangePasswordDTO(InDTO):
    current_password: str
    password: str


def get_password_accounts_router() -> APIRouter:
    """Accounts with an address and a password. Below ``/auth``, whose cookies one route sets.

    A refusal has its reason in `code`: `wrong`, `too_short`, `link_expired`, `mail_fails`,
    `not_allowed` or `closed`.
    """
    router = APIRouter()

    @router.get("/options")
    async def get_options() -> dict[str, Any]:
        """
        How somebody can get in, for the sign-in page. Needs no login.

        ## Response
        - **providers**: `{"key", "name"}` of each that is on
        - **sign_up** (bool): Whether people may make an account with a password
        - **needs_approval** (bool): Whether an administrator lets new accounts in
        - **password_length** (int): The least number of characters
        """
        config = await get_provider_login_config()
        clients = config.clients.values() if config else ()
        return {
            "providers": [
                {"key": client.provider.key, "name": client.provider.name} for client in clients
            ],
            "sign_up": await sign_up_is_open(),
            "needs_approval": account_approval_enabled(),
            "password_length": PASSWORD_LENGTH,
        }

    @router.post("/sign-up")
    async def sign_up_endpoint(
        asked: SignUpDTO, language: str = Depends(get_request_language)
    ) -> dict[str, bool]:
        """Send a mail to confirm the address. The answer is the same if it has an account."""
        await sign_up(asked.email, asked.password, language)
        return {"sent": True}

    @router.post("/sign-up/again")
    async def send_again(
        asked: EmailDTO, language: str = Depends(get_request_language)
    ) -> dict[str, bool]:
        """Send it once more. Only the newest link works."""
        await send_confirmation_again(asked.email, language)
        return {"sent": True}

    @router.post("/sign-up/confirm")
    async def confirm(link: TokenDTO) -> dict[str, bool]:
        """Make the account whose address the link confirms. `ready` is false while it waits."""
        return {"ready": await confirm_sign_up(link.token)}

    @router.post("/password-link")
    async def ask_for_password_link(
        asked: EmailDTO, later: BackgroundTasks, language: str = Depends(get_request_language)
    ) -> dict[str, bool]:
        """Send a link for a new password, if the address has an account with a password.

        The answer does not say whether it has.
        """
        await require_mail_server()
        later.add_task(send_reset_link, asked.email, language)
        return {"sent": True}

    @router.post("/password-link/read")
    async def read_password_link(link: TokenDTO) -> dict[str, str]:
        """Whose password the link changes."""
        return {"email": (await read_reset_link(link.token)).email}

    @router.put("/password-link")
    async def use_password_link(reset: ResetDTO) -> dict[str, bool]:
        """Set the new password. It ends every login, and every tool connected in the browser."""
        await reset_password(reset.token, reset.password)
        return {"changed": True}

    @router.put("/password")
    async def change_password(
        change: ChangePasswordDTO,
        request: Request,
        response: Response,
        user: User = Depends(get_web_user),
    ) -> dict[str, bool]:
        """Change the caller's own password. It ends every other login; this one goes on."""
        user = await change_own_password(user, change.current_password, change.password)
        await write_session(request, response, user, await create_refresh_token(user))
        return {"changed": True}

    return router
