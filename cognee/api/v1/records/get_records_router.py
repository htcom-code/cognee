from datetime import datetime
from typing import Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from pydantic import Field

from cognee.api.DTO import InDTO, OutDTO
from cognee.modules.call_log.keeping import Keeping, count_deleted, get_keeping, save_keeping
from cognee.modules.server_log.lines import Level, get_lines
from cognee.modules.users.approval.history import Kind, get_audit_record
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User


class ChangeDTO(OutDTO):
    name: str
    before: str | None
    after: str | None


class AuditRowDTO(OutDTO):
    id: int
    at: datetime
    kind: Kind
    action: str
    actor: str | None
    via: str
    subject: str | None
    team: str | None
    details: dict[str, str]
    # Of a changed setting: what is different in it.
    changes: list[ChangeDTO] | None


class AuditDTO(OutDTO):
    rows: list[AuditRowDTO]
    has_more: bool


class LineDTO(OutDTO):
    id: str
    at: datetime
    level: Level
    source: str
    text: str
    cut: bool


class LinesDTO(OutDTO):
    rows: list[LineDTO]
    has_more: bool


class KeepingDTO(InDTO):
    """Days, null for no limit. Zero: nothing is written down any more."""

    log: int | None = Field(ge=0, le=36500)
    calls: int | None = Field(ge=0, le=36500)

    def to_keeping(self) -> Keeping:
        return Keeping(log=self.log, calls=self.calls)


def get_records_router() -> APIRouter:
    router = APIRouter()

    @router.get("/audit", response_model=AuditDTO)
    async def read_audit_record(
        team_id: UUID | None = Query(None, description="Only the rows of this team."),
        kind: Kind | None = Query(None),
        account: str = Query("", description="A part of an address or name."),
        after: int | None = Query(None, description="The last row the reader has."),
        limit: int = Query(50, ge=1, le=200),
        user: User = Depends(get_authenticated_user),
    ):
        """
        Read what happened to accounts, teams, shares, keys, connections, sign-ins and settings.

        The newest first. A server administrator reads all of it, and who manages a team the
        rows of that team with `team_id`. Nobody can change or delete a row, and none has a
        secret in it.

        ## Error Codes
        - **403 Forbidden**: Caller may not read it
        """
        return await get_audit_record(
            user, tenant_id=team_id, kind=kind, account=account.strip(), after=after, limit=limit
        )

    @router.get("/log", response_model=LinesDTO)
    async def read_server_log(
        since: datetime = Query(),
        until: datetime = Query(),
        level: Level = Query("info", description="Also what is worse."),
        text: str = Query("", description="A part of the text, or the id of a call."),
        after: str | None = Query(None, description="The last line the reader has."),
        limit: int = Query(100, ge=1, le=500),
        user: User = Depends(get_web_user),
    ):
        """
        Read what this server wrote about itself between two times, the newest first.

        For server administrators, in the web UI. What people stored or asked is taken out,
        and `cut` says so; `text` finds only what is shown.

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        """
        return await get_lines(
            user, since=since, until=until, level=level, text=text.strip(), after=after, limit=limit
        )

    @router.get("/keeping")
    async def read_keeping(user: User = Depends(get_web_user)) -> dict[str, Any]:
        """Read how many days the server log and the call log are kept. For administrators."""
        return await get_keeping(user)

    @router.put("/keeping")
    async def change_keeping(
        change: KeepingDTO, user: User = Depends(get_web_user)
    ) -> dict[str, Any]:
        """Set how many days both are kept, and delete at once what is older."""
        await save_keeping(change.to_keeping(), user)
        return await get_keeping(user)

    @router.post("/keeping/check")
    async def check_keeping(
        change: KeepingDTO, user: User = Depends(get_web_user)
    ) -> dict[str, int]:
        """Count what that change would delete. Nothing is saved or deleted."""
        return await count_deleted(change.to_keeping(), user)

    return router
