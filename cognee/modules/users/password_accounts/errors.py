from typing import Literal

from fastapi import status

from cognee.exceptions import CogneeApiError

Refusal = Literal["wrong", "too_short", "link_expired", "mail_fails", "not_allowed", "closed"]

_STATUS: dict[Refusal, int] = {
    "wrong": status.HTTP_400_BAD_REQUEST,
    "too_short": status.HTTP_400_BAD_REQUEST,
    "link_expired": status.HTTP_410_GONE,
    "mail_fails": status.HTTP_502_BAD_GATEWAY,
    "not_allowed": status.HTTP_403_FORBIDDEN,
    "closed": status.HTTP_403_FORBIDDEN,
}


class PasswordAccountError(CogneeApiError):
    """Signing up, or a new password, did not work. ``error_code`` says why."""

    def __init__(self, refusal: Refusal, message: str):
        self.error_code = refusal
        super().__init__(
            message=message,
            name="PasswordAccountError",
            status_code=_STATUS[refusal],
            log_level="INFO",
        )
