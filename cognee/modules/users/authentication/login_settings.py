"""How people get into this server, as its administrators set it in the web UI.

A saved value wins over its environment variable; what was never saved still comes from there.
Everything is read with each login, so a change counts at once.
"""

import asyncio
import base64
import binascii
from datetime import datetime, timezone
from typing import Any, Literal
from urllib.parse import parse_qs, urlparse

import aiohttp
from fastapi import status
from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, select

from cognee.exceptions import CogneeValidationError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.users.approval.administrators import (
    are_administrators,
    require_administrator,
)
from cognee.modules.users.approval.config import account_approval_enabled
from cognee.modules.users.models import User
from cognee.modules.users.server_settings import (
    SettingEvent,
    change_server_setting,
    read_server_setting,
)

from .provider_login import (
    GITHUB,
    GOOGLE,
    LOGIN_SETTING,
    PROVIDERS,
    TIMEOUT,
    LoginClient,
    ProviderLoginConfig,
    build_provider_login_config,
    get_authorization_url,
    is_allowed,
    is_organization_name,
    new_transaction,
    parse_allowed_emails,
    read_allowed_emails,
    read_variable,
)

ProviderKey = Literal["google", "github"]
CheckResult = Literal["works", "wrong_client", "wrong_secret", "wrong_address", "no_answer"]

_CONSOLES = {
    GOOGLE.key: "https://console.cloud.google.com/apis/credentials",
    GITHUB.key: "https://github.com/settings/developers",
}


class LoginSettingsError(CogneeValidationError):
    """Settings that cannot be. ``error_code`` says why."""

    def __init__(self, problem: str, message: str):
        self.error_code = problem
        super().__init__(
            message=message,
            name="LoginSettingsError",
            status_code=status.HTTP_409_CONFLICT,
        )


class ProviderChange(BaseModel):
    """What is None stays as it is."""

    # A blank copied along is a wrong client to the provider.
    model_config = ConfigDict(str_strip_whitespace=True)

    on: bool | None = None
    client_id: str | None = None
    secret: str | None = None
    # Empty for no limit.
    organization: str | None = None


def reads_sign_up(stored: dict[str, Any]) -> bool:
    """Whether people may make an account with an address and a password."""
    if "sign_up" in stored:
        return stored["sign_up"]["on"]
    value = read_variable("LOGIN_EMAIL_SIGN_UP").lower()
    if value not in ("", "true", "false"):
        raise ValueError(f"LOGIN_EMAIL_SIGN_UP takes true or false, got {value!r}")
    return value == "true"


async def _mail_works() -> bool:
    from cognee.modules.notifications.mail import get_mail_server

    return await get_mail_server() is not None


async def sign_up_is_open() -> bool:
    """Not without a mail server: nobody could confirm an address."""
    stored, _ = await read_server_setting(LOGIN_SETTING)
    return reads_sign_up(stored) and await _mail_works()


async def sign_up_is_decided() -> bool:
    """Whether an administrator or the environment opened or closed it."""
    stored, _ = await read_server_setting(LOGIN_SETTING)
    return "sign_up" in stored or bool(read_variable("LOGIN_EMAIL_SIGN_UP"))


async def addresses_are_confirmed() -> bool:
    """Whether every account here has an address that was shown to be its owner's.

    With ACCOUNT_APPROVAL, as an account could wait for approval under a colleague's address,
    and once somebody decided about sign-up. What takes any address is then closed.
    """
    return account_approval_enabled() or await sign_up_is_decided()


async def is_address_allowed(email: str) -> bool:
    stored, _ = await read_server_setting(LOGIN_SETTING)
    return is_allowed(email, read_allowed_emails(stored))


def _sourced(saved: Any, variable: str, from_environment: Any) -> dict[str, Any]:
    if saved is not None:
        source, value = "saved", saved
    else:
        source, value = "environment" if read_variable(variable) else "none", from_environment
    return {"value": value, "source": source, "variable": variable}


def _changed(saved: dict[str, Any]) -> dict[str, Any] | None:
    return {"by_email": saved["changed_by"], "at": saved["changed_at"]} if saved else None


def _has_password():
    """Accounts of people that can sign in with one."""
    from cognee.modules.users.methods.create_user import NO_PASSWORD_SENTINEL

    return (
        User.hashed_password != NO_PASSWORD_SENTINEL,
        User.is_active.is_(True),
        User.parent_user_id.is_(None),
        User.kind.is_(None),
    )


async def describe_login_settings(requester: User) -> dict[str, Any]:
    """Everything, without the secrets.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
    """
    await require_administrator(requester)
    stored, _ = await read_server_setting(LOGIN_SETTING)
    config = build_provider_login_config(stored)
    async with get_relational_engine().get_async_session() as session:
        password_accounts = await session.scalar(
            select(func.count()).select_from(User).where(*_has_password())
        )
    providers = []
    for provider in PROVIDERS:
        saved = stored.get(provider.key, {})
        prefix = f"LOGIN_{provider.key.upper()}"
        secret = _sourced(
            saved.get("secret"),
            f"{prefix}_CLIENT_SECRET",
            read_variable(f"{prefix}_CLIENT_SECRET"),
        )
        providers.append(
            {
                "id": provider.key,
                "name": provider.name,
                "on": config is not None and provider.key in config.clients,
                "client_id": _sourced(
                    saved.get("client_id"),
                    f"{prefix}_CLIENT_ID",
                    read_variable(f"{prefix}_CLIENT_ID"),
                ),
                "secret": {
                    "is_set": bool(secret["value"]),
                    "source": secret["source"],
                    "variable": secret["variable"],
                },
                "organization": (
                    _sourced(
                        saved.get("organization"),
                        "LOGIN_GITHUB_ORGANIZATION",
                        read_variable("LOGIN_GITHUB_ORGANIZATION"),
                    )
                    if provider is GITHUB
                    else None
                ),
                "console_href": _CONSOLES[provider.key],
                "changed": _changed(saved),
            }
        )
    saved_sign_up, saved_allowed = stored.get("sign_up", {}), stored.get("allowed", {})
    allowed = saved_allowed.get("addresses")
    return {
        "callback": read_variable("LOGIN_REDIRECT_URI"),
        "providers": providers,
        "email": {
            "sign_up": _sourced(
                saved_sign_up.get("on"), "LOGIN_EMAIL_SIGN_UP", reads_sign_up(stored)
            ),
            "mail_works": await _mail_works(),
            "password_accounts": password_accounts,
            "changed": _changed(saved_sign_up),
        },
        "allowed": _sourced(allowed, "LOGIN_ALLOWED_EMAILS", sorted(read_allowed_emails(stored))),
        "needs_approval": account_approval_enabled(),
    }


def _build(stored: dict[str, Any]) -> ProviderLoginConfig | None:
    try:
        return build_provider_login_config(stored)
    except ValueError as error:
        raise LoginSettingsError("incomplete", str(error)) from error


async def _require_way_in(stored: dict[str, Any]) -> None:
    """Some administrator can still sign in, or nobody could undo the change."""
    config = _build(stored)
    async with get_relational_engine().get_async_session() as session:
        with_password = await session.scalar(
            select(User.id).where(are_administrators(), *_has_password()).limit(1)
        )
        if with_password is not None:
            return
        emails = (await session.scalars(select(User.email).where(are_administrators()))).all()
    # Where nobody signs in at all there is no way to lose.
    if emails and (config is None or not any(config.may_allow(email) for email in emails)):
        raise LoginSettingsError("last_way", "No administrator could sign in any more.")


async def _save(key: str, value: dict[str, Any] | None, requester: User) -> None:
    """Replace one part, or forget it."""
    entry = (
        None
        if value is None
        else {
            **value,
            "changed_by": requester.email,
            "changed_at": datetime.now(timezone.utc).isoformat(),
        }
    )

    def change(stored: dict[str, Any]) -> dict[str, Any]:
        rest = {name: part for name, part in stored.items() if name != key}
        return rest if entry is None else {**rest, key: entry}

    stored, _ = await read_server_setting(LOGIN_SETTING)
    await _require_way_in(change(stored))
    await change_server_setting(LOGIN_SETTING, change, SettingEvent("login_changed", requester))


def _merge(saved: dict[str, Any], change: ProviderChange) -> dict[str, Any]:
    from cognee.modules.notifications.secret_box import lock

    given = change.model_dump(exclude_none=True, exclude={"secret"})
    organization = given.get("organization")
    if organization and not is_organization_name(organization):
        raise LoginSettingsError(
            "organization", "Write the name in the organization's address: github.com/NAME."
        )
    if change.secret:
        given["secret"] = lock(change.secret)
    return {**saved, **given}


async def save_provider(key: ProviderKey, change: ProviderChange, requester: User) -> None:
    """
    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        LoginSettingsError: If no administrator could sign in, or something is missing.
        CogneeConfigurationError: If the server has no key to encrypt the secret with.
    """
    await require_administrator(requester)
    stored, _ = await read_server_setting(LOGIN_SETTING)
    value = _merge(stored.get(key, {}), change)
    if value.get("on"):
        config = _build({**stored, key: value})
        if config is None or key not in config.clients:
            raise LoginSettingsError("incomplete", "A client ID and a secret are needed.")
    await _save(key, value, requester)


async def forget_provider(key: ProviderKey, requester: User) -> None:
    """The environment counts again. Raises as ``save_provider``."""
    await require_administrator(requester)
    await _save(key, None, requester)


async def save_sign_up(on: bool, requester: User) -> None:
    """Raises as ``save_provider``, and LoginSettingsError without a mail server."""
    await require_administrator(requester)
    if on and not await _mail_works():
        raise LoginSettingsError("no_mail", "This server cannot send mail.")
    await _save("sign_up", {"on": on}, requester)


async def save_allowed_emails(entries: list[str], requester: User) -> None:
    """Raises as ``save_provider``, and LoginSettingsError for what is no address or domain."""
    await require_administrator(requester)
    try:
        addresses = sorted(parse_allowed_emails(entries))
    except ValueError as error:
        raise LoginSettingsError("not_an_address", str(error)) from error
    await _save("allowed", {"addresses": addresses}, requester)


def _refusal_of_google(location: str) -> str:
    """What the page says that Google sends a browser with a wrong request to."""
    encoded = parse_qs(urlparse(location).query).get("authError", [""])[0]
    try:
        return base64.urlsafe_b64decode(encoded + "=" * (-len(encoded) % 4)).decode(
            errors="replace"
        )
    except binascii.Error:
        return ""


async def _ask_provider(config: ProviderLoginConfig, client: LoginClient) -> CheckResult:
    """Offer a code that does not exist: how it is refused tells what else is wrong."""
    transaction = new_transaction(client)
    async with aiohttp.ClientSession(
        timeout=TIMEOUT, headers={"Accept": "application/json"}
    ) as session:
        async with session.post(
            client.provider.token_url,
            allow_redirects=False,
            data={
                "grant_type": "authorization_code",
                "code": "cognee-checks-the-settings",
                "redirect_uri": config.redirect_uri,
                "code_verifier": transaction.code_verifier,
                "client_id": client.client_id,
                "client_secret": client.client_secret,
            },
        ) as response:
            if response.status >= 500:
                return "no_answer"
            # GitHub has no page for a client it does not know.
            if client.provider is GITHUB and response.status == 404:
                return "wrong_client"
            answer = await response.json(content_type=None)
        error, about = answer.get("error"), answer.get("error_description", "")
        if error == "redirect_uri_mismatch":
            return "wrong_address"
        if client.provider is GITHUB:
            return {
                "bad_verification_code": "works",
                "incorrect_client_credentials": "wrong_secret",
            }.get(error, "no_answer")
        if error == "invalid_client":
            return "wrong_client" if "not found" in about else "wrong_secret"
        if error != "invalid_grant":
            return "no_answer"
        # Google looks at the address only where a browser starts a login.
        async with session.get(
            get_authorization_url(config, client, transaction), allow_redirects=False
        ) as response:
            refused = _refusal_of_google(response.headers.get("Location", ""))
        return "wrong_address" if "redirect_uri_mismatch" in refused else "works"


async def check_provider(key: ProviderKey, change: ProviderChange, requester: User) -> CheckResult:
    """Ask the provider whether it takes these values. They are not saved.

    Raises:
        PermissionDeniedError: If the requester is no server administrator.
        LoginSettingsError: If something is missing.
    """
    await require_administrator(requester)
    stored, _ = await read_server_setting(LOGIN_SETTING)
    # The secret is not kept, so it needs no encryption here.
    value = _merge(stored.get(key, {}), change.model_copy(update={"secret": None, "on": True}))
    config = _build(
        {**stored, key: {**value, **({"secret": change.secret} if change.secret else {})}}
    )
    if config is None or key not in config.clients:
        raise LoginSettingsError("incomplete", "A client ID and a secret are needed.")
    try:
        return await _ask_provider(config, config.clients[key])
    except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
        return "no_answer"
