"""System accounts: members of a team that are not people, made for tools.

There are three kinds of account in ``users``, told apart by ``kind.account_kind``: a person, an
agent (``parent_user_id``: it acts for the person who created it and stops with them), and a
system account (``kind``), which stands for itself. A server administrator creates one
with a name, puts it into a team and issues its keys. Nobody signs in as it. It never manages
anything.

Its key works through the MCP server only, unless ``api_access`` is on (``mcp_server.py``).
"""
