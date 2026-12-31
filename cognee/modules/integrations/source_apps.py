"""The app this server has at each service, as its administrators set it in the web UI.

An app that was saved or stopped here wins over the environment; one that never was still comes
from there. The values are put into the settings object the provider reads (``load_source_apps``),
at startup, before each request of the integrations and before each round of the syncs, so that
a change counts at once in every process. How people ask for a service is in ``source_requests``.
"""

import asyncio
from datetime import datetime, timezone
from typing import Any

from cryptography.exceptions import InvalidTag
from fastapi import status

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.modules.integrations.app_checks import check_app
from cognee.modules.integrations.base import OAuthIntegration
from cognee.modules.integrations.credentials import revoke_credentials_of_providers
from cognee.modules.integrations.crypto import has_credentials_key
from cognee.modules.integrations.registry import supported_integrations
from cognee.modules.users.approval.administrators import require_administrator
from cognee.modules.users.authentication.provider_login import read_variable
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import (
    SettingEvent,
    change_server_setting,
    read_server_setting,
)
from cognee.shared.logging_utils import get_logger

logger = get_logger("source_apps")

SOURCE_APPS_SETTING = "source_apps"
_LOGIN_CALLBACK = "/api/v1/auth/provider-callback"

# What a value is called here, and in the settings of a provider.
_FIELDS = {
    "client_id": "client_id",
    "secret": "client_secret",
    "signing_secret": "signing_secret",
    "app_number": "app_id",
    "app_name": "app_slug",
    "private_key": "app_private_key",
}
SECRETS = frozenset({"secret", "signing_secret", "private_key"})
# A service is on without them. Slack's says that a message to the app comes from Slack.
_OPTIONAL = frozenset({"signing_secret"})

# Where an app is made.
_CONSOLES = {
    "dropbox": "https://www.dropbox.com/developers/apps",
    "github": "https://github.com/settings/apps",
    "google": "https://console.cloud.google.com/apis/credentials",
    "linear": "https://linear.app/settings/api",
    "notion": "https://www.notion.so/profile/integrations",
    "slack": "https://api.slack.com/apps",
}


class SourceAppError(CogneeValidationError):
    """An app that cannot be saved. ``error_code`` says why."""

    def __init__(self, problem: str, message: str):
        self.error_code = problem
        super().__init__(
            message=message, name="SourceAppError", status_code=status.HTTP_409_CONFLICT
        )


def list_filling() -> dict[str, OAuthIntegration]:
    """All that can fill a dataset, by provider: the services, and the MCP servers in use."""
    return {
        key: one
        for key, one in supported_integrations.items()
        if one.fills_dataset and (one.has_own_app or one.is_ready())
    }


def list_services() -> dict[str, OAuthIntegration]:
    """The services that can fill a dataset, by provider."""
    return {key: one for key, one in list_filling().items() if one.has_own_app}


def get_service(service: str) -> OAuthIntegration:
    """Raises EntityNotFoundError for one without an app that could be set here."""
    integration = list_services().get(service)
    if integration is None or integration.app_key not in _CONSOLES:
        raise EntityNotFoundError(message="There is no such service.")
    return integration


def _users_of(app: str) -> list[OAuthIntegration]:
    return [one for one in supported_integrations.values() if one.app_key == app]


def list_services_of_app(app: str) -> dict[str, str]:
    """The names of the services an app is for, by provider."""
    return {key: one.display_name for key, one in list_services().items() if one.app_key == app}


def _fields_of(integration: OAuthIntegration) -> list[str]:
    return [
        name
        for name, attribute in _FIELDS.items()
        if attribute in integration.required_settings
        or (name in _OPTIONAL and attribute in integration.settings_cls.model_fields)
    ]


def get_api_address() -> str | None:
    """Where a service reaches this server. None when the server does not know its address."""
    callback = read_variable("LOGIN_REDIRECT_URI")
    if not callback.endswith(_LOGIN_CALLBACK) or not read_variable("LOGIN_UI_URL"):
        return None
    return callback.removesuffix(_LOGIN_CALLBACK)


def _return_address(integration: OAuthIntegration) -> str | None:
    """Where the service sends people back to. None when the server does not know its address."""
    base = get_api_address()
    return f"{base}/api/v1/integrations/{integration.provider}/callback" if base else None


def _return_addresses(app: str) -> list[str]:
    return [address for one in _users_of(app) if (address := _return_address(one))]


def _read_values(integration: OAuthIntegration) -> dict[str, str]:
    """Those that are set, wherever they come from."""
    values = {
        name: getattr(integration.settings, _FIELDS[name]) for name in _fields_of(integration)
    }
    return {name: value for name, value in values.items() if value}


def _unlock(app: str, saved: dict[str, Any]) -> dict[str, str]:
    from cognee.modules.notifications.secret_box import unlock

    try:
        return {name: unlock(saved[name]) or "" for name in SECRETS if name in saved}
    except (InvalidTag, RuntimeError, ValueError):
        # The key was lost or changed. That must not close the other services as well.
        logger.exception("The saved secret of the %s app cannot be decrypted", app)
        return dict.fromkeys(SECRETS & saved.keys(), "")


def _apply(app: str, saved: dict[str, Any]) -> None:
    values = {**saved, **_unlock(app, saved)} if saved["on"] else {}
    # An app that was saved before a value could be: that one still comes from the environment.
    unknown = _OPTIONAL - saved.keys() if saved["on"] else frozenset()
    for integration in _users_of(app):
        settings = integration.settings
        for name in _fields_of(integration):
            if name not in unknown:
                setattr(settings, _FIELDS[name], values.get(name) or "")
        # Those the page shows, which are the ones registered in an app that was saved here.
        address = _return_address(integration) or ""
        is_member_link = app == "slack" and not integration.fills_dataset
        setattr(settings, "member_redirect_uri" if is_member_link else "redirect_uri", address)
        settings.frontend_base_url = read_variable("LOGIN_UI_URL")


async def load_source_apps() -> None:
    """Put what was saved into the settings the providers read, and add the MCP servers."""
    from cognee.modules.integrations.hidden_services import load_hidden_services
    from cognee.modules.integrations.mcp.integration import load_mcp_sources

    await load_mcp_sources()
    await load_hidden_services()
    stored, _ = await read_server_setting(SOURCE_APPS_SETTING)
    for app, saved in stored.items():
        _apply(app, saved)


async def describe_app(service: str, requester: User) -> dict[str, Any]:
    """The app of a service, without its secrets.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        EntityNotFoundError: If there is no such service.
    """
    from cognee.modules.integrations.slack.app_manifest import write_manifest

    await require_administrator(requester)
    integration = get_service(service)
    app = integration.app_key
    stored, _ = await read_server_setting(SOURCE_APPS_SETTING)
    saved, values, address = stored.get(app), _read_values(integration), get_api_address()
    return {
        "return_addresses": _return_addresses(app),
        "console_href": _CONSOLES[app],
        "shared_with": [
            {"id": key, "name": name}
            for key, name in list_services_of_app(app).items()
            if key != service
        ],
        "fields": [
            {
                "id": name,
                "value": None if name in SECRETS else values.get(name),
                "is_set": name in values,
            }
            for name in _fields_of(integration)
        ],
        "manifest": write_manifest(address) if app == "slack" and address else None,
        "changed": {"by_email": saved["changed_by"], "at": saved["changed_at"]} if saved else None,
    }


async def _save(app: str, value: dict[str, Any], action: str, requester: User) -> None:
    entry = {
        **value,
        "changed_by": requester.email,
        "changed_at": datetime.now(timezone.utc).isoformat(),
    }
    names = ", ".join(sorted(list_services_of_app(app).values()))
    await change_server_setting(
        SOURCE_APPS_SETTING,
        lambda stored: {**stored, app: entry},
        SettingEvent(action, requester, subject=names, part=app),
    )


async def save_app(service: str, given: dict[str, str], requester: User) -> None:
    """Switch a service on, or change its app. What is left out stays.

    The service is asked first, and only what it takes is saved. Everybody who waits for a
    service of this app is answered, for a hidden one once it is shown.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        EntityNotFoundError: If there is no such service.
        SourceAppError: If something is missing or wrong, or the server cannot keep a secret.
    """
    from cognee.modules.integrations.hidden_services import is_hidden
    from cognee.modules.integrations.source_requests import accept_requests
    from cognee.modules.notifications.secret_box import lock

    await require_administrator(requester)
    integration = get_service(service)
    app, addresses = integration.app_key, _return_addresses(integration.app_key)
    if not addresses:
        raise SourceAppError(
            "no_address", "The server does not know its address: set LOGIN_REDIRECT_URI."
        )
    if not has_credentials_key():
        raise SourceAppError(
            "cannot_keep", "The server cannot keep a secret: set INTEGRATION_CREDENTIALS_KEYS."
        )
    values = {**_read_values(integration), **{name: one for name, one in given.items() if one}}
    names = _fields_of(integration)
    if any(name not in values for name in names if name not in _OPTIONAL):
        raise SourceAppError("incomplete", "A value is missing.")
    values = {name: values[name] for name in names if name in values}
    problem = await check_app(app, values, addresses)
    if problem:
        raise SourceAppError(problem, "The service does not take these values.")
    # One that is not set is saved as such, so that the environment does not count for it.
    kept = {name: None for name in names if name not in values} | {
        name: lock(one) if name in SECRETS else one for name, one in values.items()
    }
    await _save(app, {"on": True, **kept}, "source_app_changed", requester)
    await load_source_apps()
    shown = [one for one in list_services_of_app(app) if not is_hidden(one)]
    await accept_requests(shown, requester)


async def _tell_service(credential) -> None:
    integration = supported_integrations[credential.provider]
    try:
        await integration.revoke_remote(credential)
    except Exception:  # The connection is over here whatever the service answers.
        logger.exception("Could not end a %s connection at the service", credential.provider)


async def stop_app(service: str, requester: User) -> None:
    """Forget the values, and end the accounts of everybody. What they brought in stays.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        EntityNotFoundError: If there is no such service.
    """
    await require_administrator(requester)
    app = get_service(service).app_key
    # An entry of its own: without one the environment would count again.
    await _save(app, {"on": False}, "source_app_stopped", requester)
    ended = await revoke_credentials_of_providers([one.provider for one in _users_of(app)])
    # Before the values go: some services want to know which app asks.
    await asyncio.gather(*(_tell_service(credential) for credential in ended))
    await load_source_apps()
