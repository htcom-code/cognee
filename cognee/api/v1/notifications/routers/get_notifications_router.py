from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import StringConstraints

from cognee.api.DTO import InDTO
from cognee.api.v1.notifications.request_language import get_request_language
from cognee.modules.notifications.events import NotifyEvent
from cognee.modules.notifications.settings import (
    WayChange,
    choose,
    get_notification_settings,
    list_way_tools,
    remove_way,
    retry,
    save_way,
    test_way,
    try_read,
)
from cognee.modules.notifications.tools import ReadCall, ToolCall
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.models import User

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
Team = Annotated[
    UUID | None, Query(description="The team it is about. Left out, the whole server.")
]


class ChoiceDTO(InDTO):
    mail: bool
    to: list[UUID]


class AddressDTO(InDTO):
    id: UUID | None = None
    address: Text
    # Left out, the stored one of ``id`` is used, if it was given for this address.
    credential: str | None = None


class WayDTO(AddressDTO):
    name: Text
    post: ToolCall
    ticket_at: str | None = None
    close: ToolCall | None = None
    read: ReadCall | None = None

    def to_change(self) -> WayChange:
        # As objects: the calls have the names of the screens in JSON.
        return WayChange(**{name: getattr(self, name) for name in WayChange.model_fields})


class ReadDTO(InDTO):
    way: WayDTO
    read: ToolCall
    ticket: Text


def get_notifications_router() -> APIRouter:
    """Which message goes which way. For administrators of the server, or with `team_id` for the
    owner and admins of that team; in the web UI only, since it holds credentials.

    When an MCP server does not take a call, a 502 has the reason in `code`: `address_refused`,
    `no_answer`, `wrong_credential` or `tool_failed`.
    """
    router = APIRouter()

    @router.get("")
    async def get_settings(
        team_id: Team = None, user: User = Depends(get_web_user)
    ) -> dict[str, Any]:
        """The MCP servers, what goes where, and what could not be sent, the newest first."""
        return await get_notification_settings(team_id, user)

    @router.put("/events/{event}")
    async def choose_ways(
        event: NotifyEvent,
        choice: ChoiceDTO,
        team_id: Team = None,
        user: User = Depends(get_web_user),
    ) -> dict[str, Any]:
        """Say whether a message goes out by mail, and to which MCP servers."""
        await choose(team_id, event, choice.mail, choice.to, user)
        return await get_notification_settings(team_id, user)

    @router.post("/tools")
    async def list_tools(
        at: AddressDTO, team_id: Team = None, user: User = Depends(get_web_user)
    ) -> list[dict[str, Any]]:
        """Ask an MCP server for its tools, and save nothing."""
        return await list_way_tools(
            team_id, user, address=at.address, credential=at.credential, way_id=at.id
        )

    @router.post("/test")
    async def send_test(
        way: WayDTO,
        team_id: Team = None,
        user: User = Depends(get_web_user),
        language: str = Depends(get_request_language),
    ) -> list[dict[str, str]]:
        """Send an example, save nothing, and return the fields of what the tool answered."""
        return await test_way(team_id, way.to_change(), user, language)

    @router.post("/read")
    async def read_ticket(
        asked: ReadDTO, team_id: Team = None, user: User = Depends(get_web_user)
    ) -> list[dict[str, str]]:
        """Read the answers in one ticket. Nothing is saved or decided."""
        return await try_read(team_id, asked.way.to_change(), asked.read, asked.ticket, user)

    @router.put("/ways")
    async def save(
        way: WayDTO,
        team_id: Team = None,
        user: User = Depends(get_web_user),
        language: str = Depends(get_request_language),
    ) -> dict[str, Any]:
        """Register an MCP server, or change the one with this id."""
        await save_way(team_id, way.to_change(), user, language)
        return await get_notification_settings(team_id, user)

    @router.delete("/ways/{way_id}")
    async def remove(
        way_id: UUID, team_id: Team = None, user: User = Depends(get_web_user)
    ) -> dict[str, Any]:
        await remove_way(team_id, way_id, user)
        return await get_notification_settings(team_id, user)

    @router.post("/failures/{failure_id}/retry")
    async def send_again(
        failure_id: UUID, team_id: Team = None, user: User = Depends(get_web_user)
    ) -> dict[str, Any]:
        """Send a message that failed again, now."""
        await retry(team_id, failure_id, user)
        return await get_notification_settings(team_id, user)

    return router
