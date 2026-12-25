from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from cognee.api.DTO import InDTO
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User

from .get_accounts_router import ReasonDTO


class AcceptRequestsDTO(InDTO):
    accepts: bool


class AcceptDTO(ReasonDTO):
    access: Literal["read", "write"]


def get_team_requests_router() -> APIRouter:
    """Requests to join a team, for its owner and admins. Below ``/permissions``."""
    router = APIRouter()

    @router.get("/tenants/{tenant_id}/requests")
    async def list_team_requests_endpoint(
        tenant_id: UUID, user: User = Depends(get_authenticated_user)
    ):
        """
        List the open requests to join a tenant, the oldest first.

        A request of somebody whose account is not approved yet is not among them.

        ## Response
        - **accepts** (bool): Whether people can ask to join
        - **requests**: each `{"id", "email", "state", "created_at", "message"}`

        ## Error Codes
        - **403 Forbidden**: Caller cannot manage users in the tenant
        """
        from cognee.modules.users.approval.team_requests import (
            list_team_requests,
            team_accepts_requests,
        )

        requests = await list_team_requests(tenant_id, user)
        return {"accepts": await team_accepts_requests(tenant_id), "requests": requests}

    @router.put("/tenants/{tenant_id}/requests")
    async def set_team_accepts_requests_endpoint(
        tenant_id: UUID, payload: AcceptRequestsDTO, user: User = Depends(get_authenticated_user)
    ):
        """
        Choose whether people can ask to join a tenant.

        When on, everybody who signs in to the server sees the tenant's name. When off, which is
        the default, people come in only when somebody adds them. Open requests stay open.

        ## Error Codes
        - **403 Forbidden**: Caller cannot manage users in the tenant
        """
        from cognee.modules.users.approval.team_requests import set_team_accepts_requests

        await set_team_accepts_requests(tenant_id, payload.accepts, user)
        return {"accepts": payload.accepts}

    @router.post("/tenants/{tenant_id}/requests/{request_id}/accept")
    async def accept_team_request(
        tenant_id: UUID,
        request_id: UUID,
        payload: AcceptDTO,
        user: User = Depends(get_authenticated_user),
    ):
        """
        Let the person who asked into the tenant.

        ## Request Parameters
        - **access** (str): "read" or "write", what they may do there at most
        - **reason** (Optional[str]): Shown to the person and kept in the history

        ## Error Codes
        - **403 Forbidden**: Caller cannot manage users in the tenant
        - **404 Not Found**: The tenant has no such request
        - **409 Conflict**: It was decided or withdrawn already
        """
        from cognee.modules.users.approval.team_requests import decide_team_request

        await decide_team_request(
            tenant_id, request_id, user, access=payload.access, reason=payload.reason
        )
        return {"state": "accepted"}

    @router.post("/tenants/{tenant_id}/requests/{request_id}/reject")
    async def reject_team_request(
        tenant_id: UUID,
        request_id: UUID,
        payload: ReasonDTO,
        user: User = Depends(get_authenticated_user),
    ):
        """
        Reject a request to join the tenant. The person can ask again.

        ## Request Parameters
        - **reason** (Optional[str]): Shown to the person and kept in the history

        ## Error Codes
        - **403 Forbidden**: Caller cannot manage users in the tenant
        - **404 Not Found**: The tenant has no such request
        - **409 Conflict**: It was decided or withdrawn already
        """
        from cognee.modules.users.approval.team_requests import decide_team_request

        await decide_team_request(tenant_id, request_id, user, access=None, reason=payload.reason)
        return {"state": "rejected"}

    @router.get("/tenants/{tenant_id}/history")
    async def get_team_history_endpoint(
        tenant_id: UUID,
        limit: int = Query(50, ge=1, le=200),
        offset: int = Query(0, ge=0),
        user: User = Depends(get_authenticated_user),
    ):
        """
        Read the history of a tenant's requests and members, the newest first.

        Only what belongs to this tenant. Decisions about accounts are not shown here.

        ## Response
        As `GET /accounts/history`.

        ## Error Codes
        - **403 Forbidden**: Caller cannot manage users in the tenant
        """
        from cognee.modules.users.approval.history import get_team_history

        return await get_team_history(tenant_id, user, limit, offset)

    return router
