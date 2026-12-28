"""Asks a service whether it takes the values of an app, before they are saved.

Each is offered a code or token that does not exist: how it refuses tells what else is wrong.
No service tells more than its answer here says; where it does not say which value is wrong,
the problem is ``wrong_values``.
"""

import asyncio
from collections.abc import Awaitable, Callable
from typing import Any, Literal

import aiohttp

from cognee.modules.integrations.outbound import client_session

Problem = Literal[
    "wrong_client", "wrong_secret", "wrong_values", "wrong_key", "wrong_address", "no_answer"
]
Values = dict[str, str]
Check = Callable[[Values, list[str]], Awaitable[Problem | None]]

_TIMEOUT = aiohttp.ClientTimeout(total=20)
_NO_CODE = "cognee-checks-the-settings"
_SLACK_IS_DOWN = frozenset(
    {"ratelimited", "internal_error", "fatal_error", "service_unavailable", "request_timeout"}
)


async def _post(provider: str, url: str, **kwargs: Any) -> tuple[int, dict[str, Any]]:
    async with (
        client_session(
            provider, timeout=_TIMEOUT, headers={"Accept": "application/json"}
        ) as session,
        # The body carries the secret: never let a redirect replay it to another host.
        session.post(url, allow_redirects=False, **kwargs) as response,
    ):
        return response.status, await response.json(content_type=None)


def _read_refusal(status: int, answer: dict[str, Any]) -> Problem | None:
    if str(answer.get("error", "")).startswith("invalid_client"):
        return "wrong_values"
    # The code was refused, so the values before it were right.
    return None if status == 400 else "no_answer"


def _exchange(values: Values, address: str) -> Values:
    return {
        "grant_type": "authorization_code",
        "code": _NO_CODE,
        "redirect_uri": address,
        "client_id": values["client_id"],
        "client_secret": values["secret"],
    }


async def _check_linear(values: Values, addresses: list[str]) -> Problem | None:
    from cognee.modules.integrations.linear.adapter import _TOKEN_URL

    return _read_refusal(*await _post("linear", _TOKEN_URL, data=_exchange(values, addresses[0])))


async def _check_dropbox(values: Values, addresses: list[str]) -> Problem | None:
    from cognee.modules.integrations.dropbox.client import TOKEN_URL

    return _read_refusal(*await _post("dropbox", TOKEN_URL, data=_exchange(values, addresses[0])))


async def _check_notion(values: Values, addresses: list[str]) -> Problem | None:
    from cognee.modules.integrations.notion.client import TOKEN_URL

    status, answer = await _post(
        "notion",
        TOKEN_URL,
        auth=aiohttp.BasicAuth(values["client_id"], values["secret"]),
        json={
            "grant_type": "authorization_code",
            "code": _NO_CODE,
            "redirect_uri": addresses[0],
        },
    )
    return _read_refusal(status, answer)


async def _check_slack(values: Values, addresses: list[str]) -> Problem | None:
    # Not ``oauth.v2.access``: it looks at the code first, and says nothing about the app.
    _, answer = await _post(
        "slack",
        "https://slack.com/api/oauth.v2.exchange",
        data={
            "client_id": values["client_id"],
            "client_secret": values["secret"],
            "token": _NO_CODE,
        },
    )
    error = answer.get("error")
    if error in _SLACK_IS_DOWN:
        return "no_answer"
    return {"invalid_client_id": "wrong_client", "bad_client_secret": "wrong_secret"}.get(error)


async def _check_as_login(key: str, values: Values, addresses: list[str]) -> Problem | None:
    """Google and GitHub, which are asked the same for the app people sign in with."""
    from cognee.modules.users.authentication.login_settings import ask_provider
    from cognee.modules.users.authentication.provider_login import (
        PROVIDERS,
        LoginClient,
        ProviderLoginConfig,
    )

    provider = next(one for one in PROVIDERS if one.key == key)
    client = LoginClient(provider, values["client_id"], values["secret"])
    results = await asyncio.gather(
        *(
            ask_provider(ProviderLoginConfig({}, address, "", frozenset()), client)
            for address in addresses
        )
    )
    return next((one for one in results if one != "works"), None)


async def _check_google(values: Values, addresses: list[str]) -> Problem | None:
    return await _check_as_login("google", values, addresses)


async def _check_github(values: Values, addresses: list[str]) -> Problem | None:
    from cognee.modules.integrations.github.app_auth import fetch_app

    problem = await _check_as_login("github", values, addresses)
    if problem:
        return problem
    try:
        app = await fetch_app(values["app_number"], values["private_key"])
    except ValueError:
        # No key at all, or one of another kind.
        return "wrong_key"
    # Number, name, client and key have to be of one app.
    fits = app and app.get("slug") == values["app_name"]
    return None if fits and app.get("client_id") == values["client_id"] else "wrong_key"


_CHECKS: dict[str, Check] = {
    "dropbox": _check_dropbox,
    "github": _check_github,
    "google": _check_google,
    "linear": _check_linear,
    "notion": _check_notion,
    "slack": _check_slack,
}


async def check_app(app: str, values: Values, addresses: list[str]) -> Problem | None:
    """What is wrong with the values, or None when the service takes them."""
    try:
        return await _CHECKS[app](values, addresses)
    except (aiohttp.ClientError, asyncio.TimeoutError, ValueError):
        return "no_answer"
