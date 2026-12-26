from cognee.modules.users.connections.credential import require_unlimited_credential
from cognee.modules.users.models import User

from .kind import SystemAccountError, is_system


def require_own_keys(user: User) -> None:
    """Whether ``user`` may make and end keys of their own, as this request asks.

    An AI tool gets no key for a person: it could keep access after the person ends its
    connection. A system account renews its keys only when an administrator allowed it.

    Raises:
        SystemAccountError: If not.
        ConnectionLimitError: If the request was made with a key that has limits.
    """
    from cognee.modules.users.team_access import via_mcp

    if is_system(user):
        if not user.renews_keys:
            raise SystemAccountError(
                "This system account cannot renew its keys. A server administrator can allow it."
            )
    elif via_mcp.get():
        raise SystemAccountError("Only a system account renews its keys through MCP.")
    require_unlimited_credential()
