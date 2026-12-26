"""What agents and people asked, saved and did with cognee, to look through."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from cognee.api.DTO import OutDTO
from cognee.modules.session_lifecycle.conversations import (
    delete_conversation,
    get_conversation,
    list_conversations,
)
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User

from .get_sessions_router import RangeLiteral, range_since


class ConversationDatasetDTO(OutDTO):
    id: UUID
    name: str


class ConversationOwnerDTO(OutDTO):
    # The name of a system account, which has no address.
    email: str
    is_you: bool


class ConversationDTO(OutDTO):
    id: str
    # The first question, cut short. None when nothing was asked.
    title: str | None
    # The program it was held in. None for one that is not known.
    tool: str | None
    # None when the caller may not read the dataset, too.
    dataset: ConversationDatasetDTO | None
    owner: ConversationOwnerDTO
    last_at: datetime
    state: Literal["running", "done", "failed"]


class ConversationPageDTO(OutDTO):
    conversations: list[ConversationDTO]
    has_more: bool
    # All of that time, whichever was asked for.
    tools: list[str]


class TurnDTO(OutDTO):
    kind: Literal["asked", "saved"]
    id: str
    at: datetime
    question: str
    answer: str
    score: int | None
    feedback: str | None


class StepDTO(OutDTO):
    kind: Literal["step"]
    id: str
    at: datetime
    tool: str
    ok: bool
    query: str
    error: str


class LearnedDTO(OutDTO):
    state: Literal["done", "failed"]
    at: datetime


class ConversationDetailsDTO(ConversationDTO):
    started_at: datetime
    # The oldest first.
    entries: list[TurnDTO | StepDTO]
    has_earlier: bool
    model: str | None
    tokens: int
    # In US dollars. None when the server has no price for a model that was used.
    cost: float | None
    # When it was last taken into its dataset by improve().
    learned: LearnedDTO | None
    may_delete: bool


def get_conversations_router() -> APIRouter:
    router = APIRouter()

    @router.get("", response_model=ConversationPageDTO)
    async def list_conversations_endpoint(
        range: RangeLiteral = Query("30d", description="When it was last used."),
        tool: str | None = Query(None, description="Only those held in this program."),
        find: str = Query("", description="Words of the first question."),
        after: str | None = Query(None, description="The last one of the page before."),
        user: User = Depends(get_authenticated_user),
    ):
        """
        The conversations the caller may see, the last used first, thirty at a time.

        These are the caller's own, those of their agents, and those in datasets they may read.

        ## Query Parameters
        - **range** (str): 24h, 7d, 30d or all. Defaults to 30d.
        - **tool** (Optional[str]): One of `tools` in the answer.
        - **find** (str): Words of the first question.
        - **after** (Optional[str]): The id of the last conversation of the page before.

        ## Error Codes
        - **404 Not Found**: `after` is not in the list any more
        - **409 Conflict**: This server keeps no conversations
        """
        return await list_conversations(user, range_since(range), tool, find.strip(), after)

    @router.get("/{conversation_id:path}", response_model=ConversationDetailsDTO)
    async def get_conversation_endpoint(
        conversation_id: str,
        before: str | None = Query(None, description="Entries before this one."),
        user: User = Depends(get_authenticated_user),
    ):
        """
        One conversation with its last hundred entries.

        There are none left when the server has dropped them after `SESSION_TTL_SECONDS`.

        ## Path Parameters
        - **conversation_id** (str): The id from the list.

        ## Query Parameters
        - **before** (Optional[str]): Give the hundred entries before the entry with this id.

        ## Error Codes
        - **404 Not Found**: No such conversation, or no such entry in it
        - **409 Conflict**: This server keeps no conversations
        """
        return await get_conversation(user, conversation_id, before)

    @router.delete("/{conversation_id:path}", status_code=204)
    async def delete_conversation_endpoint(
        conversation_id: str, user: User = Depends(get_authenticated_user)
    ) -> None:
        """
        Delete one of the caller's own conversations.

        What was already taken from it into a dataset stays there.

        ## Path Parameters
        - **conversation_id** (str): The id from the list.

        ## Error Codes
        - **403 Forbidden**: It is somebody else's
        - **404 Not Found**: No such conversation
        - **409 Conflict**: This server keeps no conversations
        """
        await delete_conversation(user, conversation_id)

    return router
