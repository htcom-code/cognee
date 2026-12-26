from typing import Literal

from sqlalchemy import func

from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import User

SYSTEM = "system"


class SystemAccountError(PermissionDeniedError):
    """Something a system account cannot do, whatever its level in the team."""

    def __init__(self, message: str):
        super().__init__(message=message, name="SystemAccountError", log_level="INFO")


def is_system(user: User) -> bool:
    # Code that brings its own user object need not know of kinds.
    return getattr(user, "kind", None) == SYSTEM


def account_kind(user: User) -> Literal["person", "agent", "system"]:
    if is_system(user):
        return "system"
    return "agent" if user.parent_user_id is not None else "person"


def shown_name(user: User) -> str:
    """How an account is shown: a system account's address is made up and means nothing."""
    return getattr(user, "name", None) or user.email


def agent_label(email: str) -> str:
    """What an agent calls itself, without the rest of its made-up address."""
    return email.split("+")[0].split("@")[0]


def shown_name_column():
    """``shown_name`` in a query."""
    return func.coalesce(User.name, User.email)
