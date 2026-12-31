"""What a member of a team may do at most: the limits an owner or admin sets.

There are three levels, each including the one before: "read", "write" and "admin", which is
managing the team. A person's level and the scope of their AI tools (MCP) are set apart, and
the smaller of the two holds for a request that comes through MCP.

A limit is a ceiling. It takes nothing away from what was shared with the person, so lifting
it gives back what they had. ``get_content_level`` is the one answer to "may they write?";
it is asked where the datasets of a user are resolved, where a dataset is created, and once
per request (``check_request_access``), so a route that forgets to ask is refused all the same.
"May they manage?" is asked by ``has_grant_permission``, which every managing action calls.
"""

from .levels import (
    AccessLevel,
    AccessLimitedError,
    get_content_level,
    get_mcp_level,
    get_own_level,
    is_limited_to_reading,
    may_write_in_team,
    require_more_than_reading,
    require_write_access,
    via_mcp,
)
from .mcp_settings import TeamMcpSettings, get_team_mcp_settings, set_team_mcp_settings
from .set_member_access import set_member_access
