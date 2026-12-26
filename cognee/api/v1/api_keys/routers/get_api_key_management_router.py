from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import JSONResponse

from cognee.api.DTO import InDTO, OutDTO
from cognee.modules.integrations.agent_identity import plugin_key_from_agent_email
from cognee.modules.users.api_key.create_api_key import create_api_key
from cognee.modules.users.api_key.delete_api_key import delete_api_key
from cognee.modules.users.api_key.exceptions import ApiKeyCreationError, ApiKeyNotFoundError
from cognee.modules.users.api_key.get_managed_api_keys import get_managed_api_keys
from cognee.modules.users.connections.methods import require_method
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User
from cognee.modules.users.models.UserApiKey import UserApiKey
from cognee.modules.users.system_accounts.kind import is_system
from cognee.modules.users.system_accounts.methods import issue_own_key, revoke_key_of
from cognee.modules.users.system_accounts.own_keys import require_own_keys
from cognee.shared.utils import send_telemetry


class ApiKeyCreationPayload(InDTO):
    name: str | None = None


class ApiKeyDTO(OutDTO):
    id: UUID
    name: str | None = None
    label: str | None = None
    kind: Literal["personal", "plugin", "agent"]
    agent_name: str | None = None
    created_at: datetime | None = None
    last_used_at: datetime | None = None


def _to_dto(api_key: UserApiKey, holder: User, user: User) -> ApiKeyDTO:
    kind, agent_name = "personal", None
    if holder.id != user.id:
        agent_name = plugin_key_from_agent_email(holder.email, user.id)
        kind = "plugin" if agent_name else "agent"
        agent_name = agent_name or holder.email.split("+")[0]
    return ApiKeyDTO(
        id=api_key.id,
        name=api_key.name,
        label=api_key.label,
        kind=kind,
        agent_name=agent_name,
        created_at=api_key.created_at,
        last_used_at=api_key.last_used_at,
    )


def get_api_key_management_router():
    api_key_management_router = APIRouter()

    @api_key_management_router.get("/api-keys")
    async def get_api_keys_for_user(
        user: User = Depends(get_authenticated_user),
    ) -> list[ApiKeyDTO]:
        """List the API keys of the authenticated user and of the agents they created.

        The key itself is never returned: it is shown once, in the response that creates it.
        label holds its first characters, to tell keys apart. kind is personal, plugin or
        agent, and agentName names the plugin or agent that holds the key. Returns an empty
        list when there are no keys.
        """
        send_telemetry(
            "Api Key Management API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": "GET /v1/auth/api-keys",
            },
        )

        managed = await get_managed_api_keys(user)
        return [_to_dto(api_key, holder, user) for api_key, holder in managed]

    @api_key_management_router.post("/api-keys")
    async def create_api_key_for_user(
        payload: ApiKeyCreationPayload,
        user: User = Depends(get_authenticated_user),
    ):
        """Create an API key for the authenticated user.

        Returns key, label, name and id. The key is only available in this response. A user
        who already holds MAX_USER_API_KEYS keys (default 100), or a failed write, gets 400
        with an error.message body.

        A system account needs an administrator's permission to renew its keys, or gets 403.
        So does a person's AI tool: through MCP only system accounts make keys. A person also
        gets 403 where administrators switched keys off, or want to be asked first.

        ## Request Parameters
        - **name** (Optional[str]): Human-readable label to store with the generated API
          key.
        """
        send_telemetry(
            "Api Key Management API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": "POST /v1/auth/api-keys",
            },
        )

        require_own_keys(user)
        if is_system(user):
            issued = await issue_own_key(user, payload.name)
            return {field: issued[field] for field in ("key", "label", "name", "id")}
        await require_method("key")
        try:
            api_key = await create_api_key(user, name=payload.name)

            return {
                "key": api_key.api_key,
                "label": api_key.label,
                "name": api_key.name,
                "id": api_key.id,
            }

        except ApiKeyCreationError as error:
            return JSONResponse(status_code=400, content={"error": {"message": error.message}})

    @api_key_management_router.delete("/api-keys/{api_key_id}")
    async def delete_api_key_for_user(
        api_key_id: UUID,
        user: User = Depends(get_authenticated_user),
    ):
        """Delete an API key of the authenticated user, or of an agent they created.

        Responds with a JSON null body on success. A key that does not exist, or that
        belongs to somebody else, is a 404.

        ## Path Parameters
        - **api_key_id** (UUID): UUID of the API key (from GET /api/v1/auth/api-keys).
        """
        send_telemetry(
            "Api Key Management API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": "DELETE /v1/auth/api-keys",
            },
        )
        require_own_keys(user)
        if is_system(user):
            return await revoke_key_of(user, api_key_id, user)
        try:
            return await delete_api_key(user, api_key_id)
        except ApiKeyNotFoundError:
            raise HTTPException(status_code=404, detail="API key not found")

    return api_key_management_router
