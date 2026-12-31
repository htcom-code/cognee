from fastapi import APIRouter, Depends

from cognee.modules.news import News, get_news
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User


def get_news_router() -> APIRouter:
    """What is new on this server."""
    router = APIRouter()

    @router.get("", response_model=News)
    async def read(user: User = Depends(get_authenticated_user)) -> News:
        """The version that runs and what came with each release up to it, newest first.

        For everybody who is signed in. `running` is a release such as `1.6.19-fork.6`, or
        ends in `-local` for a build that is none. Every text is there in Korean and English.
        """
        return get_news()

    return router
