from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.responses import JSONResponse

from cognee.api.DTO import InDTO
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User


class MemberAccessDTO(InDTO):
    access: Literal["read", "write", "admin"] = "write"
    mcp_scope: Literal["off", "read", "write", "admin"] | None = None


class TeamMcpDTO(InDTO):
    enabled: bool
    default_scope: Literal["off", "read", "write"]


class TeamLlmDTO(InDTO):
    analysis: str | None = None
    answers: str | None = None


def get_team_settings_router() -> APIRouter:
    """The settings of a team: what its members may do, its MCP access and its models."""
    router = APIRouter()

    @router.patch("/tenants/{tenant_id}/users/{user_id}/access")
    async def set_member_access_endpoint(
        tenant_id: UUID,
        user_id: UUID,
        payload: MemberAccessDTO,
        user: User = Depends(get_authenticated_user),
    ):
        """
        Limit what a member of a tenant may do, whatever was shared with them.

        Only the fields sent are changed. A limit takes no grant away, so lifting it gives
        back what the member had. It holds for the member's API keys, agents and background
        work too.

        ## Request Parameters
        - **access** (str): "read", "write" or "admin", each including the one before. With
          "read" the member cannot add, change, delete or share anything in the tenant, their
          own datasets included, nor create a dataset. "admin" is managing the tenant: its
          members, what they may do, what is shared with all of them, its settings, and
          creating a tenant. It is the `manage_users` capability, granted and revoked here.
          The owner always manages.
        - **mcp_scope** (Optional[str]): "off", "read", "write" or "admin": the same limit
          for the AI tools the member connects through MCP. null is the tenant's default,
          which is never "admin". "admin" is for the owner and admins only.

        ## Error Codes
        - **400 Bad Request**: "access" was sent for the owner; the user is an admin through a
          role; "admin" was sent as scope for a user who does not manage; or the user is an agent
        - **403 Forbidden**: Caller cannot manage users in the tenant, or is not its owner and
          the user is the owner or an admin, or is to become one
        - **404 Not Found**: The user is not in the tenant
        """
        from cognee.modules.users.team_access import set_member_access

        await set_member_access(tenant_id, user_id, user.id, payload.model_dump(exclude_unset=True))
        return JSONResponse(status_code=200, content={"message": "Access changed."})

    @router.get("/mcp")
    async def get_mcp_access(
        tenant_id: UUID | None = None, user: User = Depends(get_authenticated_user)
    ):
        """
        How to reach the MCP server, and what it may do for the caller in a tenant.

        ## Request Parameters
        - **tenant_id** (Optional[UUID], query): A tenant the caller belongs to. Defaults to
          their current tenant, which is the one an AI tool works in

        ## Response
        - **server_url** (Optional[str]): The address to register in an AI tool
          (`MCP_PUBLIC_URL`), or null when the operator did not set it
        - **browser_sign_in** (bool): Whether the AI tool opens the browser to sign in. Without
          it the tool sends an API key
        - **tools**: each `{"name", "access"}`, where "access" is "read", "write" or "admin"
        - **access** (str): What the caller may do in the tenant without MCP, "read", "write"
          or "admin"
        - **scope** (str): What MCP may do for the caller, "off", "read", "write" or "admin"
        - **enabled**, **default_scope**: The tenant's settings, or null outside a tenant

        ## Error Codes
        - **403 Forbidden**: Caller is not a member of the tenant, or it does not exist
        """
        import os

        from cognee.modules.users.authentication.mcp_login import get_mcp_login_config
        from cognee.modules.users.permissions.methods import require_tenant_membership
        from cognee.modules.users.team_access import (
            get_mcp_level,
            get_own_level,
            get_team_mcp_settings,
        )
        from cognee.modules.users.team_access.mcp_tools import MCP_TOOLS

        if tenant_id is None:
            tenant_id = user.tenant_id
        elif tenant_id != user.tenant_id:
            await require_tenant_membership(user.id, tenant_id)
        settings = await get_team_mcp_settings(tenant_id) if tenant_id else None
        return JSONResponse(
            status_code=200,
            content={
                "server_url": os.getenv("MCP_PUBLIC_URL", "").strip() or None,
                "browser_sign_in": get_mcp_login_config() is not None,
                "tools": [{"name": name, "access": access} for name, access in MCP_TOOLS.items()],
                "access": await get_own_level(user, tenant_id),
                "scope": await get_mcp_level(user, tenant_id),
                "enabled": settings.enabled if settings else None,
                "default_scope": settings.default_scope if settings else None,
            },
        )

    @router.put("/tenants/{tenant_id}/mcp")
    async def set_team_mcp(
        tenant_id: UUID, payload: TeamMcpDTO, user: User = Depends(get_authenticated_user)
    ):
        """
        Switch MCP on or off for a tenant, and set what it may do for members by default.

        The default holds for the members without an "mcp_scope" of their own. MCP never does
        more than the member may do without it.

        ## Error Codes
        - **403 Forbidden**: Caller cannot manage users in the tenant
        """
        from cognee.modules.users.team_access import TeamMcpSettings, set_team_mcp_settings

        await set_team_mcp_settings(tenant_id, TeamMcpSettings(**payload.model_dump()), user)
        return JSONResponse(status_code=200, content={"message": "MCP settings changed."})

    @router.get("/tenants/{tenant_id}/llm")
    async def get_team_llm(tenant_id: UUID, user: User = Depends(get_authenticated_user)):
        """
        The models a tenant uses, and those it may choose from. Never a key or an address.

        ## Response
        - **choices**: each `{"id", "label", "provider", "model"}`, the entries of
          `LLM_MODEL_CHOICES`; empty when the operator offers none
        - **analysis**, **answers** (Optional[str]): The chosen ids; null is the server's model.
          An id that is not in "choices" is no longer offered, and what needs it fails
        - **server**: the server's own model for "analysis", "summaries", "answers" and "other"
          calls, and for "images" and "sound" (videos too), each `{"provider", "model"}`, and
          the "embedding" model with its "dimensions"

        ## Error Codes
        - **403 Forbidden**: Caller cannot manage users in the tenant
        """
        from cognee.infrastructure.databases.vector.embeddings.config import (
            get_embedding_config,
            resolve_embedding_defaults,
        )
        from cognee.infrastructure.llm.config import get_llm_config
        from cognee.infrastructure.llm.model_choices import get_llm_model_choices
        from cognee.modules.settings.team_llm import get_team_llm_choice
        from cognee.modules.users.permissions.methods import has_user_management_permission

        await has_user_management_permission(user.id, tenant_id)

        server = get_llm_config()
        stages = {
            "analysis": server.stage_config("extraction"),
            "summaries": server.stage_config("summarization"),
            "answers": server.stage_config("query"),
            "other": server,
        }
        provider, model, dimensions = resolve_embedding_defaults(get_embedding_config(), server)
        return JSONResponse(
            status_code=200,
            content={
                "choices": [
                    choice.model_dump(include={"id", "label", "provider", "model"})
                    for choice in get_llm_model_choices().values()
                ],
                **(await get_team_llm_choice(tenant_id)).model_dump(),
                "server": {
                    **{
                        name: {"provider": config.llm_provider, "model": config.llm_model}
                        for name, config in stages.items()
                    },
                    "images": {
                        "provider": server.llm_provider,
                        "model": server.image_transcribe_model or server.llm_model,
                    },
                    "sound": {
                        "provider": server.llm_provider,
                        "model": server.transcription_model,
                    },
                    "embedding": {"provider": provider, "model": model, "dimensions": dimensions},
                },
            },
        )

    @router.put("/tenants/{tenant_id}/llm")
    async def set_team_llm(
        tenant_id: UUID, payload: TeamLlmDTO, user: User = Depends(get_authenticated_user)
    ):
        """
        Choose the models of a tenant.

        ## Request Parameters
        - **analysis** (Optional[str]): For reading documents into the graph and summarizing
          them. An id of "choices" in GET, or null for the server's model.
        - **answers** (Optional[str]): For answers and every other text call.

        ## Error Codes
        - **400 Bad Request**: The server does not offer the model
        - **403 Forbidden**: Caller cannot manage users in the tenant
        """
        from cognee.modules.settings.team_llm import TeamLlmChoice, set_team_llm_choice

        await set_team_llm_choice(tenant_id, TeamLlmChoice(**payload.model_dump()), user)
        return JSONResponse(status_code=200, content={"message": "Models changed."})

    return router
