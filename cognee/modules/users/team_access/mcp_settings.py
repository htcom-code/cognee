"""The MCP settings of a team, stored as a configuration that the team itself owns."""

from typing import Literal
from uuid import UUID

from pydantic import BaseModel

from cognee.modules.users.methods.get_principal_configuration import (
    get_principal_all_configuration,
)
from cognee.modules.users.methods.store_principal_configuration import (
    store_principal_configuration,
)

_NAME = "team_mcp"


class TeamMcpSettings(BaseModel):
    enabled: bool = True
    # For the members without a scope of their own.
    default_scope: Literal["off", "read", "write"] = "write"


async def get_team_mcp_settings(tenant_id: UUID) -> TeamMcpSettings:
    for record in await get_principal_all_configuration(tenant_id):
        if record["name"] == _NAME:
            return TeamMcpSettings.model_validate(record["configuration"])
    return TeamMcpSettings()


async def set_team_mcp_settings(
    tenant_id: UUID, settings: TeamMcpSettings, requester_id: UUID
) -> None:
    from cognee.modules.users.permissions.methods import has_user_management_permission

    await has_user_management_permission(requester_id, tenant_id)
    await store_principal_configuration(tenant_id, _NAME, settings.model_dump())
