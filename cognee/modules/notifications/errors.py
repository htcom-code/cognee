from typing import Literal

from fastapi import status

from cognee.exceptions import CogneeApiError

Problem = Literal[
    "address_refused",
    "no_answer",
    "wrong_credential",
    "tool_failed",
    "wrong_account",
    "no_security",
    "sender_refused",
]


class SendingError(CogneeApiError):
    """A mail server or an MCP server did not take what was sent. ``error_code`` says why."""

    def __init__(self, problem: Problem, message: str):
        self.error_code = problem
        super().__init__(
            message=message,
            name="SendingError",
            status_code=status.HTTP_502_BAD_GATEWAY,
            log_level="INFO",
        )


class NotMcpError(SendingError):
    """Something answers at the address, and it is no MCP server."""

    def __init__(self, message: str = "This is not the answer of an MCP server."):
        super().__init__("no_answer", message)
