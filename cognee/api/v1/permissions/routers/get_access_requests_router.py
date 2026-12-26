from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends

from cognee.api.DTO import InDTO
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User


class AskDTO(InDTO):
    kind: Literal["access", "dataset"]
    access: Literal["read", "write", "admin"]
    about: str | None = None
    message: str | None = None


class RejectDTO(InDTO):
    reason: str | None = None


class GiveDTO(RejectDTO):
    access: Literal["read", "write", "admin", "delete"]
    dataset_id: UUID | None = None


def get_access_requests_router() -> APIRouter:
    """What members ask their team for. Below ``/permissions``."""
    router = APIRouter()

    @router.get("/tenants/{tenant_id}/my-access")
    async def get_my_access(tenant_id: UUID, user: User = Depends(get_authenticated_user)):
        """
        What the caller may do in a tenant, whom to ask for more, and what they asked for.

        ## Response
        - **team**: `{"id", "name"}`
        - **access**: "read", "write" or "admin"
        - **ask**: the owner first and then the admins: `{"email", "is_owner"}`
        - **requests**: the newest first: `{"id", "kind", "access", "about", "message",
          "created_at", "state", "decided_at", "reason", "given"}`. `state` is "waiting",
          "accepted" or "rejected". `given` is `{"access", "dataset"}` once accepted, which can
          be less than was asked for; `dataset` is `{"id", "name"}`, or null for a level

        ## Error Codes
        - **403 Forbidden**: Caller is not in the tenant, is an agent or a system account, or
          asks through MCP without the admin scope
        """
        from cognee.modules.users.tenants.methods.access_requests import get_own_access

        return await get_own_access(tenant_id, user)

    @router.post("/tenants/{tenant_id}/my-access/requests")
    async def request_access_endpoint(
        tenant_id: UUID, payload: AskDTO, user: User = Depends(get_authenticated_user)
    ):
        """
        Ask the owner and admins of a tenant for a higher level, or for a dataset.

        ## Request Parameters
        - **kind** (str): "access" for a level in the tenant, or "dataset"
        - **access** (str): the level, or "read" or "write" for a dataset
        - **about** (Optional[str]): which dataset, in the caller's words
        - **message** (Optional[str]): why

        ## Response
        As `GET /tenants/{tenant_id}/my-access`.

        ## Error Codes
        - **400 Bad Request**: The level is not above the caller's, or no dataset is described
        - **403 Forbidden**: As for `GET`
        - **409 Conflict**: The caller waits for an answer about their level already
        """
        from cognee.modules.users.tenants.methods.access_requests import (
            get_own_access,
            request_access,
        )

        await request_access(
            tenant_id,
            user,
            kind=payload.kind,
            access=payload.access,
            about=payload.about,
            message=payload.message,
        )
        return await get_own_access(tenant_id, user)

    @router.delete("/tenants/{tenant_id}/my-access/requests/{request_id}")
    async def withdraw_access_request_endpoint(
        tenant_id: UUID, request_id: UUID, user: User = Depends(get_authenticated_user)
    ):
        """
        Withdraw a request that was not answered yet.

        ## Error Codes
        - **404 Not Found**: The caller has no such request
        - **409 Conflict**: It was answered already
        """
        from cognee.modules.users.tenants.methods.access_requests import withdraw_access_request

        await withdraw_access_request(tenant_id, request_id, user)
        return {"state": "withdrawn"}

    @router.post("/tenants/{tenant_id}/my-access/requests/{request_id}/close")
    async def close_access_request_endpoint(
        tenant_id: UUID, request_id: UUID, user: User = Depends(get_authenticated_user)
    ):
        """
        Put an answer away that the caller has read. It is not listed any more.

        ## Error Codes
        - **404 Not Found**: The caller has no such request
        - **409 Conflict**: It was not answered yet
        """
        from cognee.modules.users.tenants.methods.access_requests import close_access_request

        await close_access_request(tenant_id, request_id, user)
        return {"closed": True}

    @router.get("/tenants/{tenant_id}/access-requests")
    async def list_access_requests_endpoint(
        tenant_id: UUID, user: User = Depends(get_authenticated_user)
    ):
        """
        List what the members of a tenant ask for, the oldest first.

        Requests to join are `GET /tenants/{tenant_id}/requests`.

        ## Response
        - **requests**: each `{"id", "email", "current_access", "kind", "access", "about",
          "message", "created_at"}`
        - **datasets**: those the caller can give, by name: `{"id", "name"}`. Empty while the
          caller works in another tenant

        ## Error Codes
        - **403 Forbidden**: Caller cannot manage users in the tenant
        """
        from cognee.modules.users.tenants.methods.access_requests import list_access_requests

        return await list_access_requests(tenant_id, user)

    @router.post("/tenants/{tenant_id}/access-requests/{request_id}/accept")
    async def accept_access_request_endpoint(
        tenant_id: UUID,
        request_id: UUID,
        payload: GiveDTO,
        user: User = Depends(get_authenticated_user),
    ):
        """
        Give a member what they asked for, or less.

        ## Request Parameters
        - **access** (str): the level, or "read", "write" or "delete" for a dataset, each with
          those before it
        - **dataset_id** (Optional[UUID]): for a request about a dataset, which one
        - **reason** (Optional[str]): shown to the person and kept in the history

        ## Error Codes
        - **400 Bad Request**: It does not fit the request, or is less than the person has
        - **403 Forbidden**: Caller cannot manage users in the tenant, or makes an admin without
          owning it
        - **404 Not Found**: The tenant has no such request
        - **409 Conflict**: It was decided or withdrawn already
        - **410 Gone**: The dataset does not exist, or the caller cannot share it in the tenant
        """
        from cognee.modules.users.tenants.methods.access_requests import accept_access_request

        await accept_access_request(
            tenant_id,
            request_id,
            user,
            access=payload.access,
            dataset_id=payload.dataset_id,
            reason=payload.reason,
        )
        return {"state": "accepted"}

    @router.post("/tenants/{tenant_id}/access-requests/{request_id}/reject")
    async def reject_access_request_endpoint(
        tenant_id: UUID,
        request_id: UUID,
        payload: RejectDTO,
        user: User = Depends(get_authenticated_user),
    ):
        """
        Reject what a member asked for. They can ask again.

        ## Request Parameters
        - **reason** (Optional[str]): shown to the person and kept in the history

        ## Error Codes
        - **403 Forbidden**: Caller cannot manage users in the tenant
        - **404 Not Found**: The tenant has no such request
        - **409 Conflict**: It was decided or withdrawn already
        """
        from cognee.modules.users.tenants.methods.access_requests import reject_access_request

        await reject_access_request(tenant_id, request_id, user, reason=payload.reason)
        return {"state": "rejected"}

    return router
