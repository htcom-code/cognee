from fastapi import status

from cognee.exceptions import CogneeValidationError


class BackupConflictError(CogneeValidationError):
    """No backup can start now. ``error_code`` says why."""

    def __init__(self, error_code: str, message: str):
        self.error_code = error_code
        super().__init__(
            message=message, name="BackupConflictError", status_code=status.HTTP_409_CONFLICT
        )


class RemoteAddressError(CogneeValidationError):
    error_code = "address_refused"

    def __init__(self):
        super().__init__(
            message="The address starts with https:// and has no account, password or query in it.",
            name="RemoteAddressError",
        )


class RestoreError(Exception):
    """The backup cannot be put back here."""
