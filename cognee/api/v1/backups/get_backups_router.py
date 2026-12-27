from datetime import datetime
from typing import Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, status

from cognee.api.DTO import InDTO, OutDTO
from cognee.modules.backup.remote import save_remote
from cognee.modules.backup.repository import PushProblem
from cognee.modules.backup.run import list_backups, start_backup
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.models import User


class PushDTO(OutDTO):
    state: Literal["done", "failed"]
    at: datetime
    problem: PushProblem | None


class BackupDTO(OutDTO):
    id: UUID
    started_at: datetime
    finished_at: datetime | None
    by: str
    state: Literal["running", "done", "failed"]
    problem: Literal["interrupted", "no_space", "failed"] | None
    size_bytes: int | None
    documents: int | None
    missing_documents: int | None
    things: int | None
    relations: int | None
    commit: str | None
    push: PushDTO | None


class RemoteDTO(OutDTO):
    address: str
    token_set: bool


class BackupsDTO(OutDTO):
    backups: list[BackupDTO]
    remote: RemoteDTO | None
    last_push: PushDTO | None
    can_keep_token: bool


class BackupSettingsDTO(InDTO):
    address: str | None
    token: str | None = None


def get_backups_router() -> APIRouter:
    router = APIRouter()

    @router.get("", response_model=BackupsDTO)
    async def read_backups(user: User = Depends(get_web_user)) -> dict[str, Any]:
        """
        List all backups of this server, the newest first, and where they are pushed to.

        For server administrators, in the web UI. The token of the remote is never told.

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        """
        return await list_backups(user)

    @router.post("", response_model=BackupDTO, status_code=status.HTTP_202_ACCEPTED)
    async def start(user: User = Depends(get_web_user)) -> dict[str, Any]:
        """
        Start a backup in the background. What changes a dataset waits until it has ended.

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        - **409 Conflict**: `code` is `backup_running`, `dataset_busy` or `not_supported`
        """
        return await start_backup(user)

    @router.put("/settings", response_model=BackupsDTO)
    async def change_settings(
        change: BackupSettingsDTO, user: User = Depends(get_web_user)
    ) -> dict[str, Any]:
        """
        Set the git remote that every backup is pushed to, or none.

        Without a token the stored one stays, but only for the same address.

        ## Error Codes
        - **403 Forbidden**: Caller is no server administrator
        - **422 Unprocessable Entity**: `code` is `address_refused`
        """
        await save_remote(change.address, change.token, user)
        return await list_backups(user)

    return router
