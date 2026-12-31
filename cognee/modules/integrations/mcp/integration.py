"""The MCP servers in use as integrations, so that their accounts sync like those of a service."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Any
from uuid import UUID

from sqlalchemy import select, update

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.integrations.base import (
    IntegrationSettings,
    OAuthInstallation,
    OAuthIntegration,
    refuse_parent,
)
from cognee.modules.integrations.credentials import (
    STATUS_ACTIVE,
    decrypt_token_payload,
    get_credential_by_account,
    revoke_credential_if_current,
)
from cognee.modules.integrations.models.IntegrationCredential import IntegrationCredential
from cognee.modules.integrations.models.McpSource import McpSource
from cognee.modules.integrations.registry import supported_integrations, use_integration
from cognee.modules.users.approval.administrators import is_administrator
from cognee.modules.users.approval.history import Action, record_event
from cognee.modules.users.authentication.provider_login import read_variable
from cognee.modules.users.models import User

from .errors import McpSourceError, SignInEndedError
from .link import Account, BrowserAccount, KeyAccount, McpLink, NoAccount
from .reading import list_parts
from .wish import McpWish

SELECTION_KEY = "selected_parts"


def to_account(payload: dict[str, Any]) -> Account:
    """``payload`` is what a credential keeps: a "login", a "key" or nothing."""
    if "login" in payload:
        return BrowserAccount(payload["login"])
    return KeyAccount(payload["key"]) if "key" in payload else NoAccount()


async def record_source_event(action: Action, name: str, user: User) -> None:
    async with get_relational_engine().get_async_session() as session:
        record_event(session, action, actor=user, details={"subject": name})
        await session.commit()


async def _note_trouble(source_id: UUID, trouble: str | None) -> None:
    async with get_relational_engine().get_async_session() as session:
        await session.execute(
            update(McpSource)
            .where(McpSource.id == source_id, McpSource.trouble.is_distinct_from(trouble))
            .values(trouble=trouble)
        )
        await session.commit()


class McpIntegration(OAuthIntegration):
    settings_cls = IntegrationSettings
    has_own_app = False

    def __init__(self, source: McpSource):
        self.source_id = source.id
        self.wish = McpWish.model_validate(source.wish)
        self.is_on = source.state == "on"
        self.provider = str(source.id)
        self.display_name = self.wish.name
        bring = self.wish.bring
        self.fills_dataset = bring is not None
        # Nothing comes until somebody chose: to analyze a whole service costs a lot.
        self.resource_selection_key = SELECTION_KEY if bring and bring.pick else None

    def is_ready(self) -> bool:
        return self.is_on

    # An account is connected by ``accounts.py``.
    def authorize_url(self, state: str) -> str:
        raise RuntimeError("An MCP server has a sign-in of its own")

    async def exchange_code(self, code: str) -> dict[str, Any]:
        raise RuntimeError("An MCP server has a sign-in of its own")

    def parse_installation(self, token_response: dict[str, Any]) -> OAuthInstallation:
        raise RuntimeError("An MCP server has a sign-in of its own")

    def frontend_base_url(self) -> str:
        return read_variable("LOGIN_UI_URL")

    def is_used_by(self, user: User) -> bool:
        """The source of a team is there for who works in that team now, and for nobody else."""
        return self.wish.whose == "each" or self.wish.team_id == str(user.tenant_id)

    def get_account_id(self, user: User) -> str:
        """Under which ``provider_account_id`` the account is that ``user`` works with."""
        return self.wish.team_id if self.wish.whose == "team" else str(user.id)

    async def get_credential(self, user: User) -> IntegrationCredential | None:
        """The account that ``user`` works with here, an ended one too."""
        return await get_credential_by_account(self.provider, self.get_account_id(user))

    async def get_account_holder(self, user: User) -> User | None:
        from cognee.modules.integrations.ingestion import get_owner

        if self.wish.whose == "each":
            return user
        credential = await self.get_credential(user)
        if credential is None or not is_administrator(user):
            return None
        return await get_owner(credential)

    async def on_disconnected(self, user: User) -> None:
        await record_source_event("mcp_source_disconnected", self.wish.name, user)

    def dataset_name(self, credential: IntegrationCredential) -> str | None:
        return (credential.provider_metadata or {}).get("dataset_name")

    async def list_resources(
        self, credential: IntegrationCredential, *, parent: str | None = None
    ) -> list[dict[str, Any]]:
        refuse_parent(self.display_name, parent)
        async with self.open_account(credential) as link:
            return await list_parts(link, self.wish.bring)

    async def sync_now(self, credential: IntegrationCredential) -> None:
        from .sync import sync_mcp_source

        if self.is_on and self.fills_dataset:
            await sync_mcp_source(self, credential)

    async def revoke_remote(self, credential: IntegrationCredential) -> None:
        payload = decrypt_token_payload(credential)
        if "login" in payload:
            from .login import Login, end_login

            await end_login(Login(**payload["login"]))

    @asynccontextmanager
    async def open_account(self, credential: IntegrationCredential) -> AsyncIterator[McpLink]:
        """Call the tools with an account. What stands in the way is noted for the administrators.

        Raises:
            McpSourceError: If the server does not answer, or takes the account no more. Then the
                account has ended.
        """
        account = to_account(decrypt_token_payload(credential))
        link = McpLink(self.wish.address, account)
        try:
            async with link:
                names = {tool["name"] for tool in await link.list_tools()}
                used = set(self.wish.tools)
                if self.wish.bring:
                    used |= self.wish.bring.tools()
                await _note_trouble(self.source_id, None if used <= names else "toolsGone")
                yield link
        except SignInEndedError:
            await revoke_credential_if_current(credential)
            raise
        except McpSourceError as error:
            if error.error_code == "no_answer":
                await _note_trouble(self.source_id, "noAnswer")
            raise


def get_mcp_integration(source_id: UUID | str) -> McpIntegration | None:
    found = supported_integrations.get(str(source_id))
    return found if isinstance(found, McpIntegration) else None


def list_mcp_integrations() -> list[McpIntegration]:
    return [one for one in supported_integrations.values() if isinstance(one, McpIntegration)]


def is_connected(credential: IntegrationCredential | None) -> bool:
    return credential is not None and credential.status == STATUS_ACTIVE


async def load_mcp_sources() -> None:
    """Make those in use, or switched off, known to this process."""
    from cognee.modules.integrations.ingestion import add_mcp_provider

    async with get_relational_engine().get_async_session() as session:
        rows = list(await session.scalars(select(McpSource).where(McpSource.state != "draft")))
    kept = {str(row.id) for row in rows}
    for one in list_mcp_integrations():
        if one.provider not in kept:
            del supported_integrations[one.provider]
    for row in rows:
        add_mcp_provider(str(row.id))
        use_integration(McpIntegration(row))
