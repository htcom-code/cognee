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
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import SettingEvent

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
    tenant_id: UUID, settings: TeamMcpSettings, requester: User
) -> None:
    from cognee.modules.users.approval.history import record_team_setting
    from cognee.modules.users.permissions.methods import has_user_management_permission

    await has_user_management_permission(requester.id, tenant_id)
    before = await get_team_mcp_settings(tenant_id)
    await store_principal_configuration(tenant_id, _NAME, settings.model_dump())
    await record_team_setting(
        tenant_id,
        SettingEvent("team_settings_changed", requester, "MCP"),
        before.model_dump(),
        settings.model_dump(),
    )
