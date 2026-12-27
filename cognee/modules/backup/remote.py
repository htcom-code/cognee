"""The git remote that backups are pushed to, if an administrator set one."""

from typing import Any
from urllib.parse import urlsplit

from cognee.modules.integrations.crypto import has_credentials_key
from cognee.modules.notifications.secret_box import lock, unlock
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import (
    SettingEvent,
    change_server_setting,
    read_server_setting,
)

from .errors import RemoteAddressError

_NAME = "backup"


def _check_address(address: str) -> None:
    """Refuse anything but a plain https address.

    An address inside the network of the server is allowed, as in the notification settings
    of the server: only its administrators set it, and their git server is often there. So
    ``validate_outbound_url``, which refuses those, is not asked.
    """
    try:
        parts = urlsplit(address)
        is_plain = (
            parts.scheme == "https"
            and bool(parts.hostname)
            and "@" not in parts.netloc
            and not parts.query
            and not parts.fragment
            and (parts.port is None or parts.port > 0)
        )
    except ValueError:
        is_plain = False
    if not is_plain or any(sign.isspace() or not sign.isprintable() for sign in address):
        raise RemoteAddressError()


async def get_remote() -> tuple[str, str | None] | None:
    """The address and the token, for the server itself."""
    stored, _ = await read_server_setting(_NAME)
    if not stored.get("address"):
        return None
    return stored["address"], unlock(stored["credential"])


async def describe_remote() -> dict[str, Any]:
    stored, _ = await read_server_setting(_NAME)
    address = stored.get("address")
    return {
        "remote": {"address": address, "token_set": stored["credential"] is not None}
        if address
        else None,
        "can_keep_token": has_credentials_key(),
    }


async def save_remote(address: str | None, token: str | None, requester: User) -> None:
    """Without a token the stored one stays, but only for the address it was given for.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        RemoteAddressError: If it is no plain https address.
        CogneeConfigurationError: If the server has no key to encrypt the token with.
    """
    await require_administrator(requester)
    if address is not None:
        _check_address(address)
    locked = lock(token) if address and token else None

    def change(stored: dict[str, Any]) -> dict[str, Any]:
        kept = stored.get("credential") if address and stored.get("address") == address else None
        return {
            "address": address,
            "credential": locked or kept,
            "changed_by": requester.email,
        }

    await change_server_setting(_NAME, change, SettingEvent("backup_settings_changed", requester))
