from typing import Literal

from fastapi import status

from cognee.exceptions import CogneeConfigurationError, CogneeValidationError
from cognee.modules.notifications.errors import NotMcpError, SendingError

Problem = Literal[
    "no_answer", "not_mcp", "refused", "wrong_key", "no_tools", "tool_fails", "cannot_keep"
]


class McpSourceError(CogneeValidationError):
    """Something does not work with an MCP server. ``error_code`` says what."""

    def __init__(self, problem: Problem, message: str):
        self.error_code = problem
        super().__init__(
            message=message,
            name="McpSourceError",
            status_code=status.HTTP_409_CONFLICT,
            log=False,
        )


class SignInEndedError(McpSourceError):
    """The service takes the account no more, so that somebody has to sign in again."""

    def __init__(self, problem: Problem = "refused"):
        super().__init__(problem, "The service does not take this sign-in any more.")


class UnfinishedSourceError(CogneeValidationError):
    """What was written of a source is not enough to use it, or was not checked."""

    def __init__(self, message: str):
        super().__init__(message=message, name="UnfinishedSourceError", status_code=422, log=False)


_PROBLEMS: dict[str, Problem] = {
    "wrong_credential": "wrong_key",
    "tool_failed": "tool_fails",
}


def to_source_error(error: SendingError | CogneeConfigurationError) -> McpSourceError:
    if isinstance(error, CogneeConfigurationError):
        return McpSourceError("cannot_keep", error.message)
    if isinstance(error, NotMcpError):
        return McpSourceError("not_mcp", error.message)
    return McpSourceError(_PROBLEMS.get(error.error_code, "no_answer"), error.message)
