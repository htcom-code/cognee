from typing import Any
from uuid import UUID

from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import User
from cognee.modules.users.permissions.methods import (
    get_tenant,
    has_user_management_permission,
    may_manage_users,
    require_tenant_membership,
)
from cognee.modules.users.system_accounts.kind import account_kind
from cognee.modules.users.team_access import get_team_mcp_settings, via_mcp

from .get_users_in_tenant import list_members


async def get_team_members(tenant_id: UUID, requester: User) -> dict[str, Any]:
    """Who is in the team and what they may do, for everybody in it: the owner first, by name.

    A member needs to know whom to ask. An agent or a system account does not, and a request
    through MCP needs what listing the members needs there: the admin scope.
    ``waiting_requests`` counts what is to be decided, and is None for who does not decide it.

    Raises:
        PermissionDeniedError: If the requester is not in the team, or is no person.
    """
    from cognee.modules.users.approval.team_requests import count_team_requests

    from .access_requests import count_access_requests

    if account_kind(requester) != "person":
        raise PermissionDeniedError(message="Only a person can see who is in a team.")
    await require_tenant_membership(requester.id, tenant_id)
    if via_mcp.get():
        await has_user_management_permission(requester.id, tenant_id)
    tenant = await get_tenant(tenant_id)
    manages = await may_manage_users(requester.id, tenant_id)
    settings = await get_team_mcp_settings(tenant_id) if manages else None
    waiting = (
        await count_team_requests(tenant_id) + await count_access_requests(tenant_id)
        if manages
        else None
    )
    members = [
        {
            "id": member["id"],
            "name": member["name"] if member["kind"] == "system" else member["email"],
            "kind": member["kind"],
            "is_owner": member["is_owner"],
            "is_you": member["id"] == str(requester.id),
            "access": member["access"],
            **({"mcp_scope": member["mcp_scope"]} if manages else {}),
        }
        for member in await list_members(tenant_id)
        if member["kind"] != "agent"
    ]
    return {
        "team": {"id": str(tenant.id), "name": tenant.name},
        "may_manage": manages,
        "may_make_admins": tenant.owner_id == requester.id,
        "mcp": settings.model_dump() if settings else None,
        "waiting_requests": waiting,
        "members": sorted(
            members, key=lambda member: (not member["is_owner"], member["name"], member["id"])
        ),
    }
