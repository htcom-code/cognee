"""The accounts a person has connected, of every service, in one answer."""

from datetime import datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import ConfigDict, Field, NonNegativeInt, ValidationError
from pydantic.alias_generators import to_camel

from cognee.api.DTO import InDTO, OutDTO
from cognee.modules.integrations.credentials import (
    REVOKED_BY_OWNER,
    REVOKED_BY_PROVIDER,
    REVOKED_BY_SERVER,
    STATUS_ACTIVE,
    count_active_credentials,
    get_active_credential_for_user,
    list_credentials_of_user,
    owner_principal_id,
)
from cognee.modules.integrations.failure_reasons import failure_reason
from cognee.modules.integrations.hidden_services import is_hidden, set_hidden
from cognee.modules.integrations.mcp.accounts import is_out_of_reach
from cognee.modules.integrations.models.IntegrationCredential import IntegrationCredential
from cognee.modules.integrations.plugin_status import as_utc
from cognee.modules.integrations.registry import supported_integrations
from cognee.modules.integrations.slack.handle_slack_link import MEMBER_LINK_PROVIDER
from cognee.modules.integrations.slack.slack_settings import slack_settings
from cognee.modules.integrations.source_apps import (
    describe_app,
    list_filling,
    list_services,
    save_app,
    stop_app,
)
from cognee.modules.integrations.source_requests import (
    ask_for_service,
    forget_request,
    list_own_requests,
    list_waiting_requests,
    reject_request,
)
from cognee.modules.integrations.source_wishes import end_wish, list_wishes, make_wish
from cognee.modules.integrations.sync_policy import (
    SyncPausedError,
    SyncPolicy,
    SyncPolicyNotFoundError,
    delete_sync_policy,
    get_caller_effective_sync_policy,
    get_sync_policy,
    pause_sync_policy,
    policy_level,
    resume_sync_policy,
    save_sync_policy,
)
from cognee.modules.integrations.sync_policy.models import IntegrationSyncPolicy
from cognee.modules.integrations.sync_policy.policy import ALL_WEEKDAYS, WEEK_MINUTES
from cognee.modules.integrations.sync_progress import SyncPhase, get_active_progress
from cognee.modules.users.approval.administrators import is_administrator
from cognee.modules.users.connections.web_user import get_web_user
from cognee.modules.users.methods import get_authenticated_user
from cognee.modules.users.models import SourceRequest, User
from cognee.modules.users.team_access import (
    is_limited_to_reading,
    may_write_in_team,
    require_more_than_reading,
)


class SourceNameDTO(OutDTO):
    id: str
    name: str


class UseRequestDTO(OutDTO):
    id: UUID
    state: Literal["waiting", "rejected"]
    asked_at: datetime
    reason: str | None


class UseAskerDTO(OutDTO):
    id: UUID
    email: str
    message: str | None
    asked_at: datetime


class SourceServiceDTO(OutDTO):
    id: str
    name: str
    # The server has its app there, so that everybody can connect.
    on: bool
    # Off the page. Nobody adds an account or asks for it, and those that are there go on.
    hidden: bool
    # The caller's own request for it.
    mine: UseRequestDTO | None
    # Those who wait for it, for server administrators.
    askers: list[UseAskerDTO]
    # How many accounts of everybody are connected. None for who is no server administrator.
    accounts: int | None


class AppFieldDTO(OutDTO):
    id: Literal["clientId", "secret", "signingSecret", "appNumber", "appName", "privateKey"]
    # None for a secret: of that only ``is_set`` is told.
    value: str | None
    is_set: bool


class AppChangedDTO(OutDTO):
    by_email: str
    at: datetime


class SourceAppDTO(OutDTO):
    # What has to be registered in the app there. Empty when the server does not know its address.
    return_addresses: list[str]
    console_href: str
    # Other services of the same app: they are switched on and off together.
    shared_with: list[SourceNameDTO]
    # In the order they are asked for. A service is on without Slack's signing secret.
    fields: list[AppFieldDTO]
    # What an app at Slack is made from, in YAML and with the addresses of this server. None
    # for other services, and when the server does not know its address.
    manifest: str | None
    changed: AppChangedDTO | None


class SourceAppValues(InDTO):
    """What is left out stays as it is."""

    # A blank copied along is a wrong value to the service.
    model_config = ConfigDict(str_strip_whitespace=True)

    client_id: str | None = None
    secret: str | None = None
    signing_secret: str | None = None
    app_number: str | None = None
    app_name: str | None = None
    private_key: str | None = None


class HiddenWish(InDTO):
    hidden: bool


class UseRequestWish(InDTO):
    message: str | None = None


class UseRejection(InDTO):
    reason: str | None = None


class SourceWishWish(InDTO):
    model_config = ConfigDict(str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=80)
    message: str | None = None


class SourceCountsDTO(OutDTO):
    """What the last sync did, in documents, or in repositories for GitHub."""

    # New, or not as they were.
    changed: NonNegativeInt
    # None where the service does not count them.
    same: NonNegativeInt | None
    gone: NonNegativeInt | None
    # Left out as there is nothing to keep of them, and not read. In what the service lists.
    skipped: NonNegativeInt
    failed: NonNegativeInt


class SourceProgressDTO(OutDTO):
    """The numbers are of this phase alone, and None where it does not count."""

    phase: SyncPhase
    completed: int | None
    total: int | None


class SourceSyncDTO(OutDTO):
    state: Literal["never", "syncing", "ok", "partly"]
    last_at: datetime | None
    # Why the last sync did not bring everything, one of ``FailureReason`` in camelCase. Or
    # "readsOnly" for as long as its person may only read in the team: nothing comes then.
    reason: str | None
    # None before the first sync that counted.
    counts: SourceCountsDTO | None
    # None when it does not run.
    progress: SourceProgressDTO | None


class SourceScheduleDTO(OutDTO):
    # None when it syncs only by request.
    every_minutes: int | None = None
    paused: bool = False
    next_at: datetime | None = None
    # It goes with the usual schedule of the person. None where that never counts, as for an
    # account of a team or one that ended.
    as_usual: bool | None = None


class SourceEndDTO(OutDTO):
    at: datetime
    by: Literal["person", "service", "server"] | None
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


_ENDED_BY = {
    REVOKED_BY_OWNER: "person",
    REVOKED_BY_PROVIDER: "service",
    REVOKED_BY_SERVER: "server",
}


class UsualScheduleDTO(OutDTO):
    # None when they sync only by request.
    every_minutes: int | None


class SourceWishDTO(OutDTO):
    id: UUID
    name: str
    message: str | None
    asked_at: datetime
    # None for an own one.
    email: str | None


class SlackStateDTO(OutDTO):
    # What is said to the app in Slack arrives: the signing secret is there.
    hears: bool
    # The person has linked their Slack account.
    linked: bool


class SourcesDTO(OutDTO):
    services: list[SourceServiceDTO]
    sources: list[SourceDTO]
    # The caller's schedule for all accounts without one of their own. None when never set.
    usual: UsualScheduleDTO | None
    # For services cognee does not know: the caller's, for a server administrator everybody's.
    # The oldest first.
    wishes: list[SourceWishDTO]
    administers: bool
    # Whether the caller may write in the team they work in: connect and change accounts, too.
    may_write: bool


class UsualScheduleWish(InDTO):
    every_minutes: int | None = Field(
        description="Minutes between syncs, as in the sync policy; null syncs only by request."
    )
    timezone: str = Field(
        default="UTC",
        description="IANA name of the timezone of the slots, when there was no usual schedule.",
    )


class SourceScheduleWish(InDTO):
    every_minutes: int | None = Field(
        description="Minutes between syncs, as in the sync policy; null syncs only by request."
    )
    paused: bool = Field(description="While paused nothing is synced, by request neither.")
    timezone: str = Field(
        default="UTC",
        description="IANA name of the timezone of the slots, for a source without a schedule.",
    )
    as_usual: bool = Field(
        default=False,
        description="Give up the schedule of its own; everyMinutes is not looked at then.",
    )


def _counts(counts: dict[str, int]) -> SourceCountsDTO | None:
    if "changed" not in counts:
        return None
    return SourceCountsDTO(
        changed=counts["changed"],
        same=counts.get("same"),
        gone=counts.get("gone"),
        # Some services count what they did not have to read again as skipped.
        skipped=counts.get("skipped", 0) - counts.get("skipped_unchanged", 0),
        failed=counts.get("failed", 0),
    )


def _sync(credential: IntegrationCredential, held_back: bool) -> SourceSyncDTO:
    from cognee.modules.integrations.ingestion import sync_is_running

    counts = (credential.provider_metadata or {}).get("last_sync_counts") or {}
    state, reason = "never", None
    if credential.sync_status == "degraded":
        state, reason = "partly", failure_reason(counts)
    elif credential.sync_status is not None:
        state = "ok"
    if held_back:
        state, reason = "partly", "reads_only"
    run = get_active_progress(credential.id)
    if run or sync_is_running(credential.provider, credential.provider_account_id):
        state = "syncing"
    return SourceSyncDTO(
        state=state,
        last_at=as_utc(credential.last_synced_at),
        reason=to_camel(reason) if reason else None,
        counts=_counts(counts),
        progress=SourceProgressDTO(phase=run.phase, completed=run.completed, total=run.total)
        if run
        else None,
    )


async def _schedule(user: User, credential: IntegrationCredential) -> SourceScheduleDTO:
    of_team = credential.workspace_id is not None
    try:
        row, held_by = await get_caller_effective_sync_policy(
            user, owner_principal_id(credential), credential.id
        )
    except SyncPolicyNotFoundError:
        return SourceScheduleDTO(as_usual=None if of_team else True)
    paused = held_by is not None
    return SourceScheduleDTO(
        every_minutes=row.interval_minutes,
        paused=paused,
        next_at=None if paused else as_utc(row.next_due_at),
        as_usual=None if of_team else policy_level(row) == "default",
    )


async def _usual(user: User) -> IntegrationSyncPolicy | None:
    try:
        return await get_sync_policy(user, user.id)
    except SyncPolicyNotFoundError:
        return None


def _change_interval(
    row: IntegrationSyncPolicy | None, every_minutes: int | None, timezone: str
) -> SyncPolicy:
    """The policy with another interval. Its weekdays and timezone stay."""
    # A weekly policy has one day, which would make any other interval a weekly one.
    keeps_days = row is not None and (
        row.interval_minutes != WEEK_MINUTES or every_minutes == WEEK_MINUTES
    )
    try:
        return SyncPolicy(
            interval_minutes=every_minutes,
            weekdays=row.weekdays if keeps_days else ALL_WEEKDAYS,
            timezone=row.timezone if row is not None else timezone,
        )
    except ValidationError as error:
        messages = "; ".join(one["msg"] for one in error.errors())
        raise HTTPException(status_code=400, detail=messages) from None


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
        sync=_sync(
            credential, held_back=active and await is_limited_to_reading(user, user.tenant_id)
        ),
        has_parts=key is not None,
        chosen=None if chosen is None else len(chosen),
        schedule=await _schedule(user, credential) if active else SourceScheduleDTO(),
        ended=None
        if active
        else SourceEndDTO(
            at=as_utc(credential.revoked_at or credential.updated_at),
            by=_ENDED_BY.get(credential.revoked_by),
            data_deleted_after=as_utc(integration.data_deleted_after(credential)),
            data_deleted_at=as_utc(integration.data_deleted_at(credential)),
        ),
    )


def _mine(request: SourceRequest) -> UseRequestDTO:
    return UseRequestDTO(
        id=request.id,
        state=request.state,
        asked_at=as_utc(request.created_at),
        reason=request.reason,
    )


async def _list_accounts(user: User) -> list[tuple[User, IntegrationCredential]]:
    """The accounts the user looks after, each with whose it is, newest first.

    That is their own, and for a server administrator that of a team at an MCP server.
    """
    own, accounts = [], []
    for provider, integration in list_filling().items():
        holder = await integration.get_account_holder(user)
        if holder is user:
            own.append(provider)
        elif holder is not None:
            found = await list_credentials_of_user(holder.id, [provider])
            accounts += [(holder, credential) for credential in found]
    accounts += [(user, credential) for credential in await list_credentials_of_user(user.id, own)]
    return sorted(accounts, key=lambda one: one[1].created_at, reverse=True)


async def _all(user: User) -> SourcesDTO:
    integrations = list_services()
    administers = is_administrator(user)
    own = await list_own_requests(user)
    waiting = await list_waiting_requests() if administers else []
    accounts = await count_active_credentials() if administers else {}
    usual = await _usual(user)
    return SourcesDTO(
        services=sorted(
            (
                SourceServiceDTO(
                    id=key,
                    name=one.display_name,
                    on=on,
                    hidden=is_hidden(key),
                    mine=_mine(own[key]) if key in own and not on else None,
                    askers=[
                        UseAskerDTO(
                            id=request.id,
                            email=email,
                            message=request.message,
                            asked_at=as_utc(request.created_at),
                        )
                        for request, email in waiting
                        if request.service == key
                    ],
                    accounts=accounts.get(key, 0) if administers else None,
                )
                for key, one in integrations.items()
                for on in [one.is_ready()]
            ),
            key=lambda one: one.name,
        ),
        sources=[
            await _source(holder, credential)
            for holder, credential in await _list_accounts(user)
            if not await is_out_of_reach(user, credential.workspace_id)
        ],
        usual=UsualScheduleDTO(every_minutes=usual.interval_minutes) if usual else None,
        wishes=[
            SourceWishDTO(
                id=wish.id,
                name=wish.name,
                message=wish.message,
                asked_at=as_utc(wish.created_at),
                email=email,
            )
            for wish, email in await list_wishes(user)
        ],
        administers=administers,
        may_write=await may_write_in_team(user),
    )


def get_sources_router() -> APIRouter:
    router = APIRouter()

    @router.get("/sources")
    async def list_sources(user: User = Depends(get_authenticated_user)) -> SourcesDTO:
        """Every service that can fill a dataset, on or not, and the caller's accounts.

        Accounts whose connection ended are there too, with who ended it and what becomes of
        their data. No token material is in the answer.
        """
        return await _all(user)

    @router.get("/sources/slack")
    async def get_slack(user: User = Depends(get_authenticated_user)) -> SlackStateDTO:
        """Whether talking to cognee in Slack works here, and for the caller. 404 when the server
        does not use Slack.

        A person links their Slack account with POST /api/v1/integrations/slack_member/authorize
        and ends that with DELETE /api/v1/integrations/slack_member/connection.
        """
        if not supported_integrations["slack"].is_ready():
            raise HTTPException(status_code=404, detail="This server does not use Slack")
        link = await get_active_credential_for_user(user.id, MEMBER_LINK_PROVIDER)
        return SlackStateDTO(hears=bool(slack_settings.signing_secret), linked=link is not None)

    @router.put("/sources/usual")
    async def set_usual(
        wish: UsualScheduleWish, user: User = Depends(get_authenticated_user)
    ) -> SourcesDTO:
        """Set how often the caller's accounts sync that have no schedule of their own.

        It is the caller's default sync policy. Its weekdays, timezone and pause stay.

        ## Request Parameters
        - **everyMinutes** (int | null): An interval of the sync policy (any other value
          returns 400), or null to sync only by request.
        - **timezone** (str): IANA timezone name when there was no usual schedule.
          Defaults to 'UTC'.
        """
        policy = _change_interval(await _usual(user), wish.every_minutes, wish.timezone)
        await save_sync_policy(user, user.id, policy)
        return await _all(user)

    @router.post("/sources/wishes")
    async def make(wish: SourceWishWish, user: User = Depends(get_web_user)) -> SourcesDTO:
        """Tell the server administrators which service is missing, by a name of up to 80 letters."""
        await make_wish(wish.name, wish.message, user)
        return await _all(user)

    @router.delete("/sources/wishes/{wish_id}")
    async def end(wish_id: UUID, user: User = Depends(get_web_user)) -> SourcesDTO:
        """Take back an own wish, or as a server administrator put away one that was read."""
        await end_wish(wish_id, user)
        return await _all(user)

    @router.get("/sources/services/{service}/app")
    async def get_app(service: str, user: User = Depends(get_web_user)) -> SourceAppDTO:
        """The app this server has at a service, for its administrators. A secret is only said
        to be set."""
        app = await describe_app(service, user)
        fields = [{**one, "id": to_camel(one["id"])} for one in app["fields"]]
        return SourceAppDTO.model_validate({**app, "fields": fields})

    @router.put("/sources/services/{service}/app")
    async def change_app(
        service: str, values: SourceAppValues, user: User = Depends(get_web_user)
    ) -> SourcesDTO:
        """Switch a service on for everybody, or change its app. What is left out stays.

        The service is asked first and only what it takes is saved. Slack's signing secret can be
        left out, and cannot be asked about. A refused change is a 409
        with the reason in `code`: `wrong_client`, `wrong_secret`, `wrong_values` (the service
        does not say which), `wrong_key` (GitHub: number, name and key are not of one app),
        `wrong_address`, `no_answer`, `no_address`, `cannot_keep` or `incomplete`.
        """
        await save_app(service, values.model_dump(exclude_none=True), user)
        return await _all(user)

    @router.delete("/sources/services/{service}/app")
    async def end_app(service: str, user: User = Depends(get_web_user)) -> SourcesDTO:
        """Switch a service off: forget its app and end the accounts of everybody.

        What the accounts brought in stays. Services of the same app are switched off with it.
        """
        await stop_app(service, user)
        return await _all(user)

    @router.put("/sources/services/{service}/hidden")
    async def hide(
        service: str, wish: HiddenWish, user: User = Depends(get_web_user)
    ) -> SourcesDTO:
        """Take a service off the data sources page for everybody, or put it back.

        Accounts that are connected go on, and requests that wait stay. They are answered when
        the service is on and shown.
        """
        await set_hidden(service, wish.hidden, user)
        return await _all(user)

    @router.post("/sources/services/{service}/requests")
    async def ask(
        service: str, wish: UseRequestWish, user: User = Depends(get_web_user)
    ) -> SourcesDTO:
        """Ask the server administrators to switch a service on."""
        await ask_for_service(service, wish.message, user)
        return await _all(user)

    @router.delete("/sources/requests/{request_id}")
    async def forget(request_id: UUID, user: User = Depends(get_web_user)) -> SourcesDTO:
        """Take back an own request that waits, or put away one that was rejected."""
        await forget_request(request_id, user)
        return await _all(user)

    @router.post("/sources/requests/{request_id}/reject")
    async def reject(
        request_id: UUID, answer: UseRejection, user: User = Depends(get_web_user)
    ) -> SourcesDTO:
        """Reject a request for a service, for server administrators."""
        await reject_request(request_id, answer.reason, user)
        return await _all(user)

    @router.put("/sources/{source_id}/schedule")
    async def schedule_source(
        source_id: UUID,
        wish: SourceScheduleWish,
        user: User = Depends(get_authenticated_user),
    ) -> SourcesDTO:
        """Set how often one connected account syncs, and whether it is paused.

        The account gets a sync policy of its own, which overrides the caller's default. Its
        weekdays and timezone stay those it followed before. With `asUsual` it gives that up and
        goes with the caller's default again.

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
        - **asUsual** (bool): Give up its own schedule; `everyMinutes` is not looked at. An
          account of a team, and `paused` with it, which takes a schedule of its own, return 400.
        """
        found = await _list_accounts(user)
        holder, credential = next((one for one in found if one[1].id == source_id), (None, None))
        if credential is None or credential.status != STATUS_ACTIVE:
            raise HTTPException(status_code=404, detail="Not a connected account")
        # That of a team, which an administrator looks after, takes write access there, too.
        await require_more_than_reading(user, credential.workspace_id)
        owner = owner_principal_id(credential)
        if wish.as_usual:
            if credential.workspace_id is not None or wish.paused:
                raise HTTPException(status_code=400, detail="This takes a schedule of its own")
            try:
                await delete_sync_policy(holder, owner, credential.id)
            except SyncPolicyNotFoundError:
                pass  # It had none.
            return await _all(user)
        try:
            row, _ = await get_caller_effective_sync_policy(holder, owner, credential.id)
        except SyncPolicyNotFoundError:
            row = None
        if (
            row is None
            or policy_level(row) == "default"
            or row.interval_minutes != wish.every_minutes
        ):
            policy = _change_interval(row, wish.every_minutes, wish.timezone)
            await save_sync_policy(holder, owner, policy, credential.id)
        change = pause_sync_policy if wish.paused else resume_sync_policy
        await change(holder, owner, credential.id)
        if not wish.paused:
            _, held_by = await get_caller_effective_sync_policy(holder, owner, credential.id)
            if held_by is not None:
                raise SyncPausedError(held_by)
        return await _all(user)

    return router
