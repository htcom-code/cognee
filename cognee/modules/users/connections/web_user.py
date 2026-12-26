from fastapi import Depends

from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User

from .credential import require_web_login


async def get_web_user(user: User = Depends(get_authenticated_user)) -> User:
    """Whoever is signed in to the web UI. No key and no tool changes what this guards."""
    require_web_login()
    return user
