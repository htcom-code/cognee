"""Who called the server, from where and what it did: the call log.

``CallLogMiddleware`` writes one row for each request of ``actions.ACTIONS``, and the MCP server
reports its other tool calls (``POST /api/v1/activity/calls``). A row says who, when, from
where, which action, on which datasets, and whether it worked. It never holds what was asked,
answered or stored.
"""
