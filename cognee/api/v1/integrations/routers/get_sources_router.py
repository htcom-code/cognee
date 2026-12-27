"""The accounts a person has connected, of every service, in one answer."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field, ValidationError
from pydantic.alias_generators import to_camel

from cognee.api.DTO import InDTO, OutDTO
from cognee.modules.integrations.base import OAuthIntegration
from cognee.modules.integrations.credentials import (
    STATUS_ACTIVE,
    list_credentials_of_user,
    owner_principal_id,
)
from cognee.modules.integrations.failure_reasons import failure_reason
from cognee.modules.integrations.models.IntegrationCredential import IntegrationCredential
from cognee.modules.integrations.plugin_status import as_utc
from cognee.modules.integrations.registry import supported_integrations
from cognee.modules.integrations.sync_policy import (
    SyncPausedError,
    SyncPolicy,
    SyncPolicyNotFoundError,
    get_caller_effective_sync_policy,
    pause_sync_policy,
    policy_level,
    resume_sync_policy,
    save_sync_policy,
)
from cognee.modules.integrations.sync_policy.policy import ALL_WEEKDAYS, WEEK_MINUTES
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import User


class SourceProviderDTO(OutDTO):
    id: str
    name: str
    # Its app is registered on this server. Without that nobody can connect it.
    ready: bool
    # What a server administrator still has to set for that: names of environment variables,
    # never a value. None for everybody else.
    needs: list[str] | None = None


class SourceNameDTO(OutDTO):
    id: str
    name: str


class SourceSyncDTO(OutDTO):
    state: Literal["never", "syncing", "ok", "partly"]
    last_at: datetime | None
    # Why the last sync did not bring everything, one of ``FailureReason`` in camelCase.
    reason: str | None


class SourceScheduleDTO(OutDTO):
    # None when it syncs only by request.
    every_minutes: int | None = None
    paused: bool = False
    next_at: datetime | None = None


class SourceEndDTO(OutDTO):
    at: datetime
    by: Literal["person", "service"] | None
    data_deleted_after: datetime | None
    data_deleted_at: datetime | None


class SourceDTO(OutDTO):
    id: UUID
    provider: SourceNameDTO
    # What the other routes of the service take as ``account_id``.
    account_id: str
    account: str | None
    connected_at: datetime
    dataset: SourceNameDTO | None
    items: int | None
    sync: SourceSyncDTO
    # Whether there are parts to choose from, and how many are chosen; None is everything.
    has_parts: bool
    chosen: int | None
    schedule: SourceScheduleDTO
    ended: SourceEndDTO | None


class SourcesDTO(OutDTO):
    providers: list[SourceProviderDTO]
    sources: list[SourceDTO]
    administers: bool


class SourceScheduleWish(InDTO):
    every_minutes: int | None = Field(
        description="Minutes between syncs, as in the sync policy; null syncs only by request."
    )
    paused: bool = Field(description="While paused nothing is synced, by request neither.")
    timezone: str = Field(
        default="UTC",
        description="IANA name of the timezone of the slots, for a source without a schedule.",
    )


def _sources() -> dict[str, OAuthIntegration]:
    return {key: one for key, one in supported_integrations.items() if one.fills_dataset}


def _sync(credential: IntegrationCredential) -> SourceSyncDTO:
    from cognee.modules.integrations.ingestion import sync_is_running

    counts = (credential.provider_metadata or {}).get("last_sync_counts") or {}
    state, reason = "never", None
    if credential.sync_status == "degraded":
        state, reason = "partly", failure_reason(counts)
    elif credential.sync_status is not None:
        state = "ok"
    if sync_is_running(credential.provider, credential.provider_account_id):
        state = "syncing"
    return SourceSyncDTO(
        state=state,
        last_at=as_utc(credential.last_synced_at),
        reason=to_camel(reason) if reason else None,
    )


async def _schedule(user: User, credential: IntegrationCredential) -> SourceScheduleDTO:
    try:
        row, held_by = await get_caller_effective_sync_policy(
            user, owner_principal_id(credential), credential.id
        )
    except SyncPolicyNotFoundError:
        return SourceScheduleDTO()
    paused = held_by is not None
    return SourceScheduleDTO(
        every_minutes=row.interval_minutes,
        paused=paused,
        next_at=None if paused else as_utc(row.next_due_at),
    )


async def _source(user: User, credential: IntegrationCredential) -> SourceDTO:
    from cognee.modules.integrations.ingestion import dataset_summary

    integration = supported_integrations[credential.provider]
    active = credential.status == STATUS_ACTIVE
    name = integration.dataset_name(credential)
    dataset_id, items = await dataset_summary(credential, name) if name else (None, 0)
    key = integration.resource_selection_key
    chosen = (credential.provider_metadata or {}).get(key) if key else None
    return SourceDTO(
        id=credential.id,
        provider=SourceNameDTO(id=credential.provider, name=integration.display_name),
        account_id=credential.provider_account_id,
        account=credential.account_label,
        connected_at=as_utc(credential.created_at),
        dataset=SourceNameDTO(id=dataset_id, name=name) if dataset_id else None,
        items=items if dataset_id else None,
        sync=_sync(credential),
        has_parts=key is not None,
        chosen=None if chosen is None else len(chosen),
        schedule=await _schedule(user, credential) if active else SourceScheduleDTO(),
        ended=None
        if active
        else SourceEndDTO(
            at=as_utc(credential.revoked_at or credential.updated_at),
            by={"owner": "person", "provider": "service"}.get(credential.revoked_by),
            data_deleted_after=as_utc(integration.data_deleted_after(credential)),
            data_deleted_at=as_utc(integration.data_deleted_at(credential)),
        ),
    )


async def _all(user: User) -> SourcesDTO:
    integrations = _sources()
    return SourcesDTO(
        providers=sorted(
            (
                SourceProviderDTO(
                    id=key,
                    name=one.display_name,
                    ready=not missing,
                    needs=missing if user.is_superuser else None,
                )
                for key, one in integrations.items()
                for missing in [one.missing_settings()]
            ),
            key=lambda one: one.name,
        ),
        sources=[
            await _source(user, credential)
            for credential in await list_credentials_of_user(user.id, list(integrations))
        ],
        administers=user.is_superuser,
    )


def get_sources_router() -> APIRouter:
    router = APIRouter()

    @router.get("/sources")
    async def list_sources(user: User = Depends(get_authenticated_user)) -> SourcesDTO:
        """Every service that can fill a dataset, and every account the caller has connected.

        Accounts whose connection ended are there too, with who ended it and what becomes of
        their data. No token material is in the answer.
        """
        return await _all(user)

    @router.put("/sources/{source_id}/schedule")
    async def schedule_source(
        source_id: UUID,
        wish: SourceScheduleWish,
        user: User = Depends(get_authenticated_user),
    ) -> SourcesDTO:
        """Set how often one connected account syncs, and whether it is paused.

        The account gets a sync policy of its own, which overrides the caller's default. Its
        weekdays and timezone stay those it followed before.

        ## Path Parameters
        - **source_id** (UUID): Id of an account from GET /api/v1/integrations/sources; one
          that is not the caller's or has ended returns 404.

        ## Request Parameters
        - **everyMinutes** (int | null): An interval of the sync policy (any other value
          returns 400), or null to sync only by request.
        - **paused** (bool): While paused nothing is synced, by request neither. Resuming while
          the caller's default policy is paused returns 409.
        - **timezone** (str): IANA timezone name for an account that had no schedule.
          Defaults to 'UTC'.
        """
        found = await list_credentials_of_user(user.id, list(_sources()))
        credential = next((one for one in found if one.id == source_id), None)
        if credential is None or credential.status != STATUS_ACTIVE:
            raise HTTPException(status_code=404, detail="Not a connected account")
        owner = owner_principal_id(credential)
        try:
            row, _ = await get_caller_effective_sync_policy(user, owner, credential.id)
        except SyncPolicyNotFoundError:
            row = None
        if (
            row is None
            or policy_level(row) == "default"
            or row.interval_minutes != wish.every_minutes
        ):
            # A weekly policy has one day, which would make any other interval a weekly one.
            keeps_days = row is not None and (
                row.interval_minutes != WEEK_MINUTES or wish.every_minutes == WEEK_MINUTES
            )
            try:
                policy = SyncPolicy(
                    interval_minutes=wish.every_minutes,
                    weekdays=row.weekdays if keeps_days else ALL_WEEKDAYS,
                    timezone=row.timezone if row is not None else wish.timezone,
                )
            except ValidationError as error:
                messages = "; ".join(one["msg"] for one in error.errors())
                raise HTTPException(status_code=400, detail=messages) from None
            await save_sync_policy(user, owner, policy, credential.id)
        change = pause_sync_policy if wish.paused else resume_sync_policy
        await change(user, owner, credential.id)
        if not wish.paused:
            _, held_by = await get_caller_effective_sync_policy(user, owner, credential.id)
            if held_by is not None:
                raise SyncPausedError(held_by)
        return await _all(user)

    return router
