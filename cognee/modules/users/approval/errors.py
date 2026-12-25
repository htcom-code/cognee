from fastapi import status

from cognee.exceptions import CogneeValidationError


class RequestConflictError(CogneeValidationError):
    """The request or account is not in the state this decision is about, any more."""

    def __init__(self, message: str):
        super().__init__(
            message=message, name="RequestConflictError", status_code=status.HTTP_409_CONFLICT
        )
