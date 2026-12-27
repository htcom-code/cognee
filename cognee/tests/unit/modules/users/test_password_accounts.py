"""Signing up with an address, a new password by mail, and the login settings behind both.

The contract: an account exists only once somebody opened the link sent to its address; no
answer tells whether an address has an account; a new password ends every login; a saved login
setting wins over the environment; and no change leaves the server without an administrator
who can sign in.
"""

import re
from uuid import uuid4

import pytest
from sqlalchemy import delete, select, update

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.notifications.texts import say
from cognee.modules.users.authentication import login_settings
from cognee.modules.users.methods import create_user, get_user_by_email
from cognee.modules.users.models import ServerSetting, SignUp, User
from cognee.tests.unit.modules.users.test_account_approval import (
    SETTINGS,
    _as,
    _use_database,
)
from cognee.tests.unit.modules.users.test_notifications import (
    _set_up_mail,
    _settings,
    client,
    mailbox,
    world,
)

AUTH = "/api/v1/auth"
LOGIN = "/api/v1/login-settings"
PASSWORD = "a long enough password"
OTHER = "another long password"


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    _use_database("test_password_accounts")


async def _forget_sign_ups():
    async with get_relational_engine().get_async_session() as session:
        await session.execute(delete(SignUp))
        await session.commit()


@pytest.fixture
def open_(client, world, mailbox):  # noqa: F811
    """A server that can send mail and takes sign-ups from anybody."""
    client.portal.call(_forget_sign_ups)
    _set_up_mail(client, world, mailbox)
    _save(client, world, "sign-up", {"on": True})
    _save(client, world, "allowed", {"allowed": []})
    mailbox.mails.clear()
    client.cookies.clear()
    return world


def _save(client, world, part, body, status=200):  # noqa: F811
    answer = _as(client, world.administrator)("PUT", f"{LOGIN}/{part}", json=body)
    client.cookies.clear()
    assert answer.status_code == status, answer.text
    return answer.json()


def _address() -> str:
    return f"{uuid4()}@example.org"


def _post(client, path, method="POST", **body):  # noqa: F811
    client.cookies.clear()
    return client.request(method, f"{AUTH}/{path}", json=body)


def _link(mailbox, kind) -> str:  # noqa: F811
    """The token in the only mail there is."""
    [(_, mail)] = mailbox.mails
    mailbox.mails.clear()
    text = mail.get_body(("plain",)).get_content()
    return re.search(rf"/{kind}/(\S+)", text).group(1)


def _sign_in(client, email, password=PASSWORD):  # noqa: F811
    client.cookies.clear()
    return client.post(f"{AUTH}/login", data={"username": email, "password": password})


def _person(client, **changes) -> str:  # noqa: F811
    """An approved account with a password."""
    email = _address()
    client.portal.call(lambda: create_user(email, PASSWORD, is_verified=True, **changes))
    return email


def test_an_account_exists_once_the_address_is_confirmed(client, open_, mailbox):  # noqa: F811
    email = _address()
    assert _post(client, "sign-up", email=email.upper(), password=PASSWORD).json() == {"sent": True}
    assert client.portal.call(get_user_by_email, email) is None
    assert _sign_in(client, email).status_code == 400

    token = _link(mailbox, "confirm")
    assert _post(client, "sign-up/confirm", token=token).json() == {"ready": False}

    user = client.portal.call(get_user_by_email, email)
    assert (user.account_status, user.is_verified) == ("waiting", True)
    assert _sign_in(client, email).status_code == 200
    again = _post(client, "sign-up/confirm", token=token)
    assert (again.status_code, again.json()["code"]) == (410, "link_expired")


def test_only_the_newest_link_works(client, open_, mailbox):  # noqa: F811
    email = _address()
    _post(client, "sign-up", email=email, password=PASSWORD)
    first = _link(mailbox, "confirm")
    _post(client, "sign-up/again", email=email)
    second = _link(mailbox, "confirm")

    assert _post(client, "sign-up/confirm", token=first).status_code == 410
    assert _post(client, "sign-up/confirm", token=second).status_code == 200


def test_a_link_ends(client, open_, mailbox):  # noqa: F811
    _post(client, "sign-up", email=_address(), password=PASSWORD)

    async def _expire():
        async with get_relational_engine().get_async_session() as session:
            await session.execute(update(SignUp).values(expires_at=SignUp.created_at))
            await session.commit()

    client.portal.call(_expire)
    assert _post(client, "sign-up/confirm", token=_link(mailbox, "confirm")).status_code == 410


def test_the_answer_does_not_tell_who_has_an_account(client, open_, mailbox):  # noqa: F811
    known = _person(client)
    for path in ("sign-up", "sign-up/again", "password-link"):
        answers = [
            _post(client, path, email=email, password=PASSWORD) for email in (known, _address())
        ]
        assert [(one.status_code, one.json()) for one in answers] == [(200, {"sent": True})] * 2

    subjects = {mail["Subject"] for to, mail in mailbox.mails if to == known}
    assert subjects == {
        say("en", "mails.hasAccount.subject"),
        say("en", "mails.reset.subject"),
    }


def test_what_sign_up_refuses(client, open_, mailbox):  # noqa: F811
    def refused(**body):
        answer = _post(client, "sign-up", **{"email": _address(), "password": PASSWORD, **body})
        return answer.status_code, answer.json()["code"]

    assert refused(password="eleven char") == (400, "too_short")
    _save(client, open_, "allowed", {"allowed": ["@example.com"]})
    assert refused() == (403, "not_allowed")
    _save(client, open_, "sign-up", {"on": False})
    assert refused(email="somebody@example.com") == (403, "closed")
    assert mailbox.mails == []

    _save(client, open_, "sign-up", {"on": True})
    mailbox.refuses = True
    assert refused(email="somebody@example.com") == (502, "mail_fails")


def test_a_new_password_by_mail_ends_every_login(client, open_, mailbox):  # noqa: F811
    email = _person(client)
    _sign_in(client, email)
    session = dict(client.cookies)
    assert _post(client, "password-link", email=email).json() == {"sent": True}
    token = _link(mailbox, "reset")
    assert _post(client, "password-link/read", token=token).json() == {"email": email}

    assert _post(client, "password-link", "PUT", token=token, password="short").status_code == 400
    assert _post(client, "password-link", "PUT", token=token, password=OTHER).status_code == 200

    client.cookies.clear()
    client.cookies.update(session)
    assert client.get(f"{AUTH}/me").status_code == 401
    assert _sign_in(client, email).status_code == 400
    assert _sign_in(client, email, OTHER).status_code == 200
    used = _post(client, "password-link", "PUT", token=token, password=PASSWORD)
    assert (used.status_code, used.json()["code"]) == (410, "link_expired")


def test_accounts_without_a_password_get_no_link(client, open_, mailbox):  # noqa: F811
    for person in (open_.member, open_.rejected):
        _post(client, "password-link", email=person.email)
    assert mailbox.mails == []
    account = _as(client, open_.member)("GET", "/api/v1/account").json()
    assert account["has_password"] is False
    assert account["may_create_team"] is False
    assert _as(client, open_.owner)("GET", "/api/v1/account").json()["may_create_team"] is True


def test_changing_the_own_password_keeps_only_this_browser(client, open_):  # noqa: F811
    email = _person(client)
    _sign_in(client, email)
    elsewhere = dict(client.cookies)
    _sign_in(client, email)

    def change(current, new):
        body = {"currentPassword": current, "password": new}
        return client.put(f"{AUTH}/password", json=body)

    assert change("not the password", OTHER).json()["code"] == "wrong"
    assert change(PASSWORD, "short").json()["code"] == "too_short"
    assert change(PASSWORD, OTHER).status_code == 200
    assert client.get("/api/v1/account").json()["has_password"] is True

    client.cookies.clear()
    client.cookies.update(elsewhere)
    assert client.get(f"{AUTH}/me").status_code == 401


def test_nobody_takes_an_address_that_was_not_confirmed(client, open_):  # noqa: F811
    _sign_in(client, _person(client))
    for change in ({"email": _address()}, {"password": OTHER}):
        assert client.patch("/api/v1/users/me", json=change).status_code == 403
    client.cookies.clear()
    register = client.post(f"{AUTH}/register", json={"email": _address(), "password": PASSWORD})
    assert register.status_code == 403


def test_a_saved_value_wins_and_can_be_forgotten(client, open_, monkeypatch):  # noqa: F811
    monkeypatch.setenv("LOGIN_ALLOWED_EMAILS", "@example.com")

    def github(settings):
        [found] = [one for one in settings["providers"] if one["id"] == "github"]
        return found

    before = github(_as(client, open_.administrator)("GET", LOGIN).json())
    assert before["on"] and before["changed"] is None
    assert before["client_id"] == {
        "value": "github-client",
        "source": "environment",
        "variable": "LOGIN_GITHUB_CLIENT_ID",
    }

    change = {"on": True, "clientId": " saved-client ", "secret": "saved-secret"}
    saved = _save(client, open_, "providers/github", change)
    assert "saved-secret" not in str(saved)
    assert github(saved)["client_id"]["value"] == "saved-client"
    assert github(saved)["secret"]["source"] == "saved"
    assert github(saved)["organization"]["source"] == "environment"
    assert saved["allowed"]["value"] == []

    async def stored():
        async with get_relational_engine().get_async_session() as session:
            return str((await session.get(ServerSetting, "login")).value)

    assert "saved-secret" not in client.portal.call(stored)
    config = client.portal.call(login_settings.read_server_setting, "login")[0]
    built = login_settings.build_provider_login_config(config).clients["github"]
    assert (built.client_id, built.client_secret) == ("saved-client", "saved-secret")

    forgotten = _as(client, open_.administrator)("DELETE", f"{LOGIN}/providers/github").json()
    assert github(forgotten) == before


def test_the_last_way_of_the_administrators_stays(client, open_):  # noqa: F811
    refused = _save(client, open_, "providers/github", {"on": False}, status=409)
    assert refused["code"] == "last_way"

    # An administrator with a password is another way in.
    email = _person(client, is_superuser=True)
    _save(client, open_, "providers/github", {"on": False})
    assert _post(client, "options", "GET").json()["providers"] == []

    async def remove():
        async with get_relational_engine().get_async_session() as session:
            user = await session.scalar(select(User).where(User.email == email))
            user.is_superuser = False
            await session.commit()

    client.portal.call(remove)


def test_settings_that_cannot_be(client, open_):  # noqa: F811
    for part, body, code in (
        ("providers/google", {"on": True, "clientId": "only-this"}, "incomplete"),
        ("providers/github", {"organization": "github.com/example"}, "organization"),
        ("allowed", {"allowed": ["example.com"]}, "not_an_address"),
    ):
        assert _save(client, open_, part, body, status=409)["code"] == code

    _as(client, open_.administrator)("DELETE", "/api/v1/mail")
    client.portal.call(_drop_mail)
    assert _save(client, open_, "sign-up", {"on": True}, status=409)["code"] == "no_mail"
    options = _post(client, "options", "GET").json()
    assert options["sign_up"] is False
    assert _post(client, "password-link", email=_address()).json()["code"] == "mail_fails"


async def _drop_mail():
    async with get_relational_engine().get_async_session() as session:
        await session.execute(delete(ServerSetting).where(ServerSetting.name == "mail"))
        await session.commit()


def test_only_administrators_and_only_in_the_browser(client, open_):  # noqa: F811
    assert _as(client, open_.owner)("GET", LOGIN).status_code == 403
    tool = _as(client, open_.administrator, {"X-Cognee-Client": "mcp"})
    assert tool("GET", LOGIN).status_code in (401, 403)


GOOGLE_PAGE = "https://accounts.google.com/signin/oauth/error?authError="


@pytest.mark.parametrize(
    "provider, status, answer, location, result",
    [
        ("github", 200, {"error": "bad_verification_code"}, "", "works"),
        ("github", 200, {"error": "incorrect_client_credentials"}, "", "wrong_secret"),
        ("github", 200, {"error": "redirect_uri_mismatch"}, "", "wrong_address"),
        ("github", 404, {"error": "Not Found"}, "", "wrong_client"),
        ("github", 503, {}, "", "no_answer"),
        ("google", 400, {"error": "invalid_grant"}, "https://accounts.google.com/v3", "works"),
        (
            "google",
            401,
            {"error": "invalid_client", "error_description": "The OAuth client was not found."},
            "",
            "wrong_client",
        ),
        (
            "google",
            401,
            {"error": "invalid_client", "error_description": "Unauthorized"},
            "",
            "wrong_secret",
        ),
        (
            "google",
            400,
            {"error": "invalid_grant"},
            # "redirect_uri_mismatch", as Google encodes what its page says.
            f"{GOOGLE_PAGE}cmVkaXJlY3RfdXJpX21pc21hdGNo",
            "wrong_address",
        ),
    ],
)
def test_what_the_provider_answers_to_a_check(
    client,  # noqa: F811
    open_,
    monkeypatch,
    provider,
    status,
    answer,
    location,
    result,
):
    class Answer:
        headers = {"Location": location}

        def __init__(self):
            self.status = status

        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            pass

        async def json(self, content_type=None):
            return answer

    class Session(Answer):
        def __init__(self, **_):
            pass

        def post(self, _url, data, **_):
            assert (data["client_id"], data["client_secret"]) == ("an-id", "a-secret")
            return Answer()

        def get(self, *_, **__):
            return Answer()

    monkeypatch.setattr(login_settings.aiohttp, "ClientSession", Session)
    checked = _as(client, open_.administrator)(
        "POST",
        f"{LOGIN}/providers/{provider}/check",
        json={"clientId": "an-id", "secret": "a-secret"},
    )
    assert checked.json() == {"result": result}
    # Nothing was saved.
    now = _as(client, open_.administrator)("GET", LOGIN).json()
    assert all(one["changed"] is None for one in now["providers"])


def test_the_settings_of_the_environment_open_sign_up(monkeypatch):
    monkeypatch.setenv("LOGIN_EMAIL_SIGN_UP", "true")
    assert login_settings.reads_sign_up({})
    assert not login_settings.reads_sign_up({"sign_up": {"on": False}})
    monkeypatch.setenv("LOGIN_EMAIL_SIGN_UP", "yes")
    with pytest.raises(ValueError, match="LOGIN_EMAIL_SIGN_UP"):
        login_settings.reads_sign_up({})
    assert "LOGIN_EMAIL_SIGN_UP" not in SETTINGS
