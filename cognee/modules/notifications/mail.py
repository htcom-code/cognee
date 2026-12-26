"""The mail server cognee sends with, and sending."""

import asyncio
import os
import smtplib
import ssl
from email.message import EmailMessage
from email.utils import formataddr, formatdate, make_msgid, parseaddr
from html import escape
from typing import Any, Literal

from fastapi import status
from pydantic import BaseModel

from cognee.exceptions import CogneeValidationError
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import (
    SettingEvent,
    change_server_setting,
    read_server_setting,
)

from .errors import SendingError
from .secret_box import lock, unlock
from .texts import Message, say

_NAME = "mail"
_TIMEOUT_SECONDS = 20


class MailSettings(BaseModel):
    host: str
    port: int
    security: Literal["tls", "starttls", "none"]
    # Empty when the mail server asks for no login.
    account: str
    sender: str
    # Where the links in messages lead: the address people open cognee at.
    link_address: str


class MailServer(BaseModel):
    settings: MailSettings
    password: str | None


async def get_mail_server() -> MailServer | None:
    """None while no administrator has set one up."""
    stored, _ = await read_server_setting(_NAME)
    if not stored:
        return None
    return MailServer(
        settings=MailSettings.model_validate(stored), password=unlock(stored["password"])
    )


async def get_link_address() -> str:
    """Where the web UI is: what an administrator set with the mail, else LOGIN_UI_URL."""
    stored, _ = await read_server_setting(_NAME)
    return stored.get("link_address") or os.getenv("LOGIN_UI_URL", "").strip().rstrip("/")


async def describe_mail_settings(requester: User) -> dict[str, Any] | None:
    """What was saved, without the password.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
    """
    await require_administrator(requester)
    stored, saved_at = await read_server_setting(_NAME)
    if not stored:
        return None
    return {
        **MailSettings.model_validate(stored).model_dump(),
        "password_set": stored["password"] is not None,
        "changed": {"by_email": stored["changed_by"], "at": saved_at},
    }


def _check(settings: MailSettings) -> MailSettings:
    if "@" not in parseaddr(settings.sender)[1] or any(sign in settings.sender for sign in "\r\n"):
        raise CogneeValidationError(
            message="Say from which address the mail is sent.",
            name="InvalidMailSettingsError",
            status_code=status.HTTP_400_BAD_REQUEST,
        )
    return settings.model_copy(update={"link_address": settings.link_address.rstrip("/")})


async def save_mail_settings(settings: MailSettings, password: str | None, requester: User) -> None:
    """Without a password the one that is stored stays.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        CogneeConfigurationError: If the server has no key to encrypt the password with.
    """
    await require_administrator(requester)
    settings = _check(settings)
    locked = lock(password) if password else None
    await change_server_setting(
        _NAME,
        lambda stored: {
            **settings.model_dump(),
            "password": locked or stored.get("password"),
            "changed_by": requester.email,
        },
        SettingEvent("mail_changed", requester),
    )


async def send_test_mail(
    settings: MailSettings, password: str | None, requester: User, language: str
) -> None:
    """Send one to the requester with these settings, which are not saved.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        SendingError: If the mail server does not take it.
    """
    await require_administrator(requester)
    if not password:
        stored = await get_mail_server()
        password = stored.password if stored else None
    server = MailServer(settings=_check(settings), password=password)
    message = Message(
        title=say(language, "mails.test.title"),
        text=say(language, "mails.test.text"),
        button=say(language, "mails.test.button"),
        path="/",
        why="",
    )
    await send_mail(server, requester.email, message, language)


def _write(server: MailServer, to: str, message: Message, language: str) -> EmailMessage:
    name, address = parseaddr(server.settings.sender)
    link = server.settings.link_address + message.path
    copy_link = say(language, "mails.copyLink")
    mail = EmailMessage()
    # A header is one line, and a name in the title is what somebody typed.
    mail["Subject"] = " ".join((message.subject or message.title).split())
    mail["From"] = formataddr((name or "cognee", address))
    mail["To"] = to
    mail["Date"] = formatdate(localtime=True)
    mail["Message-ID"] = make_msgid(domain=address.rpartition("@")[2])
    mail["Auto-Submitted"] = "auto-generated"
    paragraphs = [
        message.title,
        message.text,
        f"{message.button}: {link}",
        message.until,
        message.why,
    ]
    mail.set_content("\n\n".join(one for one in paragraphs if one) + "\n")
    text = f'<p style="margin:12px 0 0">{escape(message.text)}</p>' if message.text else ""
    below = "".join(
        f'<p style="margin:0 0 12px">{escape(one)}</p>'
        for one in (message.until, message.why)
        if one
    )
    mail.add_alternative(
        f"""<!doctype html>
<html lang="{language}"><body style="margin:0;padding:24px 16px;background:#f5f5f4;\
color:#1c1917;font:16px/1.6 -apple-system,'Segoe UI',Roboto,'Malgun Gothic',sans-serif">
<div style="max-width:560px;margin:0 auto;padding:28px;background:#ffffff;\
border:1px solid #e7e5e4;border-radius:12px;overflow-wrap:anywhere">
<p style="margin:0;font-size:18px;font-weight:700">cognee</p>
<h1 style="margin:24px 0 0;font-size:22px;line-height:1.35">{escape(message.title)}</h1>
{text}
<p style="margin:24px 0"><a href="{escape(link)}" style="display:inline-block;\
padding:10px 18px;border-radius:8px;background:#1c1917;color:#ffffff;\
text-decoration:none;font-weight:600">{escape(message.button)}</a></p>
<div style="border-top:1px solid #e7e5e4;padding-top:16px;font-size:13px;color:#57534e">
{below}<p style="margin:0">{escape(copy_link)}<br><a href="{escape(link)}" \
style="color:#57534e">{escape(link)}</a></p></div>
</div></body></html>
""",
        subtype="html",
    )
    return mail


def _deliver(server: MailServer, mail: EmailMessage) -> None:
    settings, context = server.settings, ssl.create_default_context()
    options: dict[str, Any] = {"timeout": _TIMEOUT_SECONDS}
    try:
        if settings.security == "tls":
            smtp = smtplib.SMTP_SSL(settings.host, settings.port, context=context, **options)
        else:
            smtp = smtplib.SMTP(settings.host, settings.port, **options)
        with smtp:
            if settings.security == "starttls":
                smtp.starttls(context=context)
            if settings.account:
                smtp.login(settings.account, server.password or "")
            smtp.send_message(mail)
    except (ssl.SSLError, smtplib.SMTPNotSupportedError) as error:
        raise SendingError("no_security", "There is no secure connection this way.") from error
    except smtplib.SMTPAuthenticationError as error:
        raise SendingError("wrong_account", "The mail server refused the login.") from error
    except (
        smtplib.SMTPSenderRefused,
        smtplib.SMTPRecipientsRefused,
        smtplib.SMTPDataError,
    ) as error:
        raise SendingError("sender_refused", "The mail server refused the message.") from error
    except (OSError, smtplib.SMTPException) as error:
        raise SendingError("no_answer", "The mail server does not answer.") from error


async def send_mail(server: MailServer, to: str, message: Message, language: str) -> None:
    """Raises SendingError when the mail server does not take it."""
    # In a thread: smtplib waits for the network.
    await asyncio.to_thread(_deliver, server, _write(server, to, message, language))
