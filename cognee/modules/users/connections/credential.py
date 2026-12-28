"""What the current request signed in with, when that is not a login of the web UI.

This module must stay import-light: what reads a token and what checks a level import it.
"""

from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy.orm.attributes import set_committed_value

from cognee.modules.users.exceptions import PermissionDeniedError


@dataclass(frozen=True)
class Credential:
    """An API key, or the connection of an AI tool."""

    id: UUID
    # Who signed in with it: the person, or an agent or a system account of its own.
    user_id: UUID
    # The team it works in. None is the one the person works in at the time.
    tenant_id: UUID | None = None
    # "read" or "write". None is whatever the person may do.
    access: str | None = None
    # A key from before keys had limits, or made without any, is as good as its holder.
    is_limited: bool = True


# None for a login of the web UI. Set by whatever accepts the credential.
current_credential: ContextVar[Credential | None] = ContextVar(
    "cognee_current_credential", default=None
)


class ConnectionLimitError(PermissionDeniedError):
    """The connection, not the person, may not do this."""

    def __init__(self, message: str):
        super().__init__(message=message, name="ConnectionLimitError", log_level="INFO")


def as_utc(moment: datetime) -> datetime:
    """SQLite hands back naive datetimes; stored values are UTC."""
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def is_past(moment: datetime | None) -> bool:
    return moment is not None and as_utc(moment) <= datetime.now(timezone.utc)


def work_in_own_team(user) -> None:
    """Let ``user``, read for this request only, work in the team of the connection.

    Somebody else, whom the request reads as well, stays where they are.
    """
    credential = current_credential.get()
    if (
        credential is not None
        and credential.tenant_id is not None
        and credential.user_id == user.id
    ):
        # Not an assignment: it must not reach the row if the user is ever saved.
        set_committed_value(user, "tenant_id", credential.tenant_id)


def require_unlimited_credential() -> None:
    """Refuse what would outlast or widen a connection: a key, an agent, another password.

    Raises:
        ConnectionLimitError: The request was made with a connection that has limits.
    """
    credential = current_credential.get()
    if credential is not None and credential.is_limited:
        raise ConnectionLimitError("This connection cannot do that. Sign in to the web UI.")


def require_web_login() -> None:
    """Refuse every tool and key: a person decides about connections in their browser.

    Raises:
        ConnectionLimitError: The request was made with a key or a connection.
    """
    if current_credential.get() is not None:
        raise ConnectionLimitError("This is done in the web UI only.")
