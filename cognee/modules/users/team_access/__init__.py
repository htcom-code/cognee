"""What a member of a team may do at most: the limits an owner or admin sets.

A limit is a ceiling. It takes nothing away from what was shared with the person, so lifting
it gives back what they had. ``get_access_level`` is the one answer to "may they write?";
it is asked where the datasets of a user are resolved, where a dataset is created, and once
per request (``check_request_access``), so a route that forgets to ask is refused all the same.
"""

from .levels import (
    AccessLevel,
    AccessLimitedError,
    get_access_level,
    get_mcp_level,
    get_own_level,
    require_write_access,
    via_mcp,
)
from .mcp_settings import TeamMcpSettings, get_team_mcp_settings, set_team_mcp_settings
from .set_member_access import set_member_access
