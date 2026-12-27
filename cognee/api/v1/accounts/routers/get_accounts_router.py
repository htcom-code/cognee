from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field

from cognee.api.DTO import InDTO
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User


class ReasonDTO(InDTO):
    reason: str | None = None


class TeamPlaceDTO(InDTO):
    team_id: UUID
    access: Literal["read", "write", "admin"] = "read"


class ApproveDTO(ReasonDTO):
    seen: Literal["waiting", "rejected", "approved"] = "waiting"
    teams: list[TeamPlaceDTO] = Field(
        default=[], description="The teams the person is added to with the approval."
    )


def get_accounts_router() -> APIRouter:
    """Decisions about accounts. Every route is for server administrators only."""
    router = APIRouter()

    @router.get("")
    async def list_accounts_endpoint(user: User = Depends(get_authenticated_user)):
        """
        List every person's account, without agents.

        For server administrators. Through MCP it needs the admin scope in the caller's team, as
        does every route here.

        ## Response
        - **accounts**: each `{"id", "email", "status", "is_administrator", "since", "reason",
          "message", "teams", "requested_teams"}`. `status` is "waiting", "approved",
          "rejected", or "inactive" for an account that was switched off in another way.
          `reason` is what was written with the last decision, `message` what a waiting person
          wrote when they asked again. A team is `{"id", "name", "owner"}`, the owner
          by their address
        - **teams**: all teams of the server, by name: `{"id", "name", "owner",
          "may_make_admins"}`
        - **datasets_without_team** (int): Datasets nobody reaches while `ACCOUNT_APPROVAL` is on

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        """
        from cognee.modules.users.approval.accounts import (
            count_datasets_without_team,
            list_accounts,
            list_all_teams,
        )

        accounts = await list_accounts(user)
        return {
            "accounts": accounts,
            "teams": await list_all_teams(user),
            "datasets_without_team": await count_datasets_without_team(),
        }

    @router.get("/history")
    async def get_history_endpoint(
        limit: int = Query(50, ge=1, le=200),
        offset: int = Query(0, ge=0),
        user: User = Depends(get_authenticated_user),
    ):
        """
        Read the history of all requests and decisions, the newest first.

        About accounts, administrators and every team. Rows cannot be changed or removed.

        ## Response
        `{"total", "events"}`, each event `{"id", "created_at", "action", "user_email",
        "actor_email", "team", "access", "reason", "via"}`. `via` is "mcp", "api" or "server".

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        """
        from cognee.modules.users.approval.history import get_history

        return await get_history(user, limit, offset)

    @router.post("/{user_id}/approve")
    async def approve_account_endpoint(
        user_id: UUID, payload: ApproveDTO, user: User = Depends(get_authenticated_user)
    ):
        """
        Approve an account that waits, or one that was rejected, and add it to teams: all, or
        nothing.

        ## Request Parameters
        - **seen** (str): The state the caller decided about, "waiting" or "rejected". With
          "approved" the account stays as it is and only gets the teams
        - **reason** (Optional[str]): Shown to the person and kept in the history
        - **teams**: The teams of the server the person is in afterwards, and what they may do
          in each. In one they were in before, nothing changes

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator, or names an admin of a team
          they do not own
        - **404 Not Found**: There is no such person or team
        - **409 Conflict**: The account is no longer in the state `seen`
        """
        from cognee.modules.users.approval.accounts import TeamPlace, approve_account

        places = [TeamPlace(place.team_id, place.access) for place in payload.teams]
        await approve_account(user_id, user, payload.reason, payload.seen, places)
        return {"status": "approved"}

    @router.post("/{user_id}/reject")
    async def reject_account_endpoint(
        user_id: UUID, payload: ReasonDTO, user: User = Depends(get_authenticated_user)
    ):
        """
        Reject an account that waits for approval. The person can ask again.

        ## Request Parameters
        - **reason** (Optional[str]): Shown to the person and kept in the history

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        - **404 Not Found**: There is no such person
        - **409 Conflict**: The account does not wait any more
        """
        from cognee.modules.users.approval.accounts import reject_account

        await reject_account(user_id, user, payload.reason)
        return {"status": "rejected"}

    @router.post("/{user_id}/block")
    async def block_account_endpoint(
        user_id: UUID, payload: ReasonDTO, user: User = Depends(get_authenticated_user)
    ):
        """
        Take the approval of an account back.

        Ends the person's access and that of their agents at once, API keys and MCP connections
        included. Their data and places in teams stay for when they are approved again.

        ## Request Parameters
        - **reason** (Optional[str]): Shown to the person and kept in the history

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        - **404 Not Found**: There is no such person
        - **409 Conflict**: The account is not approved, or is that of the last administrator, which
          has the `code` "last_administrator"
        """
        from cognee.modules.users.approval.accounts import block_account

        await block_account(user_id, user, payload.reason)
        return {"status": "rejected"}

    @router.put("/{user_id}/administrator")
    async def name_administrator(user_id: UUID, user: User = Depends(get_authenticated_user)):
        """
        Make an approved person a server administrator.

        That is a superuser: besides deciding about accounts they read and change the settings of
        the server, and read the whole provenance ledger.

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        - **404 Not Found**: There is no such approved person
        """
        from cognee.modules.users.approval.administrators import set_administrator

        await set_administrator(user_id, True, user)
        return {"is_administrator": True}

    @router.delete("/{user_id}/administrator")
    async def remove_administrator(user_id: UUID, user: User = Depends(get_authenticated_user)):
        """
        Make a server administrator a person like any other.

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        - **404 Not Found**: There is no such approved person
        - **409 Conflict**: The server has no other administrator. The `code` is
          "last_administrator"
        """
        from cognee.modules.users.approval.administrators import set_administrator

        await set_administrator(user_id, False, user)
        return {"is_administrator": False}

    return router
