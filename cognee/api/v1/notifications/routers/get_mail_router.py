from typing import Annotated, Any, Literal

from fastapi import APIRouter, Depends
from pydantic import Field, StringConstraints

from cognee.api.DTO import InDTO
from cognee.api.v1.notifications.request_language import get_request_language
from cognee.modules.notifications.mail import (
    MailSettings,
    describe_mail_settings,
    save_mail_settings,
    send_test_mail,
)
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.models import User

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]


class MailDTO(InDTO):
    host: Text
    port: int = Field(ge=1, le=65535)
    security: Literal["tls", "starttls", "none"]
    account: str = Field("", description="Empty when the mail server asks for no login.")
    password: str | None = Field(None, description="Left out, the stored one stays.")
    sender: Text = Field(description="The address it is sent from.")
    link_address: Text = Field(
        pattern=r"^https?://", description="Where links in messages lead: the web UI."
    )

    def to_settings(self) -> MailSettings:
        return MailSettings(**self.model_dump(exclude={"password"}))


def get_mail_router() -> APIRouter:
    """The mail server that cognee sends with. For server administrators, in the web UI."""
    router = APIRouter()

    @router.get("")
    async def get_mail(user: User = Depends(get_web_user)) -> dict[str, Any] | None:
        """The settings without the password, or null while mail was never set up."""
        return await describe_mail_settings(user)

    @router.put("")
    async def save_mail(mail: MailDTO, user: User = Depends(get_web_user)) -> dict[str, Any] | None:
        """Save them. They count at once, and win over the environment."""
        await save_mail_settings(mail.to_settings(), mail.password, user)
        return await describe_mail_settings(user)

    @router.post("/test")
    async def test_mail(
        mail: MailDTO,
        user: User = Depends(get_web_user),
        language: str = Depends(get_request_language),
    ) -> dict[str, bool]:
        """Send one mail to the caller with these settings, and save nothing.

        A 502 has the reason in `code`: `no_answer`, `wrong_account`, `no_security` or
        `sender_refused`.
        """
        await send_test_mail(mail.to_settings(), mail.password, user, language)
        return {"sent": True}

    return router
