PERMISSION_TYPES = ["read", "write", "delete", "share"]

# Capabilities are tenant-scoped actions, as opposed to PERMISSION_TYPES which are
# always about one dataset. They live in their own table, principal_capabilities,
# keyed on (principal, tenant, capability).
#
# The catalog is system-defined because the code has to know what each name gates;
# only the assignment of a capability to a principal is data the owner edits.
#
# Names read as the action they allow, "manage_users" -> "manage users", which is
# what CapabilityDeniedError puts in its message.
MANAGE_USERS = "manage_users"

# Giving a capability to a principal and taking one away are separate
# capabilities, and neither comes with MANAGE_USERS: deciding who may do what in
# a tenant is a different job from adding and removing its members. Granting
# only passes on what the granter holds, directly or through a role, so
# GRANT_CAPABILITIES is not a way to reach the rest of the catalog. Revoking can
# take any capability away; the owner cannot lose theirs.
GRANT_CAPABILITIES = "grant_capabilities"
REVOKE_CAPABILITIES = "revoke_capabilities"

CAPABILITY_TYPES: frozenset[str] = frozenset(
    {MANAGE_USERS, GRANT_CAPABILITIES, REVOKE_CAPABILITIES}
)
