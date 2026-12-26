from fastapi import HTTPException

from cognee.modules.users.authentication.login_settings import addresses_are_confirmed
from cognee.modules.users.get_fastapi_users import get_fastapi_users
from cognee.modules.users.models.User import UserCreate, UserRead


async def require_open_registration() -> None:
    """Registration does not check who owns an address, so it gives way to sign-up, which does."""
    if await addresses_are_confirmed():
        raise HTTPException(status_code=403, detail="REGISTRATION_CLOSED")


def get_register_router():
    return get_fastapi_users().get_register_router(UserRead, UserCreate)
