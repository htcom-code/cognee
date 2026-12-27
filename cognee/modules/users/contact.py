"""Whom people ask for help: one address, set by a server administrator."""

import re
from urllib.parse import urlsplit

from fastapi import status

from cognee.exceptions import CogneeValidationError
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import (
    SettingEvent,
    change_server_setting,
    read_server_setting,
)

_NAME = "contact"
_EMAIL = re.compile(r"[^\s@<>?&,;:]+@[^\s@<>?&,;:]+")


class InvalidContactError(CogneeValidationError):
    error_code = "invalid_contact"

    def __init__(self):
        super().__init__(
            "A contact is an e-mail address or a link that begins with https://.",
            "InvalidContactError",
            status.HTTP_400_BAD_REQUEST,
            log=False,
        )


def _is_contact(address: str) -> bool:
    if _EMAIL.fullmatch(address):
        return True
    try:
        link = urlsplit(address)
        return link.scheme == "https" and bool(link.hostname) and not re.search(r"\s", address)
    except ValueError:
        return False


async def get_contact() -> str | None:
    """An e-mail address or an https link, or None while no administrator has set one."""
    stored, _ = await read_server_setting(_NAME)
    return stored.get("address")


async def save_contact(address: str | None, requester: User) -> None:
    """Without an address there is no contact any more.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        InvalidContactError: If it is neither an e-mail address nor an https link.
    """
    await require_administrator(requester)
    address = (address or "").strip() or None
    if address is not None and not _is_contact(address):
        raise InvalidContactError()
    await change_server_setting(
        _NAME, lambda stored: {"address": address}, SettingEvent("contact_changed", requester)
    )
