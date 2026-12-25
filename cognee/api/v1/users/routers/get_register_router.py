from fastapi import HTTPException

from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.get_fastapi_users import get_fastapi_users
from cognee.modules.users.models.User import UserCreate, UserRead


def require_open_registration() -> None:
    """With ACCOUNT_APPROVAL on, accounts come from a provider login only.

    Registration does not check who owns an address, so an account could wait for approval under
    a colleague's.
    """
    if account_approval_enabled():
        raise HTTPException(status_code=403, detail="REGISTRATION_CLOSED")


def get_register_router():
    return get_fastapi_users().get_register_router(UserRead, UserCreate)
