"""The three mails about an address and its password. They go out whatever notifications are on."""

from typing import Literal

from cognee.modules.notifications.errors import SendingError
from cognee.modules.notifications.mail import get_mail_server, send_mail
from cognee.modules.notifications.texts import Message, say

from .errors import PasswordAccountError


async def send_account_mail(
    kind: Literal["confirm", "hasAccount", "reset"], to: str, path: str, language: str
) -> None:
    """Raises PasswordAccountError when it cannot be sent."""
    server = await get_mail_server()
    if server is None:
        raise PasswordAccountError("mail_fails", "This server cannot send mail.")
    message = Message(
        subject=say(language, f"mails.{kind}.subject"),
        title=say(language, f"mails.{kind}.title"),
        text=say(language, f"mails.{kind}.body", email=to),
        button=say(language, f"mails.{kind}.button"),
        path=path,
        until=say(language, f"mails.{kind}.until"),
        why=say(language, f"mails.{kind}.notYou"),
    )
    try:
        await send_mail(server, to, message, language)
    except SendingError as error:
        raise PasswordAccountError("mail_fails", "The mail could not be sent.") from error
