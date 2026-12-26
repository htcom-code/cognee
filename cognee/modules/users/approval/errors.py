from fastapi import status

from cognee.exceptions import CogneeValidationError


class RequestConflictError(CogneeValidationError):
    """The request or account is not in the state this decision is about, any more."""

    def __init__(self, message: str):
        super().__init__(
            message=message, name="RequestConflictError", status_code=status.HTTP_409_CONFLICT
        )


class LastAdministratorError(RequestConflictError):
    """The server would be left without an administrator."""

    # In the response, so that a client can tell this apart from a decision that came too late.
    error_code = "last_administrator"

    def __init__(self):
        super().__init__("The server needs at least one administrator.")
