from fastapi import APIRouter, Depends
from pydantic import Field

from cognee.api.DTO import InDTO
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.contact import get_contact, save_contact
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User


class ContactDTO(InDTO):
    address: str | None = Field(
        description="An e-mail address or an https link. Null or empty: no contact."
    )


def get_contact_router() -> APIRouter:
    """Whom people ask for help on this server."""
    router = APIRouter()

    @router.get("")
    async def read(user: User = Depends(get_authenticated_user)) -> dict[str, str | None]:
        """The contact, for everybody who is signed in. Null while there is none."""
        return {"address": await get_contact()}

    @router.put("")
    async def save(
        contact: ContactDTO, user: User = Depends(get_web_user)
    ) -> dict[str, str | None]:
        """Save it. For server administrators, in the web UI.

        A 400 with the `code` `invalid_contact` is neither an e-mail address nor an https link.
        """
        await save_contact(contact.address, user)
        return {"address": await get_contact()}

    return router
