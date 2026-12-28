from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Body, Depends, Query
from fastapi.responses import JSONResponse
from pydantic import EmailStr, Field

from cognee import __version__ as cognee_version
from cognee.api.DTO import InDTO
from cognee.modules.call_log.current_call import note_call
from cognee.modules.users.connections.credential import ConnectionLimitError, current_credential
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User
from cognee.modules.users.permissions.methods import (
    authorized_get_principal_datasets as method_authorized_get_principal_datasets,
)
from cognee.modules.users.tenants.methods.get_tenant_roles import (
    get_tenant_roles as method_get_tenant_roles,
)
from cognee.modules.users.tenants.methods.get_user_roles import (
    get_user_roles as method_get_user_roles,
)
from cognee.modules.users.tenants.methods.get_user_tenants import (
    get_user_tenants as method_get_user_tenants,
)
from cognee.modules.users.tenants.methods.get_users_in_role import (
    get_users_in_role as method_get_users_in_roles,
)
from cognee.modules.users.tenants.methods.get_users_in_tenant import (
    get_users_in_tenant as method_get_users_in_tenant,
)
from cognee.shared.utils import send_telemetry


class SelectTenantDTO(InDTO):
    tenant_id: UUID | None = None


class AddTenantUserDTO(InDTO):
    email: EmailStr


class ShareChangeDTO(InDTO):
    principal_id: UUID
    permissions: list[Literal["read", "write", "delete", "share"]] = Field(
        description="Everything the principal has on the dataset afterwards. Empty ends the share."
    )


class ChangeDatasetSharingDTO(InDTO):
    changes: list[ShareChangeDTO]


class NewMemberDTO(InDTO):
    user_id: UUID
    access: Literal["read", "write", "admin"] = "read"


class NewMemberShareDTO(InDTO):
    dataset_id: UUID
    permissions: list[Literal["read", "write", "delete", "share"]] = Field(min_length=1)


class AddNewMembersDTO(InDTO):
    members: list[NewMemberDTO]
    shares: list[NewMemberShareDTO] = Field(
        default=[], description="What every new member gets, by dataset."
    )


def get_permissions_router() -> APIRouter:
    permissions_router = APIRouter()

    @permissions_router.post("/datasets/{principal_id}")
    async def give_datasets_permission_to_principal(
        principal_id: UUID,
        permission_name: str = Query(
            ...,
            examples=["read"],
            description="Permission to grant. One of 'read', 'write', 'delete', 'share'.",
        ),
        dataset_ids: list[UUID] = Body(
            ...,
            examples=[["a1b2c3d4-5717-4562-b3fc-2c963f66afa6"]],
            description=(
                "Dataset UUIDs to grant permission on. "
                "List your datasets via GET /api/v1/datasets to get real ids."
            ),
        ),
        user: User = Depends(get_authenticated_user),
    ):
        """
        Grant permission on datasets to a principal (user, role or tenant).

        This endpoint allows granting specific permissions on one or more datasets
        to a principal. The authenticated user must have the share permission on the
        specified datasets. To share with a role or a whole tenant they must also manage
        that tenant (its owner or an admin).

        ## Path Parameters
        - **principal_id** (UUID): The UUID of the principal (user, role or tenant) to grant permission to

        ## Request Parameters
        - **permission_name** (str, query): Permission to grant. One of "read", "write", "delete", "share".
        - **dataset_ids** (List[UUID], JSON body): Array of dataset UUIDs to grant permission on.

        ## Response
        Returns a success message indicating permission was assigned.

        ## Error Codes
        - **400 Bad Request**: Invalid request parameters
        - **403 Forbidden**: User doesn't have permission to grant access
        - **500 Internal Server Error**: Error granting permission
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"POST /v1/permissions/datasets/{principal_id!s}",
                "dataset_ids": str(dataset_ids),
                "principal_id": str(principal_id),
                "cognee_version": cognee_version,
            },
        )

        from cognee.modules.users.permissions.methods import authorized_give_permission_on_datasets

        await authorized_give_permission_on_datasets(
            principal_id,
            [dataset_id for dataset_id in dataset_ids],
            permission_name,
            user.id,
        )

        return JSONResponse(
            status_code=200, content={"message": "Permission assigned to principal"}
        )

    @permissions_router.delete("/datasets/{principal_id}")
    async def revoke_datasets_permission_from_principal(
        permission_name: str,
        dataset_ids: list[UUID],
        principal_id: UUID,
        user: User = Depends(get_authenticated_user),
    ):
        """
        Revoke permission on datasets from a principal (user, role or tenant).

        The caller needs the share permission on the datasets. Whoever manages a tenant
        can also take back what was shared with it or its roles by somebody else.
        It holds from the principal's next request on.

        ## Path Parameters
        - **principal_id** (UUID): The UUID of the principal to revoke permission from

        ## Request Parameters
        - **permission_name** (str): The name of the permission to revoke (e.g., "read", "write", "delete")
        - **dataset_ids** (List[UUID]): List of dataset UUIDs to revoke permission on

        ## Error Codes
        - **400 Bad Request**: The principal owns one of the datasets. Its owner keeps every
          right on a dataset, whoever asks
        - **403 Forbidden**: Caller has no share permission on the datasets
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"DELETE /v1/permissions/datasets/{principal_id!s}",
                "dataset_ids": str(dataset_ids),
                "principal_id": str(principal_id),
                "cognee_version": cognee_version,
            },
        )

        from cognee.modules.users.permissions.methods import (
            authorized_revoke_permission_on_datasets,
        )

        await authorized_revoke_permission_on_datasets(
            principal_id,
            [dataset_id for dataset_id in dataset_ids],
            permission_name,
            user.id,
        )

        return JSONResponse(
            status_code=200, content={"message": "Permission revoked from principal"}
        )

    @permissions_router.get("/principals/{principal_id}/datasets")
    async def get_principal_datasets(
        principal_id: UUID,
        permission_name: str = Query(
            "read",
            examples=["read"],
            description="Permission to read back. One of 'read', 'write', 'delete', 'share'.",
        ),
        tenant_id: UUID | None = Query(
            default=None,
            description="A tenant the caller belongs to. Defaults to their current tenant.",
        ),
        user: User = Depends(get_authenticated_user),
    ):
        """
        List the datasets a principal holds a permission on.

        A principal is a user, a role or a tenant. What the caller may ask about
        depends on which: themselves or any user if they can manage users; a role
        of this tenant they belong to, or any of its roles if they can manage
        users; and only the tenant that is asked about. Results are always
        narrowed to that tenant: the caller's current one, or `tenant_id`.

        ## Path Parameters
        - **principal_id** (UUID): The principal UUID — a user, role or tenant.

        ## Request Parameters
        - **permission_name** (str): Permission to list. Defaults to "read".
        - **tenant_id** (Optional[UUID]): A tenant the caller belongs to. Defaults to their
          current tenant.

        ## Response
        Returns a JSON list of dataset objects the principal has that permission on.

        ## Error Codes
        - **403 Forbidden**: Caller may not ask about this principal, or is not in the tenant
        - **404 Not Found**: Principal does not exist in the tenant
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"GET /v1/permissions/principals/{principal_id!s}/datasets",
                "principal_id": str(principal_id),
                "permission_name": permission_name,
                "cognee_version": cognee_version,
            },
        )

        datasets = await method_authorized_get_principal_datasets(
            principal_id, permission_name, user.id, tenant_id
        )

        return JSONResponse(
            status_code=200,
            content=[dataset.to_json() for dataset in datasets],
        )

    @permissions_router.post("/roles")
    async def create_role(
        role_name: str = Query(
            ...,
            examples=["engineering"],
            description="Name of the role to create. Must be unique within the caller's tenant.",
        ),
        user: User = Depends(get_authenticated_user),
    ):
        """
        Create a new role.

        This endpoint creates a new role with the specified name in the caller's
        current tenant. Roles are used to group permissions and can be assigned to
        users to manage access control more efficiently. The authenticated user
        must be able to manage users in the tenant; the tenant owner always can.

        ## Request Parameters
        - **role_name** (str): The name of the role to create

        ## Response
        Returns a success message indicating the role was created.

        ## Error Codes
        - **400 Bad Request**: Invalid role name or role already exists
        - **403 Forbidden**: User cannot manage users in their current tenant
        - **500 Internal Server Error**: Error creating the role
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": "POST /v1/permissions/roles",
                "role_name": role_name,
                "tenant_id": str(user.tenant_id),
                "cognee_version": cognee_version,
            },
        )

        from cognee.modules.users.roles.methods import create_role as create_role_method

        role_id = await create_role_method(role_name=role_name, owner_id=user.id)

        return JSONResponse(
            status_code=200,
            content={
                "message": "Role created for tenant",
                "role_id": str(role_id),
                "tenant_id": str(user.tenant_id),
            },
        )

    @permissions_router.delete("/roles/{role_id}")
    async def delete_role_endpoint(role_id: UUID, user: User = Depends(get_authenticated_user)):
        """
        Delete a role and all its associations.

        Removes all user-role memberships and ACL entries for this role,
        then deletes the role. The authenticated user must be able to manage
        users in the tenant.

        ## Path Parameters
        - **role_id** (UUID): The UUID of the role to delete
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"DELETE /v1/permissions/roles/{role_id!s}",
                "role_id": str(role_id),
                "cognee_version": cognee_version,
            },
        )

        from cognee.modules.users.roles.methods import delete_role as delete_role_method

        await delete_role_method(role_id=role_id, owner_id=user.id)

        return JSONResponse(status_code=200, content={"message": "Role deleted"})

    @permissions_router.post("/users/{user_id}/roles")
    async def add_user_to_role(
        user_id: UUID,
        role_id: UUID = Query(
            ...,
            examples=["b2c3d4e5-6717-4562-b3fc-2c963f66afa7"],
            description=(
                "UUID of the role to assign. Returned by POST /api/v1/permissions/roles "
                "or GET /api/v1/permissions/tenants/{tenant_id}/roles."
            ),
        ),
        user: User = Depends(get_authenticated_user),
    ):
        """
        Add a user to a role.

        This endpoint assigns a user to a specific role, granting them all the
        permissions associated with that role. The authenticated user must be
        able to manage users in the role's tenant, and must hold every
        capability the role carries: managing users is not a way to reach
        capabilities the caller was never given. The tenant owner always can.

        ## Path Parameters
        - **user_id** (UUID): The UUID of the user to add to the role

        ## Request Parameters
        - **role_id** (UUID, query): The UUID of the role to assign the user to

        ## Response
        Returns a success message indicating the user was added to the role.

        ## Error Codes
        - **400 Bad Request**: Invalid user or role ID
        - **403 Forbidden**: User cannot manage users in the tenant, or the role
          carries a capability the user does not hold
        - **404 Not Found**: User or role doesn't exist, or the user is not a
          member of the role's tenant
        - **409 Conflict**: The user already has the role
        - **500 Internal Server Error**: Error adding user to role
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"POST /v1/permissions/users/{user_id!s}/roles",
                "user_id": str(user_id),
                "role_id": str(role_id),
                "cognee_version": cognee_version,
            },
        )

        from cognee.modules.users.roles.methods import add_user_to_role as add_user_to_role_method

        await add_user_to_role_method(user_id=user_id, role_id=role_id, owner_id=user.id)

        return JSONResponse(status_code=200, content={"message": "User added to role"})

    @permissions_router.delete("/users/{user_id}/roles")
    async def remove_user_from_role_endpoint(
        user_id: UUID, role_id: UUID, user: User = Depends(get_authenticated_user)
    ):
        """
        Remove a user from a role.

        The authenticated user must be able to manage users in the tenant.

        ## Path Parameters
        - **user_id** (UUID): The UUID of the user to remove from the role

        ## Request Parameters
        - **role_id** (UUID): The UUID of the role to remove the user from
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"DELETE /v1/permissions/users/{user_id!s}/roles",
                "user_id": str(user_id),
                "role_id": str(role_id),
                "cognee_version": cognee_version,
            },
        )

        from cognee.modules.users.roles.methods import (
            remove_user_from_role as remove_user_from_role_method,
        )

        await remove_user_from_role_method(user_id=user_id, role_id=role_id, owner_id=user.id)

        return JSONResponse(status_code=200, content={"message": "User removed from role"})

    @permissions_router.post("/users/{user_id}/tenants")
    async def add_user_to_tenant(
        user_id: UUID, tenant_id: UUID, user: User = Depends(get_authenticated_user)
    ):
        """
        Add a user to a tenant.

        This endpoint assigns a user to a specific tenant, allowing them to access
        resources and data associated with that tenant. The authenticated user must
        be able to manage users in the tenant; the tenant owner always can.

        ## Path Parameters
        - **user_id** (UUID): The UUID of the user to add to the tenant

        ## Request Parameters
        - **tenant_id** (UUID): The UUID of the tenant to assign the user to

        ## Response
        Returns a success message indicating the user was added to the tenant.

        ## Error Codes
        - **400 Bad Request**: Invalid user or tenant ID
        - **403 Forbidden**: User doesn't have permission to assign tenants
        - **404 Not Found**: User or tenant doesn't exist
        - **500 Internal Server Error**: Error adding user to tenant
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"POST /v1/permissions/users/{user_id!s}/tenants",
                "user_id": str(user_id),
                "tenant_id": str(tenant_id),
                "cognee_version": cognee_version,
            },
        )

        from cognee.modules.users.tenants.methods import add_user_to_tenant

        note_call(tenant_id=tenant_id)
        await add_user_to_tenant(user_id=user_id, tenant_id=tenant_id, owner_id=user.id)

        return JSONResponse(status_code=200, content={"message": "User added to tenant"})

    @permissions_router.get("/tenants/{tenant_id}/users/{user_id}/datasets")
    async def get_datasets_to_hand_over_endpoint(
        tenant_id: UUID, user_id: UUID, user: User = Depends(get_authenticated_user)
    ) -> list[dict[str, str]]:
        """
        The datasets a user and their agents have in a tenant, for whoever removes them.

        Whoever removes the user names a member who takes care of these.

        ## Response
        A list of `{"id", "name"}`, by name.

        ## Error Codes
        - **403 Forbidden**: The requester may not manage the users of the tenant
        """
        from cognee.modules.users.tenants.methods import get_datasets_to_hand_over

        datasets = await get_datasets_to_hand_over(user_id, tenant_id, user.id)
        return [{"id": str(dataset.id), "name": dataset.name} for dataset in datasets]

    @permissions_router.delete("/tenants/{tenant_id}/users/{user_id}")
    async def remove_user_from_tenant_endpoint(
        tenant_id: UUID,
        user_id: UUID,
        successor_id: UUID | None = None,
        user: User = Depends(get_authenticated_user),
    ):
        """
        Remove a user from a tenant.

        The tenant owner or any user with ``has_user_management_permission`` in the
        tenant (an admin) can remove users from the tenant; to remove an admin takes the
        right to revoke capabilities, which only the owner has by default. The tenant
        owner cannot be removed from their own tenant. This removes the user
        from all roles in the tenant and revokes their permissions on datasets
        belonging to the tenant. Data owned by the removed user (e.g. datasets they
        created) remains in the tenant, and the successor gets every permission on it.

        ## Path Parameters
        - **tenant_id** (UUID): The UUID of the tenant
        - **user_id** (UUID): The UUID of the user to remove from the tenant

        ## Query Parameters
        - **successor_id** (Optional[UUID]): The member who takes care of the user's
          datasets from now on. Needed when there are any.

        ## Response
        Returns a success message indicating the user was removed from the tenant.

        ## Error Codes
        - **400 Bad Request**: Attempt to remove the tenant owner from their own tenant
        - **403 Forbidden**: Requester is not the tenant owner and does not have
          ``has_user_management_permission`` in the tenant, or the user is an admin and
          the requester may not revoke capabilities
        - **404 Not Found**: Tenant not found, user or successor not found or not in the tenant
        - **409 Conflict**: The user has datasets in the tenant and no successor was named
          (`code` is `successor_needed`)
        - **500 Internal Server Error**: Error removing user from tenant
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"DELETE /v1/permissions/tenants/{tenant_id!s}/users/{user_id!s}",
                "tenant_id": str(tenant_id),
                "user_id": str(user_id),
                "cognee_version": cognee_version,
            },
        )

        from cognee.modules.users.tenants.methods import remove_user_from_tenant

        await remove_user_from_tenant(
            user_id=user_id, tenant_id=tenant_id, owner_id=user.id, successor_id=successor_id
        )

        return JSONResponse(status_code=200, content={"message": "User removed from tenant"})

    @permissions_router.post("/tenants")
    async def create_tenant(
        tenant_name: str, select: bool = True, user: User = Depends(get_authenticated_user)
    ):
        """
        Create a new tenant.

        This endpoint creates a new tenant with the specified name. Tenants are used
        to organize users and resources in multi-tenant environments, providing
        isolation and access control between different groups or organizations.

        Only the server's superuser and whoever manages a tenant already (its owner
        or an admin) may create one. The caller owns the new tenant.

        ## Request Parameters
        - **tenant_name** (str): The name of the tenant to create
        - **select** (bool): Whether the caller works in the new tenant from now on. Defaults to
          true; with false their current tenant stays

        ## Response
        Returns a success message indicating the tenant was created.

        ## Error Codes
        - **400 Bad Request**: Invalid tenant name or tenant already exists
        - **403 Forbidden**: Caller is neither the superuser nor a manager of a tenant
        - **500 Internal Server Error**: Error creating the tenant
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": "POST /v1/permissions/tenants",
                "tenant_name": tenant_name,
                "cognee_version": cognee_version,
            },
        )

        from cognee.modules.users.tenants.methods import authorized_create_tenant

        note_call(target=tenant_name)
        tenant_id = await authorized_create_tenant(tenant_name, user, select)

        return JSONResponse(
            status_code=200, content={"message": "Tenant created.", "tenant_id": str(tenant_id)}
        )

    @permissions_router.post("/tenants/select")
    async def select_tenant(payload: SelectTenantDTO, user: User = Depends(get_authenticated_user)):
        """
        Select current tenant.

        This endpoint selects a tenant with the specified UUID. Tenants are used
        to organize users and resources in multi-tenant environments, providing
        isolation and access control between different groups or organizations.

        Sending a null/None value as tenant_id selects his default single user tenant

        ## Request Parameters
        - **tenant_id** (Union[UUID, None]): UUID of the tenant to select, If null/None is provided use the default single user tenant

        ## Response
        Returns a success message along with selected tenant id.
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"POST /v1/permissions/tenants/{payload.tenant_id!s}",
                "tenant_id": str(payload.tenant_id),
            },
        )

        from cognee.modules.users.tenants.methods import select_tenant as select_tenant_method

        credential = current_credential.get()
        if credential is not None and credential.tenant_id is not None:
            raise ConnectionLimitError(
                "This connection works in one team only. Make another one for another team."
            )
        note_call(target_id=payload.tenant_id)
        await select_tenant_method(user_id=user.id, tenant_id=payload.tenant_id)

        return JSONResponse(
            status_code=200,
            content={"message": "Tenant selected.", "tenant_id": str(payload.tenant_id)},
        )

    @permissions_router.get("/datasets/{dataset_id}/system-accounts")
    async def list_system_accounts_for_dataset(
        dataset_id: UUID, user: User = Depends(get_authenticated_user)
    ):
        """
        List the system accounts a dataset can be shared with, and what they have on it.

        Those of the dataset's tenant. Share with one by its id, as with a person.

        ## Response
        A list of `{"id", "name", "permissions"}`, where `permissions` are those given to the
        account itself, without what is shared with the whole tenant.

        ## Error Codes
        - **403 Forbidden**: Caller has no share permission on the dataset
        """
        from cognee.modules.users.system_accounts.methods import list_grants_on_dataset

        return JSONResponse(status_code=200, content=await list_grants_on_dataset(dataset_id, user))

    @permissions_router.get("/datasets/{dataset_id}/grants")
    async def list_personal_grants(dataset_id: UUID, user: User = Depends(get_authenticated_user)):
        """
        List who was given a dataset personally: people, agents and system accounts.

        What is shared with a whole tenant or a role is not listed.

        ## Response
        A list of `{"id", "name", "kind", "is_owner", "permissions", "still_through"}`, the
        owner first. `name` is a person's address. `kind` is "person", "agent" or "system".
        `still_through` holds "team", "role" or "agent" (an agent of their own) where that
        lets them read the dataset too, so they keep it when their own grant ends.

        ## Error Codes
        - **403 Forbidden**: Caller has no share permission on the dataset, is an agent or a
          system account, or asks through MCP without the admin scope
        """
        from cognee.modules.users.permissions.methods import authorized_get_personal_grants

        return JSONResponse(
            status_code=200, content=await authorized_get_personal_grants(dataset_id, user)
        )

    @permissions_router.get("/datasets/{dataset_id}/sharing")
    async def get_dataset_sharing(dataset_id: UUID, user: User = Depends(get_authenticated_user)):
        """
        Everything a dialog to share a dataset shows, in one answer.

        ## Response
        - **dataset**: `{"id", "name"}`
        - **team**: null for a dataset in no tenant, else `{"id", "name", "member_count",
          "permissions", "may_share"}`. `permissions` is what everybody in the tenant was given,
          `may_share` whether the caller can give it to everybody
        - **grants**: as `GET /datasets/{dataset_id}/grants`, with `is_you`, `created_by` (who
          made an agent) and `reads_only` (their level in the tenant lets them only read)
        - **roles**: the roles that have the dataset, whose members reach it without a grant of
          their own, by name: `{"id", "name", "member_count", "permissions"}`
        - **candidates**: the members, agents and system accounts of the tenant without a grant
          of their own, by name: `{"id", "name", "kind", "created_by", "reads_only"}`

        ## Error Codes
        - **403 Forbidden**: Caller has no share permission on the dataset, is an agent or a
          system account, or asks through MCP without the admin scope
        """
        from cognee.modules.users.permissions.methods import authorized_get_dataset_sharing

        return JSONResponse(
            status_code=200, content=await authorized_get_dataset_sharing(dataset_id, user)
        )

    @permissions_router.put("/datasets/{dataset_id}/sharing")
    async def change_dataset_sharing(
        dataset_id: UUID,
        payload: ChangeDatasetSharingDTO,
        user: User = Depends(get_authenticated_user),
    ):
        """
        Change what several principals have on a dataset: all of the changes, or none.

        A principal is a person, an agent, a system account, a role or a tenant. Each one named
        has exactly the given permissions afterwards; the others keep theirs.

        ## Response
        The sharing after the changes, as `GET` gives it, or null when the caller gave up their
        own right to see it.

        ## Error Codes
        - **400 Bad Request**: The dataset's owner is named, or a principal is named twice
        - **403 Forbidden**: As for `GET`. Giving something to a role or a tenant also takes
          managing that tenant
        - **404 Not Found**: A principal does not exist
        """
        from cognee.modules.users.permissions.methods import (
            ShareChange,
            authorized_change_dataset_sharing,
        )

        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"PUT /v1/permissions/datasets/{dataset_id!s}/sharing",
                "cognee_version": cognee_version,
            },
        )
        changes = [
            ShareChange(change.principal_id, frozenset(change.permissions))
            for change in payload.changes
        ]
        return JSONResponse(
            status_code=200,
            content=await authorized_change_dataset_sharing(dataset_id, changes, user),
        )

    @permissions_router.get("/tenants/{tenant_id}/agents")
    async def get_tenant_agents(tenant_id: UUID, user: User = Depends(get_authenticated_user)):
        """
        List the agent accounts that work in a tenant, and who created them.

        An agent is no member of its own: it works in the tenant while its creator does.

        ## Response
        A list of `{"id", "name", "created_by", "has_key", "last_used_at"}`, where `created_by`
        is a person's address. `has_key` is false when the agent has no key, or only expired
        ones. `last_used_at` is null when none of its keys was used.

        ## Error Codes
        - **403 Forbidden**: Caller cannot manage users in the tenant
        """
        from cognee.modules.users.tenants.methods.get_users_in_tenant import get_agents_in_tenant

        return JSONResponse(status_code=200, content=await get_agents_in_tenant(tenant_id, user))

    @permissions_router.get("/tenants/{tenant_id}/roles")
    async def get_tenant_roles(
        tenant_id: UUID,
        user: User = Depends(get_authenticated_user),
    ):
        """
        List roles in a tenant.

        Callers who are the tenant owner or have user-management permission (an
        admin) see every role in the tenant. Other callers see only the roles
        they are a member of.

        ## Path Parameters
        - **tenant_id** (UUID): The UUID of the tenant (find yours via GET /api/v1/permissions/tenants/me)

        ## Response
        Returns a JSON list of roles: [{"id", "name", "description", "user_count"}].
        """
        role_list = await method_get_tenant_roles(tenant_id=tenant_id, user=user)

        return JSONResponse(status_code=200, content=role_list)

    @permissions_router.get("/tenants/{tenant_id}/roles/{role_id}/users")
    async def get_users_in_role(
        tenant_id: UUID,
        role_id: UUID,
        user: User = Depends(get_authenticated_user),
    ):
        """
        List the users assigned to a role.

        Visible to members of the role itself, and to callers with user-management
        permission in the tenant.

        ## Path Parameters
        - **tenant_id** (UUID): The UUID of the tenant
        - **role_id** (UUID): The UUID of the role (list roles via GET /api/v1/permissions/tenants/{tenant_id}/roles)

        ## Response
        Returns a JSON list of users: [{"id", "name"}] (name is the user's email).

        ## Error Codes
        - **403 Forbidden**: Caller is not a member of the role and lacks user-management permission
        - **404 Not Found**: The role does not exist in this tenant
        """
        user_list = await method_get_users_in_roles(tenant_id=tenant_id, role_id=role_id, user=user)
        return JSONResponse(status_code=200, content=user_list)

    @permissions_router.get("/tenants/{tenant_id}/roles/users/{user_id}")
    async def get_user_roles(
        tenant_id: UUID,
        user_id: UUID,
        user: User = Depends(get_authenticated_user),
    ):
        """
        List the roles assigned to a specific user.

        The authenticated user must have user-management permission in the tenant.

        ## Path Parameters
        - **tenant_id** (UUID): The UUID of the tenant
        - **user_id** (UUID): The UUID of the user whose roles to list (find user ids via GET /api/v1/permissions/tenants/{tenant_id}/users)

        ## Response
        Returns a JSON list of roles scoped to this tenant: [{"id", "name"}].
        A member with no roles in the tenant receives an empty list.

        ## Error Codes
        - **403 Forbidden**: Caller lacks user-management permission in the tenant
        - **404 Not Found**: User does not exist or is not a member of this tenant
        """
        role_list = await method_get_user_roles(tenant_id=tenant_id, user_id=user_id, user=user)
        return JSONResponse(status_code=200, content=role_list)

    @permissions_router.get("/tenants/{tenant_id}/users")
    async def get_users_in_tenant(
        tenant_id: UUID,
        user: User = Depends(get_authenticated_user),
    ):
        """
        List all users in a tenant, with their roles and personal capabilities.

        The authenticated user must be the tenant owner or have user-management
        permission (an admin) in the tenant.

        ## Path Parameters
        - **tenant_id** (UUID): The UUID of the tenant (find yours via GET /api/v1/permissions/tenants/me)

        ## Response
        Returns a JSON list of users: [{"id", "email", "roles": [{"id", "name"}],
        "is_owner", "capabilities", "access", "mcp_scope", "parent_user_id"}]. `capabilities`
        are those granted to the person, without what a role or the tenant grants. `access`
        is what the person may do: "read", "write" or "admin", however they came to manage
        the tenant. `mcp_scope` is the scope set for their AI tools, or null for the tenant's
        default. `parent_user_id` is set for an agent.

        ## Error Codes
        - **403 Forbidden**: Caller lacks user-management permission in the tenant
        """
        user_list = await method_get_users_in_tenant(tenant_id=tenant_id, user=user)

        return JSONResponse(status_code=200, content=user_list)

    @permissions_router.post("/tenants/{tenant_id}/users")
    async def add_email_to_tenant_endpoint(
        tenant_id: UUID, body: AddTenantUserDTO, user: User = Depends(get_authenticated_user)
    ):
        """
        Add a person to a tenant by email address, before or after their first login.

        The caller must be able to manage users in the tenant. Only an address that may log
        in with Google or GitHub (LOGIN_ALLOWED_EMAILS) is accepted; with
        LOGIN_GITHUB_ORGANIZATION set, that is any address.

        ## Path Parameters
        - **tenant_id** (UUID): The UUID of the tenant

        ## Request Parameters
        - **email** (EmailStr): Address of the person to add

        ## Error Codes
        - **400 Bad Request**: The address may not log in to this server
        - **403 Forbidden**: Caller lacks user-management permission in the tenant
        - **409 Conflict**: The person is already in the tenant, or their account is not usable
        """
        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"POST /v1/permissions/tenants/{tenant_id!s}/users",
                "tenant_id": str(tenant_id),
                "cognee_version": cognee_version,
            },
        )

        from cognee.modules.users.tenants.methods import add_email_to_tenant

        note_call(target=str(body.email))
        await add_email_to_tenant(str(body.email), tenant_id, user.id)

        return JSONResponse(status_code=200, content={"message": "User added to tenant"})

    @permissions_router.get("/tenants/{tenant_id}/members")
    async def get_team_members(tenant_id: UUID, user: User = Depends(get_authenticated_user)):
        """
        Who is in a tenant, for everybody in it: a member needs to know whom to ask.

        ## Response
        - **team**: `{"id", "name"}`
        - **may_manage**: whether the caller adds and removes people and sets what they may do
        - **may_make_admins**: whether the caller owns the tenant
        - **members**: people and system accounts, the owner first, then by name:
          `{"id", "name", "kind", "is_owner", "is_you", "access", "mcp_scope"}`. `mcp_scope` is
          what was set for the member's AI tools, null for the tenant's default; left out for
          a caller who does not manage
        - **mcp**: the tenant's own setting `{"enabled", "default_scope"}`, or null likewise
        - **waiting_requests**: how many requests to join and of members wait for an answer, or
          null likewise

        `GET /tenants/{tenant_id}/users` tells those who manage the tenant more.

        ## Error Codes
        - **403 Forbidden**: Caller is not in the tenant, is an agent or a system account, or
          asks through MCP without the admin scope
        """
        from cognee.modules.users.tenants.methods import get_team_members as get_members

        return JSONResponse(status_code=200, content=await get_members(tenant_id, user))

    @permissions_router.get("/tenants/{tenant_id}/new-members")
    async def get_new_member_choices(tenant_id: UUID, user: User = Depends(get_authenticated_user)):
        """
        Everything a dialog to add people to a tenant shows, in one answer.

        ## Response
        - **team**: `{"id", "name"}`
        - **accounts**: the approved accounts of people outside of the tenant: `{"id", "email"}`
        - **may_make_admins**: whether the caller owns the tenant
        - **datasets**: those of the tenant that the caller may share, by name: `{"id", "name",
          "owner", "team_permissions"}`. `team_permissions` is what everybody in the tenant has.
          Empty while the caller works in another tenant

        ## Error Codes
        - **403 Forbidden**: Caller cannot manage users in the tenant
        """
        from cognee.modules.users.tenants.methods import get_new_member_choices as get_choices

        return JSONResponse(status_code=200, content=await get_choices(tenant_id, user))

    @permissions_router.post("/tenants/{tenant_id}/new-members")
    async def add_new_members(
        tenant_id: UUID, payload: AddNewMembersDTO, user: User = Depends(get_authenticated_user)
    ):
        """
        Add people who have an account to a tenant, with their levels and datasets: all, or nothing.

        ## Request Parameters
        - **members**: who, and what each may do in the tenant at most
        - **shares**: the datasets that each of them gets personally, and with which permissions

        ## Response
        The members afterwards, as `GET /tenants/{tenant_id}/members` gives them.

        ## Error Codes
        - **400 Bad Request**: Nobody is named, or somebody or a dataset twice
        - **403 Forbidden**: Caller cannot manage users in the tenant, or names an admin
          without owning it
        - **404 Not Found**: An account does not exist or is not approved
        - **409 Conflict**: Somebody is in the tenant already
        - **410 Gone**: A dataset does not exist, or the caller cannot share it in the tenant
        """
        from cognee.modules.users.tenants.methods import NewMember, NewMemberShare
        from cognee.modules.users.tenants.methods import add_new_members as add_members
        from cognee.modules.users.tenants.methods import get_team_members as get_members

        send_telemetry(
            "Permissions API Endpoint Invoked",
            user,
            additional_properties={
                "endpoint": f"POST /v1/permissions/tenants/{tenant_id!s}/new-members",
                "tenant_id": str(tenant_id),
                "cognee_version": cognee_version,
            },
        )
        await add_members(
            tenant_id,
            [NewMember(member.user_id, member.access) for member in payload.members],
            [
                NewMemberShare(share.dataset_id, frozenset(share.permissions))
                for share in payload.shares
            ],
            user,
        )
        return JSONResponse(status_code=200, content=await get_members(tenant_id, user))

    @permissions_router.get("/tenants/me")
    async def get_my_tenants(
        user: User = Depends(get_authenticated_user),
    ):
        """
        List the tenants the authenticated user belongs to.

        Use the returned ids as the tenant_id path parameter for the other
        /permissions/tenants/... endpoints.

        ## Response
        Returns a JSON list of tenants: [{"id", "name", "owner", "is_owner", "access",
        "member_count", "waiting_requests"}]. `owner` is the address of who owns it, told to
        people only. `access` is what the user may do there: "read", "write" or "admin".
        `member_count` (without agents) and `waiting_requests` to join are
        null unless the caller may manage the tenant.
        """
        tenants_list = await method_get_user_tenants(user=user)
        return JSONResponse(status_code=200, content=tenants_list)

    @permissions_router.get("/tenants/{tenant_id}/capabilities/me")
    async def get_my_capabilities_in_tenant(
        tenant_id: UUID,
        user: User = Depends(get_authenticated_user),
    ):
        """
        List the capabilities the authenticated user has in a tenant.

        Capabilities are tenant-scoped actions (as opposed to dataset permissions)
        and are the union of what the tenant and the caller's roles in it grant.
        The tenant owner holds all of them.

        The caller must belong to the tenant. A tenant they are not a member of
        and one that does not exist both answer 403, so the endpoint cannot be
        used to discover which tenant ids are real.

        Intended for the client to decide which controls to show. It is not an
        authorization boundary on its own: every endpoint still enforces its own
        capability, since anyone who knows the URL can call it without the UI.

        ## Path Parameters
        - **tenant_id** (UUID): The UUID of the tenant (find yours via GET /api/v1/permissions/tenants/me)

        ## Response
        Returns a JSON object: {"capabilities": ["manage_users", ...]}.

        ## Error Codes
        - **403 Forbidden**: Caller is not a member of the tenant, or it does not exist
        """
        from cognee.modules.users.capabilities.methods import (
            authorized_get_effective_capabilities,
        )

        capabilities = await authorized_get_effective_capabilities(user.id, tenant_id)

        return JSONResponse(status_code=200, content={"capabilities": capabilities})

    @permissions_router.post("/capabilities/{principal_id}")
    async def give_capability_to_principal(
        principal_id: UUID,
        capability: list[str] = Query(
            ...,
            examples=[["manage_users"]],
            description=(
                "Capability to grant. Must be in the capability catalog. Repeat the "
                "parameter to grant several at once: ?capability=a&capability=b."
            ),
        ),
        tenant_id: UUID | None = Query(
            default=None,
            description=(
                "Tenant the grant is scoped to when the principal is a user. "
                "Defaults to the caller's current tenant. Ignored for a role or a "
                "tenant, whose own tenant is always used."
            ),
        ),
        user: User = Depends(get_authenticated_user),
    ):
        """
        Grant one or more capabilities to a principal: a user, a role, or a
        whole tenant.

        Granting to the tenant reaches every current and future member; granting
        to a role reaches its members; granting to a user reaches that person in
        the given tenant only. The same endpoint serves all three because a
        capability row is (principal, tenant, capability) regardless of what the
        principal is.

        The caller needs the grant_capabilities capability in the target
        tenant, and must hold every capability they grant: granting passes on
        what the caller has, never more. The tenant owner holds everything,
        which is how the first grant gets made. The caller is recorded as the
        granter of each new grant.

        Several capabilities can be granted in one call by repeating the
        capability parameter. The batch is all or nothing: an unknown name
        rejects the whole request and nothing is written. Granting is
        idempotent.

        ## Path Parameters
        - **principal_id** (UUID): Id of the principal receiving the capabilities: a user, a
          role, or a tenant. An id that does not exist answers 403 (see Error Codes); an
          unknown capability name is checked first and answers 400.

        ## Query Parameters
        - **capability** (List[str]): Capability to grant. Must be in the capability catalog. Repeat
          the parameter to grant several at once: ?capability=a&capability=b.
        - **tenant_id** (Optional[UUID]): Tenant the grant is scoped to when the principal is a
          user. Defaults to the caller's current tenant. Ignored for a role or a tenant, whose own
          tenant is always used.

        ## Error Codes
        - **400 Bad Request**: A capability is not in the catalog
        - **403 Forbidden**: Caller lacks grant_capabilities in the target
          tenant, or the principal or tenant does not exist. These answer the
          same, so the endpoint cannot be used to discover which ids are real.
          Also when the caller does not hold a capability they try to grant,
          or the principal is a user who is not a member of the tenant (that
          one says so: add the user to the tenant first)
        """
        from cognee.modules.users.capabilities.methods import authorized_grant_capability

        await authorized_grant_capability(principal_id, capability, user.id, tenant_id)

        return JSONResponse(status_code=200, content={"message": "Capability granted."})

    @permissions_router.delete("/capabilities/{principal_id}")
    async def revoke_capability_from_principal(
        principal_id: UUID,
        capability: list[str] = Query(
            ...,
            examples=[["manage_users"]],
            description=(
                "Capability to take away. Repeat the parameter to revoke several at "
                "once: ?capability=a&capability=b."
            ),
        ),
        tenant_id: UUID | None = Query(
            default=None,
            description=(
                "Tenant the revoke is scoped to when the principal is a user. "
                "Defaults to the caller's current tenant. Ignored for a role or a "
                "tenant, whose own tenant is always used."
            ),
        ),
        user: User = Depends(get_authenticated_user),
    ):
        """
        Take one or more capabilities away from a principal: a user, a role, or
        a tenant.

        A member keeps the capability if another level still grants it, since
        resolution is a union. Revoking something the principal never had
        succeeds and changes nothing, so a retry is safe.

        The caller needs the revoke_capabilities capability in the target
        tenant; the tenant owner always has it.

        Several capabilities can be revoked in one call by repeating the
        capability parameter, all or nothing like granting.

        ## Path Parameters
        - **principal_id** (UUID): Id of the principal losing the capabilities: a user, a
          role, or a tenant. An id that does not exist answers 403 (see Error Codes); an
          unknown capability name is checked first and answers 400.

        ## Query Parameters
        - **capability** (List[str]): Capability to take away. Repeat the parameter to revoke
          several at once: ?capability=a&capability=b.
        - **tenant_id** (Optional[UUID]): Tenant the revoke is scoped to when the principal is a
          user. Defaults to the caller's current tenant. Ignored for a role or a tenant, whose own
          tenant is always used.

        ## Error Codes
        - **400 Bad Request**: A capability is not in the catalog
        - **403 Forbidden**: Caller lacks revoke_capabilities in the target
          tenant, or the principal or tenant does not exist. These answer the
          same, so the endpoint cannot be used to discover which ids are real
        """
        from cognee.modules.users.capabilities.methods import authorized_revoke_capability

        await authorized_revoke_capability(principal_id, capability, user.id, tenant_id)

        return JSONResponse(status_code=200, content={"message": "Capability revoked."})

    return permissions_router
