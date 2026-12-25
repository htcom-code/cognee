import importlib
from uuid import uuid4

import pytest

from cognee.modules.users.exceptions import PermissionDeniedError, TenantNotFoundError
from cognee.modules.users.permissions.methods import (
    has_grant_permission,
    has_user_management_permission,
)
from cognee.modules.users.permissions.permission_types import MANAGE_USERS
from cognee.modules.users.team_access import levels

# Module where get_effective_capabilities is looked up when
# has_user_management_permission runs: it delegates to has_grant_permission for
# MANAGE_USERS
_perm_mod = importlib.import_module(has_grant_permission.__module__)

# Module where get_tenant is looked up when the capability resolution runs
_cap_mod = importlib.import_module(
    "cognee.modules.users.permissions.methods.get_effective_capabilities"
)


@pytest.fixture(autouse=True)
def _any_request_may_manage(monkeypatch):
    async def passes(*_args, **_kwargs):
        return None

    monkeypatch.setattr(levels, "require_managing_request", passes)


class FakeTenant:
    def __init__(self, owner_id):
        self.owner_id = owner_id


@pytest.mark.asyncio
async def test_has_user_management_permission_owner_allowed(monkeypatch):
    """The owner holds every capability, so resolution short-circuits before any query."""
    requester_id = uuid4()
    tenant_id = uuid4()

    async def fake_get_tenant(_):
        return FakeTenant(owner_id=requester_id)

    monkeypatch.setattr(_cap_mod, "get_tenant", fake_get_tenant)

    result = await has_user_management_permission(requester_id, tenant_id)
    assert result is True


@pytest.mark.asyncio
async def test_has_user_management_permission_capability_allowed(monkeypatch):
    """Requester is not owner but was granted the capability at some level."""
    requester_id = uuid4()
    tenant_id = uuid4()

    async def fake_get_capabilities(_user_id, _tenant_id):
        return {MANAGE_USERS}

    monkeypatch.setattr(_perm_mod, "get_effective_capabilities", fake_get_capabilities)

    result = await has_user_management_permission(requester_id, tenant_id)
    assert result is True


@pytest.mark.asyncio
async def test_has_user_management_permission_non_owner_denied(monkeypatch):
    requester_id = uuid4()
    tenant_id = uuid4()

    async def fake_get_capabilities(_user_id, _tenant_id):
        return set()

    monkeypatch.setattr(_perm_mod, "get_effective_capabilities", fake_get_capabilities)

    with pytest.raises(PermissionDeniedError):
        await has_user_management_permission(requester_id, tenant_id)


@pytest.mark.asyncio
async def test_has_user_management_permission_tenant_not_found(monkeypatch):
    requester_id = uuid4()
    tenant_id = uuid4()

    async def fake_get_tenant(_):
        raise TenantNotFoundError(message="Could not find tenant")

    monkeypatch.setattr(_cap_mod, "get_tenant", fake_get_tenant)

    with pytest.raises(TenantNotFoundError):
        await has_user_management_permission(requester_id, tenant_id)
