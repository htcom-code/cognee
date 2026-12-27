from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends

from cognee.api.DTO import InDTO
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User


class CreateSystemAccountDTO(InDTO):
    name: str
    team_id: UUID
    access: Literal["read", "write"] = "read"
    api_access: bool = False


class ChangeSystemAccountDTO(InDTO):
    api_access: bool | None = None
    renews_keys: bool | None = None
    access: Literal["read", "write"] | None = None
    team_id: UUID | None = None


class IssueKeyDTO(InDTO):
    name: str | None = None


def get_system_accounts_router() -> APIRouter:
    """Accounts for tools. Every route is for server administrators only.

    To block an account and to lift that: ``/accounts/{user_id}/block`` and ``/approve``.
    """
    router = APIRouter()

    @router.get("")
    async def list_system_accounts_endpoint(user: User = Depends(get_authenticated_user)):
        """
        List the system accounts with their keys, without the keys themselves.

        ## Response
        - **accounts**: each `{"id", "name", "status", "team_id", "team", "access", "api_access",
          "renews_keys", "keys"}`. `status` is "active" or "blocked". A key is `{"id", "name",
          "label", "created_at", "last_used_at"}`, where `label` is its first characters
        - **mcp_ready** (bool): Whether `MCP_SERVER_SECRET` is set here. Without it, the keys of
          accounts without `api_access` are refused

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        """
        from cognee.modules.users.system_accounts.mcp_server import get_mcp_server_secret
        from cognee.modules.users.system_accounts.methods import list_system_accounts

        return {
            "accounts": await list_system_accounts(user),
            "mcp_ready": bool(get_mcp_server_secret()),
        }

    @router.get("/teams")
    async def list_all_teams_endpoint(user: User = Depends(get_authenticated_user)):
        """
        List every team of the server, to put a system account into.

        ## Response
        A list of `{"id", "name", "owner", "may_make_admins"}`, by name.

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        """
        from cognee.modules.users.approval.accounts import list_all_teams

        return await list_all_teams(user)

    @router.post("")
    async def create_system_account_endpoint(
        payload: CreateSystemAccountDTO, user: User = Depends(get_authenticated_user)
    ):
        """
        Create a system account in a team. It has no key yet.

        ## Request Parameters
        - **name** (str): What it is shown as. No other system account may have it
        - **team_id** (UUID): The team it works in
        - **access** (str): "read" (default) or "write"
        - **api_access** (bool): Whether its keys work on this API directly. By default they work
          through the MCP server only

        ## Error Codes
        - **400 Bad Request**: The name is empty or an address
        - **403 Forbidden**: Caller is no server administrator
        - **404 Not Found**: There is no such team
        - **409 Conflict**: The name is taken
        """
        from cognee.modules.users.system_accounts.methods import create_system_account

        account_id = await create_system_account(
            payload.name, payload.team_id, payload.access, user, payload.api_access
        )
        return {"id": account_id}

    @router.patch("/{account_id}")
    async def change_system_account_endpoint(
        account_id: UUID,
        payload: ChangeSystemAccountDTO,
        user: User = Depends(get_authenticated_user),
    ):
        """
        Change a system account. Only the fields sent are changed.

        ## Request Parameters
        - **api_access** (bool): Whether its keys work on this API directly
        - **renews_keys** (bool): Whether it may issue and revoke its own keys
        - **access** (str): "read" or "write" in its team
        - **team_id** (UUID): A team for an account that was removed from its own

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        - **404 Not Found**: There is no such system account or team
        - **409 Conflict**: The account is in a team already, or in none to set `access` in
        """
        from cognee.modules.users.system_accounts.methods import change_system_account

        await change_system_account(account_id, user, **payload.model_dump(exclude_unset=True))
        return {"id": account_id}

    @router.delete("/{account_id}")
    async def delete_system_account_endpoint(
        account_id: UUID, user: User = Depends(get_authenticated_user)
    ):
        """
        Delete a system account with its keys. What it wrote stays.

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        - **404 Not Found**: There is no such system account
        - **409 Conflict**: It owns datasets. They have to be deleted first; blocking always works
        """
        from cognee.modules.users.system_accounts.methods import delete_system_account

        await delete_system_account(account_id, user)
        return {"id": account_id}

    @router.post("/{account_id}/keys")
    async def issue_key_endpoint(
        account_id: UUID, payload: IssueKeyDTO, user: User = Depends(get_authenticated_user)
    ):
        """
        Issue a key for a system account.

        ## Response
        `{"id", "name", "label", "created_at", "last_used_at", "key"}`. `key` is in this answer
        only.

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        - **404 Not Found**: There is no such system account
        - **409 Conflict**: The account has as many keys as it may (`MAX_USER_API_KEYS`)
        """
        from cognee.modules.users.system_accounts.methods import issue_key

        return await issue_key(account_id, user, payload.name)

    @router.delete("/{account_id}/keys/{key_id}")
    async def revoke_key_endpoint(
        account_id: UUID, key_id: UUID, user: User = Depends(get_authenticated_user)
    ):
        """
        Revoke a key. The next request with it is refused.

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        - **404 Not Found**: The system account has no such key
        """
        from cognee.modules.users.system_accounts.methods import revoke_key

        await revoke_key(account_id, key_id, user)
        return {"id": key_id}

    return router
