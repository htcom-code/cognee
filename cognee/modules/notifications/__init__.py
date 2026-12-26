"""What the server tells people, and the ways it does: mail, and MCP servers.

A notification is written in the transaction of the change it tells about (``events.py``), so
it exists exactly when the change does. A worker of the API server (``worker.py``) sends it
afterwards, and tries again when that fails: nothing anybody does waits for a mail server.
"""
