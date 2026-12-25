import importlib
from uuid import uuid4

import pytest

from cognee.modules.users.exceptions import CapabilityDeniedError, PermissionDeniedError
from cognee.modules.users.permissions.methods import has_grant_permission
from cognee.modules.users.permissions.permission_types import (
    GRANT_CAPABILITIES,
    MANAGE_USERS,
    REVOKE_CAPABILITIES,
)
from cognee.modules.users.team_access import levels

# Module where get_effective_capabilities is looked up when has_grant_permission runs
_grant_mod = importlib.import_module(has_grant_permission.__module__)


def _resolve_to(monkeypatch, capabilities):
    async def fake_get_capabilities(_user_id, _tenant_id):
        return set(capabilities)

    # Whether the requester is an agent or asks through MCP is tested with real rows, in
    # cognee/tests/unit/modules/users/test_team_access.py.
    async def any_request_may_manage(*_args, **_kwargs):
        return None

    monkeypatch.setattr(_grant_mod, "get_effective_capabilities", fake_get_capabilities)
    monkeypatch.setattr(levels, "require_managing_request", any_request_may_manage)


@pytest.mark.asyncio
@pytest.mark.parametrize("grant_type", [MANAGE_USERS, GRANT_CAPABILITIES, REVOKE_CAPABILITIES])
async def test_holding_the_capability_allows(monkeypatch, grant_type):
    _resolve_to(monkeypatch, {grant_type})

    assert await has_grant_permission(uuid4(), uuid4(), grant_type) is True


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "held, asked",
    [
        (MANAGE_USERS, GRANT_CAPABILITIES),
        (MANAGE_USERS, REVOKE_CAPABILITIES),
        (GRANT_CAPABILITIES, REVOKE_CAPABILITIES),
        (REVOKE_CAPABILITIES, GRANT_CAPABILITIES),
    ],
)
async def test_one_capability_does_not_carry_another(monkeypatch, held, asked):
    """Managing members, granting and revoking are separate jobs.

    If MANAGE_USERS implied GRANT_CAPABILITIES, anyone trusted to add members
    could hand themselves every other capability in the tenant.
    """
    _resolve_to(monkeypatch, {held})

    with pytest.raises(CapabilityDeniedError):
        await has_grant_permission(uuid4(), uuid4(), asked)


@pytest.mark.asyncio
async def test_denial_names_the_capability_and_is_a_permission_denied_error(monkeypatch):
    """Callers that catch PermissionDeniedError keep working, and the API body
    for user management stays what it was before the check was generalised."""
    _resolve_to(monkeypatch, set())

    with pytest.raises(PermissionDeniedError) as denied:
        await has_grant_permission(uuid4(), uuid4(), MANAGE_USERS)

    assert denied.value.message == "User is not authorized to manage users for this tenant"
    assert denied.value.name == "PermissionDeniedError"
    assert denied.value.status_code == 403
