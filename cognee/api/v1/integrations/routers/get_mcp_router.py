"""MCP servers as data sources: registering them, for server administrators, and the accounts.

Bringing the documents, choosing the parts and the schedule are the routes of every service, with
the id of the source as the provider.
"""

import secrets
from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse

from cognee.api.DTO import InDTO, OutDTO
from cognee.modules.integrations.crypto import oauth_state_signing_key
from cognee.modules.integrations.mcp import accounts, sources, use
from cognee.modules.integrations.mcp.images import get_image
from cognee.modules.integrations.mcp.wish import Bring, McpWish, Reach, SignIn, Whose
from cognee.modules.integrations.oauth_flow import (
    DEFAULT_STATE_TTL_SECONDS,
    make_state,
    validate_state,
)
from cognee.modules.users.authentication.provider_login import read_variable
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.methods import get_authenticated_user, get_user
from cognee.modules.users.models import User
from cognee.shared.logging_utils import get_logger

logger = get_logger("mcp_sources")


class NameDTO(OutDTO):
    id: UUID
    name: str


class ChangedDTO(OutDTO):
    by_email: str
    at: datetime


class McpSourceDTO(McpWish):
    id: UUID
    state: Literal["draft", "on", "off"]
    trouble: Literal["toolsGone", "noAnswer", "ended"] | None
    accounts: int
    # The key itself is never told.
    key_set: bool
    changed: ChangedDTO
    pending: McpWish | None


class McpSourcesDTO(OutDTO):
    sources: list[McpSourceDTO]
    teams: list[NameDTO]


class ParamDTO(OutDTO):
    name: str
    required: bool


class McpToolDTO(OutDTO):
    name: str
    about: str | None
    # None when the server does not say.
    reads: bool | None
    # Not chosen by itself when writing is allowed.
    deletes: bool
    params: list[ParamDTO]


class CheckedDTO(OutDTO):
    tools: list[McpToolDTO]
    known: str | None
    suggest: Bring | None
    account: str | None


class CheckAnswerDTO(OutDTO):
    id: UUID
    # The page of the service to go to first. Then there is nothing in ``checked`` yet.
    leave: str | None
    # The picture there is now: what was sent, or one that was found when there was none.
    image: str | None
    checked: CheckedDTO | None


class CheckWish(InDTO):
    # None for a new one.
    id: UUID | None = None
    wish: McpWish
    # Empty for the one that is set.
    key: str = ""
    # The administrator took the picture away in this form, so that none is looked for.
    image_removed: bool = False


class CallWish(InDTO):
    tool: str
    values: dict[str, str]


class FoundDTO(OutDTO):
    path: str
    value: str


class CalledDTO(OutDTO):
    count: int
    found: list[FoundDTO]


class TriedDTO(OutDTO):
    title: str
    changed_at: str | None
    start: str


class TurnWish(InDTO):
    on: bool


class McpAccountDTO(OutDTO):
    account: str | None
    by_email: str
    at: datetime
    reach: Reach
    last_at: datetime | None
    items: int | None
    dataset: NameDTO | None
    ended: bool
    source_id: UUID | None


class McpCardDTO(OutDTO):
    id: UUID
    name: str
    image: str | None
    sign_in: SignIn
    whose: Whose
    team: NameDTO | None
    reach: Reach
    brings: bool
    mine: McpAccountDTO | None
    accounts: int | None


class McpCardsDTO(OutDTO):
    cards: list[McpCardDTO]
    administers: bool
    # Whether the caller may write in the team they work in: connect and change accounts, too.
    may_write: bool


class ConnectWish(InDTO):
    reach: Reach
    key: str = ""


class ConnectAnswerDTO(OutDTO):
    # The page of the service to go to. None when the account is connected.
    leave: str | None


class ReachWish(InDTO):
    reach: Reach


class UsableToolDTO(OutDTO):
    source_id: UUID
    source: str
    name: str
    about: str | None
    writes: bool
    input_schema: dict[str, Any]


class UseWish(InDTO):
    source_id: UUID
    tool: str
    arguments: dict[str, Any] = {}


class ToolAnswerDTO(OutDTO):
    answer: Any


# Says who started a sign-in, and that the browser that comes back is the one that left: the
# address the service sends it to can be handed to somebody else.
_COOKIE = "cognee_mcp_sign_in"
_COOKIE_PATH = "/api/v1/integrations/mcp"


def _read_cookie(request: Request) -> tuple[str, str] | None:
    """The user's id and the session."""
    fields = validate_state(
        request.cookies.get(_COOKIE, ""), signing_secret=oauth_state_signing_key(), field_count=2
    )
    return fields if isinstance(fields, tuple) else None


def _get_session(request: Request, user: User) -> str:
    """The one of the user's other tabs, if there is one."""
    kept = _read_cookie(request)
    return kept[1] if kept and kept[0] == str(user.id) else secrets.token_urlsafe(32)


def _keep_session(response: Response, request: Request, user: User, session_id: str) -> None:
    response.set_cookie(
        _COOKIE,
        make_state(user.id, session_id, signing_secret=oauth_state_signing_key()),
        max_age=DEFAULT_STATE_TTL_SECONDS,
        httponly=True,
        samesite="lax",
        secure=request.url.scheme == "https",
        path=_COOKIE_PATH,
    )


async def _finish(request: Request) -> str:
    """Take a sign-in at a service. Returns the page of the web UI to show."""
    from cognee.modules.integrations.mcp.login import LoginRefusedError, finish_login

    started = _read_cookie(request)
    if started is None:
        logger.warning("Somebody came back from a sign-in that this browser did not start")
        return "/sources"
    user_id, session_id = started
    data, by_person = None, False
    try:
        login, data, repeated = await finish_login(
            request.url.path, request.url.query, user_id, session_id
        )
        source_id = UUID(data["source"])
        if not repeated:
            user = await get_user(UUID(user_id))
            if not user.is_active:
                raise HTTPException(status_code=403, detail="This account is not active.")
            if data["for"] == "check":
                await sources.finish_check(source_id, login.to_json(), user)
            else:
                await accounts.finish_connect(source_id, login.to_json(), data["reach"], user)
        return f"/settings/sources/{source_id}" if data["for"] == "check" else "/sources"
    except LoginRefusedError as error:
        data, by_person = error.data, error.by_person
    except Exception:  # The browser is on an address of ours, and has to get back to a page.
        logger.exception("A sign-in at an MCP server failed")
    if data is None:
        return "/sources"
    said = "refused" if by_person else "failed"
    if data["for"] == "check":
        return f"/settings/sources/{data['source']}?{said}=1"
    return f"/sources?{said}={data['source']}"


def get_mcp_router() -> APIRouter:
    router = APIRouter()

    @router.get("/sources")
    async def list_sources(user: User = Depends(get_web_user)) -> McpSourcesDTO:
        """The registered MCP servers and all teams, for server administrators."""
        return McpSourcesDTO.model_validate(await sources.list_sources(user))

    @router.post("/sources/check")
    async def check(
        wish: CheckWish, request: Request, response: Response, user: User = Depends(get_web_user)
    ) -> CheckAnswerDTO:
        """Look what stands at an address, and keep what is written until it is saved.

        With `signIn` "browser" the answer is `leave`, the page to sign in at, which comes back
        to `/settings/sources/<id>` of the web UI. What does not work is a 409 with the reason in
        `code`: `no_answer`, `not_mcp`, `refused`, `wrong_key`, `no_tools`, `tool_fails` or
        `cannot_keep`. Then nothing is kept.

        Without a picture one is looked for: at the MCP server, then at the web site of its host
        and of those above it. Back from a sign-in it is in the `wish` of the source. Finding none
        is no error.
        """
        session_id = _get_session(request, user)
        answer = await sources.check(
            wish.id, wish.wish, wish.key, user, session_id, image_removed=wish.image_removed
        )
        if answer["leave"]:
            _keep_session(response, request, user, session_id)
        return CheckAnswerDTO.model_validate(answer)

    @router.get("/sources/{source_id}/tools")
    async def get_tools(source_id: UUID, user: User = Depends(get_web_user)) -> CheckedDTO | None:
        """What was offered the last time somebody looked."""
        found = await sources.get_checked(source_id, user)
        return found and CheckedDTO.model_validate(found)

    @router.post("/sources/{source_id}/call")
    async def call_tool(
        source_id: UUID, wish: CallWish, user: User = Depends(get_web_user)
    ) -> CalledDTO:
        """Run a tool that does not write, to see what stands where in its answer."""
        answer = await sources.call_tool(source_id, wish.tool, wish.values, user)
        return CalledDTO.model_validate(answer)

    @router.post("/sources/{source_id}/try")
    async def try_out(
        source_id: UUID, bring: Bring, user: User = Depends(get_web_user)
    ) -> list[TriedDTO]:
        """The first few documents that would come. None is kept."""
        found = await sources.try_bringing(source_id, bring, user)
        return [TriedDTO.model_validate(one) for one in found]

    @router.put("/sources/{source_id}", status_code=204)
    async def save(source_id: UUID, wish: McpWish, user: User = Depends(get_web_user)) -> None:
        """Put it to use. Accounts end when the address, the sign-in or whose it is changed."""
        await sources.save(source_id, wish, user)

    @router.delete("/sources/{source_id}/pending", status_code=204)
    async def drop(source_id: UUID, user: User = Depends(get_web_user)) -> None:
        """Forget the changes that were not saved."""
        await sources.drop_changes(source_id, user)

    @router.put("/sources/{source_id}/on", status_code=204)
    async def turn(source_id: UUID, wish: TurnWish, user: User = Depends(get_web_user)) -> None:
        """Switch it on or off for everybody. Off keeps the accounts."""
        await sources.turn(source_id, wish.on, user)

    @router.delete("/sources/{source_id}", status_code=204)
    async def remove(source_id: UUID, user: User = Depends(get_web_user)) -> None:
        """Remove it and end its accounts. What they brought stays."""
        await sources.remove(source_id, user)

    @router.get("/images/{image_id}", response_class=Response)
    async def show_image(image_id: UUID, user: User = Depends(get_authenticated_user)) -> Response:
        """The picture of a data source."""
        image = await get_image(image_id)
        # A new picture has a new address.
        headers = {
            "Cache-Control": "private, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
        }
        return Response(image.data, media_type=image.media_type, headers=headers)

    @router.get("/cards")
    async def list_cards(user: User = Depends(get_authenticated_user)) -> McpCardsDTO:
        """The MCP servers the caller can connect to, each with the account they work with.

        `reach` is what the caller can do: "read" for who may only read in the team.
        """
        return McpCardsDTO.model_validate(await accounts.list_cards(user))

    @router.post("/cards/{source_id}/account")
    async def connect(
        source_id: UUID,
        wish: ConnectWish,
        request: Request,
        response: Response,
        user: User = Depends(get_web_user),
    ) -> ConnectAnswerDTO:
        """Connect an account: the own one, or that of the team for a server administrator.

        `leave` is the page to sign in at, which comes back to `/sources` of the web UI. The 409
        answers are those of the check.
        """
        session_id = _get_session(request, user)
        leave = await accounts.connect(source_id, wish.reach, wish.key, user, session_id)
        if leave:
            _keep_session(response, request, user, session_id)
        return ConnectAnswerDTO(leave=leave)

    @router.put("/cards/{source_id}/account", status_code=204)
    async def change_reach(
        source_id: UUID, wish: ReachWish, user: User = Depends(get_web_user)
    ) -> None:
        """Whether the account may write, within what the administrators allow."""
        await accounts.change_reach(source_id, wish.reach, user)

    @router.delete("/cards/{source_id}/account", status_code=204)
    async def end_account(source_id: UUID, user: User = Depends(get_web_user)) -> None:
        """Disconnect it. What it brought stays."""
        await accounts.end_account(source_id, user)

    @router.get("/tools")
    async def list_tools(user: User = Depends(get_authenticated_user)) -> list[UsableToolDTO]:
        """The tools of the caller's connected MCP servers, for an AI tool to use.

        Those that write are there only when the administrators, the account, the caller's access
        to the team and their connection to cognee all allow it.
        """
        return [
            UsableToolDTO(
                source_id=tool.integration.source_id,
                source=tool.integration.wish.name,
                name=tool.name,
                about=tool.about["about"],
                writes=tool.writes,
                input_schema=tool.schema,
            )
            for tool in await use.list_tools(user)
        ]

    @router.post("/tools/read")
    async def read(wish: UseWish, user: User = Depends(get_authenticated_user)) -> ToolAnswerDTO:
        """Call one that only reads. One that writes is refused: the person was told it reads."""
        answer = await use.call_for_ai_tool(
            user, wish.source_id, wish.tool, wish.arguments, writes=False
        )
        return ToolAnswerDTO(answer=answer)

    @router.post("/tools/write")
    async def write(wish: UseWish, user: User = Depends(get_authenticated_user)) -> ToolAnswerDTO:
        """Call one that writes. Nobody is asked here before it: the AI tool does that.

        It is a 403 for who may only read in the team.
        """
        answer = await use.call_for_ai_tool(
            user, wish.source_id, wish.tool, wish.arguments, writes=True
        )
        return ToolAnswerDTO(answer=answer)

    @router.get("/callback/{issuer}", include_in_schema=False)
    async def callback(issuer: str, request: Request) -> RedirectResponse:
        """Where a service sends the browser back to."""
        page = await _finish(request)
        return RedirectResponse(f"{read_variable('LOGIN_UI_URL').rstrip('/')}{page}")

    return router
