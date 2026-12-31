"""What agents and people asked, saved and did with cognee, to look through."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field, field_validator

from cognee.api.DTO import InDTO, OutDTO
from cognee.modules.data.exceptions import DatasetNotFoundError
from cognee.modules.data.methods.get_authorized_dataset import get_authorized_dataset
from cognee.modules.session_lifecycle.conversations import (
    delete_conversation,
    get_conversation,
    get_usage,
    list_conversations,
)
from cognee.modules.session_lifecycle.model_costs import set_price
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User

from ..ask import ask, decide
from .get_sessions_router import RangeLiteral, range_since


class ConversationDatasetDTO(OutDTO):
    id: UUID
    name: str


class ConversationDTO(OutDTO):
    id: str
    # The first question, cut short. None when nothing was asked.
    title: str | None
    # The program it was held in. None for one that is not known.
    tool: str | None
    # None when the caller may not read the dataset, too.
    dataset: ConversationDatasetDTO | None
    last_at: datetime
    state: Literal["running", "done", "failed"]
    # How many writes at other services wait in it for the person's yes.
    waits: int
    # How many uses of a tool failed in it.
    failed: int
    # How many answers were rated 1 or 2 of 5.
    low: int


class ConversationCountsDTO(OutDTO):
    all: int
    failed: int
    low: int


class ConversationPageDTO(OutDTO):
    conversations: list[ConversationDTO]
    has_more: bool
    # All of that time, whichever was asked for.
    tools: list[str]
    # Conversations of that time, whichever tool, words or sign were asked for.
    counts: ConversationCountsDTO


class PriceDTO(InDTO):
    """In US dollars for a million tokens."""

    read: float = Field(ge=0, allow_inf_nan=False)
    wrote: float = Field(ge=0, allow_inf_nan=False)


class ModelUseDTO(OutDTO):
    model: str
    conversations: int
    # In tokens.
    read: int
    wrote: int
    # In US dollars. None when there is no price for the model.
    cost: float | None
    # The one set by hand. None when there is none, also for a model the server knows.
    price: PriceDTO | None


class UsageDTO(OutDTO):
    # The most used first.
    models: list[ModelUseDTO]
    may_set_price: bool


class ModelPriceDTO(InDTO):
    model: str = Field(min_length=1)
    price: PriceDTO | None = Field(description="Null takes it away.")


class FoundDocumentDTO(OutDTO):
    id: UUID
    name: str


class PassageDTO(OutDTO):
    # None for what comes from the graph, and when the document was deleted.
    document: FoundDocumentDTO | None
    text: str


class UsedThingDTO(OutDTO):
    id: str
    name: str
    type: str


class CodePlaceDTO(OutDTO):
    id: str
    kind: Literal["function", "class", "module", "route", "other"]
    name: str
    file: str
    line: int | None
    # Its docstring.
    about: str | None


class CodeFoundDTO(OutDTO):
    # The best first, at most fifty.
    places: list[CodePlaceDTO]
    total: int


class FoundDTO(OutDTO):
    way: Literal["answer", "passages", "words", "code"]
    # None when nothing was found, and always when no model was asked.
    answer: str | None
    # The most relevant first; for an answer only what the model was given. None when the
    # caller may not read the dataset any more.
    passages: list[PassageDTO] | None
    # More was found than the model can take.
    partly: bool
    # How many texts match in all, of which `results` may have left some out. Left out for every
    # way but "words", and when the caller may not read the dataset any more.
    total: int | None = Field(None, exclude_if=lambda total: total is None)
    # Left out for every way but "code", and when the caller may not read the dataset any more.
    code: CodeFoundDTO | None = Field(None, exclude_if=lambda code: code is None)
    # What of the graph an answer was made from, with the ids of `/datasets/{id}/things`. Left
    # out for every other way, and where it was not kept.
    things: list[UsedThingDTO] | None = Field(None, exclude_if=lambda things: things is None)


class WriteSourceDTO(OutDTO):
    id: UUID
    name: str
    image: str | None


class WriteValueDTO(OutDTO):
    name: str
    # As JSON when it is no text.
    value: str
    # Nothing to decide about, of a service that cognee knows. Everything else is false.
    minor: bool = False


class WriteDTO(OutDTO):
    """Something cognee writes at another service, or wants to."""

    id: UUID
    asked_at: datetime
    source: WriteSourceDTO
    account: str | None
    whose: Literal["team", "each"]
    # "other" is a tool that cognee knows nothing about: its values are shown as they are.
    what: Literal["new", "change", "other"]
    tool: str
    title: str | None
    # The title there now, when a change gives it another one.
    title_before: str | None = None
    # None when cognee does not know, or when the change leaves it as it is.
    visibility: Literal["published", "draft"] | None = None
    place: str | None
    text: str | None
    # The text as it is there, for a change. None when it could not be read.
    before: str | None
    values: list[WriteValueDTO]
    # "refused": nothing changed there. "unknown": it was sent, and no answer came.
    state: Literal["waiting", "writing", "done", "rejected", "refused", "unknown"]
    # What stands there changed before it was approved. It is new here, and waits again.
    moved: bool
    # What the service said when it "refused".
    reason: str | None
    href: str | None
    # False for who may only read in the team they work in. They can still reject it.
    may_approve: bool


class TurnDTO(OutDTO):
    kind: Literal["asked", "saved"]
    id: str
    at: datetime
    question: str
    answer: str
    score: int | None
    feedback: str | None
    # None when it was not asked on the search page.
    found: FoundDTO | None
    writes: list[WriteDTO] = []


class AskDTO(InDTO):
    dataset_id: UUID
    question: str
    way: Literal["answer", "passages", "words", "code"]
    conversation_id: str | None = None
    results: int | None = Field(default=None, ge=1)

    @field_validator("question")
    @classmethod
    def _something_asked(cls, question: str) -> str:
        if not question.strip():
            raise ValueError("must not be blank")
        return question.strip()


class AskedTurnDTO(OutDTO):
    id: str
    question: str
    at: datetime
    found: FoundDTO
    writes: list[WriteDTO] = []


class DecisionDTO(InDTO):
    yes: bool


class AskedDTO(OutDTO):
    # None when the server keeps no conversations.
    conversation_id: str | None
    turn: AskedTurnDTO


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
    # As AI tools know it, to go on with it there.
    session_id: str
    started_at: datetime
    # The oldest first.
    entries: list[TurnDTO | StepDTO]
    has_earlier: bool
    model: str | None
    tokens: int
    # In US dollars. None when there is no price for a model that was used.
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
        sign: Literal["failed", "low"] | None = Query(
            None, description="Only those where a tool failed, or an answer was rated low."
        ),
        after: str | None = Query(None, description="The last one of the page before."),
        begun_in: Literal["search"] | None = Query(
            None, alias="begunIn", description="Only the caller's own from the search page."
        ),
        user: User = Depends(get_authenticated_user),
    ):
        """
        The conversations the caller may see, the last used first, thirty at a time.

        These are the caller's own and those of their agents.

        ## Query Parameters
        - **range** (str): 24h, 7d, 30d or all. Defaults to 30d.
        - **tool** (Optional[str]): One of `tools` in the answer.
        - **find** (str): Words of the first question.
        - **sign** (Optional[str]): `failed` for those in which a tool failed, `low` for those
          with an answer rated 1 or 2.
        - **after** (Optional[str]): The id of the last conversation of the page before.
        - **begunIn** (Optional[str]): `search` for those the caller began on the search page.

        ## Response
        `counts` has the number of conversations of that time, of those in which a tool failed
        and of those with an answer rated low, whatever `tool`, `find` and `sign` are.

        ## Error Codes
        - **404 Not Found**: `after` is not in the list any more
        - **409 Conflict**: This server keeps no conversations
        """
        return await list_conversations(
            user, range_since(range), tool, find.strip(), after, begun_in == "search", sign
        )

    @router.get("/usage", response_model=UsageDTO)
    async def get_usage_endpoint(
        range: RangeLiteral = Query("30d", description="When the conversations were last used."),
        user: User = Depends(get_authenticated_user),
    ):
        """
        What each model was used for in the conversations of `GET /conversations`, and its cost.

        A conversation counts whole when it was last used in that time.

        ## Query Parameters
        - **range** (str): 24h, 7d, 30d or all. Defaults to 30d.

        ## Response
        `cost` is in US dollars and null when there is no price for the model; 0 is free.
        `price` is the one that was set by hand, for a million tokens.

        ## Error Codes
        - **409 Conflict**: This server keeps no conversations
        """
        return await get_usage(user, range_since(range))

    @router.put("/usage/price", response_model=UsageDTO)
    async def set_price_endpoint(
        wish: ModelPriceDTO,
        range: RangeLiteral = Query("30d", description="Of the usage in the answer."),
        user: User = Depends(get_web_user),
    ):
        """
        Set the price of a model the server has none for, or take it away again.

        For server administrators, in the web UI. It counts for everybody on the server, also
        for what was used before.

        ## Request Parameters
        - **model** (str): As `GET /conversations/usage` names it.
        - **price** (Optional[object]): `{"read", "wrote"}` in US dollars for a million tokens.
          Null takes it away.

        ## Response
        The usage of `range`, as it is now.

        ## Error Codes
        - **403 Forbidden**: The caller is no server administrator
        - **409 Conflict** (`price_known`): The server has a price for the model
        """
        await set_price(wish.model, wish.price and wish.price.model_dump(), user)
        return await get_usage(user, range_since(range))

    @router.post("/ask", response_model=AskedDTO)
    async def ask_endpoint(question: AskDTO, user: User = Depends(get_authenticated_user)):
        """
        Ask one dataset, in a conversation: an answer with the text it was made from, or only
        the text that was found.

        ## Request Parameters
        - **datasetId** (UUID): The dataset to ask.
        - **question** (str): The question.
        - **way** (str): `answer` lets a model answer. The others only find, without a model:
          `passages` what is close to the question, `words` the texts in which every word of it
          stands, and a part in quotes exactly so (capitals do not count), and `code` places in
          the code of the dataset's repositories, by name, docstring and path.
        - **conversationId** (Optional[str]): The conversation to go on with. Omit it to begin
          a new one.
        - **results** (Optional[int]): The most that the search brings back, as `topK` of
          `/search`. Without it `words` gives every match. `code` does not take it: it gives
          the best fifty, and their `total`.

        ## Response
        The id of the conversation (null when this server keeps none) and the turn. When nothing
        was found its `answer` is null and `passages` is empty. `partly` says that more was found
        than the model can take, so that it was given the most relevant part. `things` is what of
        the graph an answer was made from, `code` what the way `code` found, and `total` how many
        texts the way `words` found, also those that `results` cut off.

        An answer may use the tools of the caller's connected MCP servers. What it wants to
        write there is in `writes` and waits until `/conversations/writes/{write_id}/decide`.

        ## Error Codes
        - **404 Not Found**: No such dataset or conversation
        - **409 Conflict** (`other_dataset`): The conversation is about another dataset
        - **422 Unprocessable Content** (`input_too_long`): The question is longer than the
          model takes
        - **502 Bad Gateway** (`no_answer`): The model failed or wrote nothing
        """
        dataset = await get_authorized_dataset(user, question.dataset_id, "read")
        if dataset is None:
            raise DatasetNotFoundError()
        return await ask(
            user,
            dataset,
            question.question,
            question.way,
            question.conversation_id,
            question.results,
        )

    @router.post("/writes/{write_id}/decide", response_model=AskedTurnDTO)
    async def decide_endpoint(
        write_id: UUID, decision: DecisionDTO, user: User = Depends(get_web_user)
    ):
        """
        Approve or reject something that cognee wants to write at another service.

        It is written once, however often it is approved. When what stands there changed since
        it was shown, nothing is written: it waits again, with `moved` and the new text.

        ## Response
        The turn it was asked in, as it is now.

        ## Error Codes
        - **403 Forbidden**: The caller may only read in the team, and can only reject it
        - **404 Not Found**: No such request of the caller
        - **502 Bad Gateway** (`no_answer`): The model could not make the change anew
        """
        return await decide(user, write_id, decision.yes)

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
        - **403 Forbidden**: It is one of an agent of the caller
        - **404 Not Found**: No such conversation
        - **409 Conflict**: This server keeps no conversations
        """
        await delete_conversation(user, conversation_id)

    return router
