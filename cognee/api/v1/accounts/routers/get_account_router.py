from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import Field

from cognee.api.DTO import InDTO
from cognee.api.v1.notifications.request_language import find_request_language
from cognee.modules.users.methods.get_authenticated_user import get_account_holder, get_any_account
from cognee.modules.users.methods.set_language import set_language
from cognee.modules.users.models import User
from cognee.modules.users.system_accounts.kind import account_kind


class AskAgainDTO(InDTO):
    message: str | None = None


class TeamRequestsDTO(InDTO):
    team_ids: list[UUID] = Field(min_length=1)
    message: str | None = None


def get_account_router() -> APIRouter:
    """The caller's own account and requests. Also for an account that waits for approval."""
    router = APIRouter()

    @router.get("")
    async def get_account(request: Request, user: User = Depends(get_any_account)):
        """
        Tell the caller what state their account is in.

        Answers an account that is waiting for approval or was rejected too, which every other
        route refuses. The web UI asks this when it starts, so the language it is shown in is
        kept here, for the messages that are sent to the person.

        ## Response
        - **id**, **email**: The account
        - **kind** (str): "person", "agent" or "system", and **name** of a system account
        - **status** (str): "approved", "waiting" or "rejected"
        - **since** (Optional[datetime]): When it came to this state
        - **reason** (Optional[str]): What the administrator wrote with the last decision
        - **approval_required** (bool): Whether this server approves accounts and takes requests
          to join teams (`ACCOUNT_APPROVAL`). There is then nothing to use outside of a team
        - **team_id** (Optional[UUID]): The team the caller works in
        - **is_administrator** (bool): Whether the caller is a server administrator
        - **may_create_team** (bool): Whether they may create a team
        - **waiting_accounts** (Optional[int]): Accounts to decide about, for an administrator
        - **waiting_team_requests** (Optional[int]): Requests to join the caller's current team,
          for its owner and admins
        - **waiting_access_requests** (Optional[int]): What the members of that team ask for,
          likewise
        - **has_asked** (bool): Whether they asked their data a question before
        - **has_connected** (bool): Whether a tool or a program worked with their account before
        - **has_password** (bool): Whether they can sign in with a password, and change it

        ## Error Codes
        - **401 Unauthorized**: Not signed in, or an account that was switched off
        """
        from cognee.modules.call_log.methods import get_first_uses
        from cognee.modules.users.approval.accounts import count_waiting_accounts, get_own_state
        from cognee.modules.users.approval.administrators import is_administrator
        from cognee.modules.users.approval.config import account_approval_enabled
        from cognee.modules.users.approval.team_requests import count_team_requests
        from cognee.modules.users.password_accounts.passwords import has_password
        from cognee.modules.users.permissions.methods import may_manage_users
        from cognee.modules.users.tenants.methods.access_requests import count_access_requests
        from cognee.modules.users.tenants.methods.authorized_create_tenant import may_create_tenant

        language = find_request_language(request)
        if language is not None and language != user.language:
            await set_language(user.id, language)
        enabled = account_approval_enabled()
        used = await get_first_uses(user.id)
        administrator = is_administrator(user)
        manages = (
            user.is_active
            and user.tenant_id is not None
            and await may_manage_users(user.id, user.tenant_id)
        )
        return {
            "id": user.id,
            "email": user.email,
            "kind": account_kind(user),
            "name": user.name,
            "status": user.account_status or "approved",
            **(await get_own_state(user) if enabled else {"since": None, "reason": None}),
            "approval_required": enabled,
            "team_id": user.tenant_id if user.is_active else None,
            "is_administrator": administrator,
            "may_create_team": user.is_active and await may_create_tenant(user),
            "waiting_accounts": await count_waiting_accounts() if administrator else None,
            "waiting_team_requests": (
                await count_team_requests(user.tenant_id) if enabled and manages else None
            ),
            "waiting_access_requests": (
                await count_access_requests(user.tenant_id) if manages else None
            ),
            "has_asked": used.asked,
            "has_connected": used.connected,
            "has_password": has_password(user),
        }

    @router.post("/request")
    async def ask_for_approval_again(
        payload: AskAgainDTO, user: User = Depends(get_account_holder)
    ):
        """
        Ask for approval once more, after the account was rejected.

        ## Request Parameters
        - **message** (Optional[str]): For the server administrators

        ## Error Codes
        - **409 Conflict**: The account is not rejected
        """
        from cognee.modules.users.approval.accounts import ask_again

        await ask_again(user, payload.message)
        return {"status": "waiting"}

    @router.get("/teams")
    async def list_joinable_teams_endpoint(user: User = Depends(get_account_holder)):
        """
        List the teams the caller can ask to join.

        Those that accept requests, without the ones the caller is in.

        ## Response
        A list of `{"id", "name"}`. A team shows nothing else to somebody outside of it.
        """
        from cognee.modules.users.approval.team_requests import list_joinable_teams

        return await list_joinable_teams(user)

    @router.get("/team-requests")
    async def list_own_team_requests(user: User = Depends(get_account_holder)):
        """
        List the caller's requests to join teams, the newest first.

        ## Response
        A list of `{"id", "team", "team_id", "state", "created_at", "message", "decided_at",
        "reason"}`.
        `state` is "waiting", "accepted", "rejected" or "withdrawn"; `reason` is what the team
        answered.
        """
        from cognee.modules.users.approval.team_requests import list_own_requests

        return await list_own_requests(user)

    @router.post("/team-requests")
    async def request_teams_endpoint(
        payload: TeamRequestsDTO, user: User = Depends(get_account_holder)
    ):
        """
        Ask to join one or more teams.

        Possible while the account waits for approval; a team sees the request once the account
        is approved. After a rejection the caller can ask again.

        ## Request Parameters
        - **team_ids** (List[UUID]): Teams of `GET /account/teams`. All are asked, or none
        - **message** (Optional[str]): For the owner and admins of these teams

        ## Error Codes
        - **403 Forbidden**: The account was rejected
        - **404 Not Found**: A team does not accept requests, or does not exist
        - **409 Conflict**: The caller is in one of the teams, or waits for its answer
        """
        from cognee.modules.users.approval.team_requests import list_own_requests, request_teams

        await request_teams(user, payload.team_ids, payload.message)
        return await list_own_requests(user)

    @router.delete("/team-requests/{request_id}")
    async def withdraw_team_request(request_id: UUID, user: User = Depends(get_account_holder)):
        """
        Withdraw a request to join a team that was not answered yet.

        ## Error Codes
        - **404 Not Found**: The caller has no such request
        - **409 Conflict**: The team has answered it already
        """
        from cognee.modules.users.approval.team_requests import withdraw_request

        await withdraw_request(user, request_id)
        return {"state": "withdrawn"}

    return router
