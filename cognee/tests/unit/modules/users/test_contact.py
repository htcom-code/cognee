"""Everybody reads whom to ask for help; only a server administrator says who that is."""

import pytest

from cognee.modules.users.contact import _is_contact
from cognee.tests.unit.modules.users.test_team_access import (
    _as,
    _isolated_db,
    _person,
    client,
)


@pytest.mark.parametrize("address", ["help@example.com", "https://example.com/ask?team=a"])
def test_what_is_a_contact(address):
    assert _is_contact(address)


@pytest.mark.parametrize(
    "address",
    [
        "help",
        "http://example.com",
        "https://",
        "https://[",
        "https://example.com/a b",
        "javascript:alert(1)",
        "mailto:help@example.com",
        "help@example.com?bcc=x@example.com",
        "a@example.com, b@example.com",
    ],
)
def test_what_is_none(address):
    assert not _is_contact(address)


def test_an_administrator_sets_it_and_everybody_reads_it(client):  # noqa: F811
    from functools import partial
    from uuid import uuid4

    from cognee.modules.users.methods import create_user

    person = client.portal.call(_person)
    administrator = client.portal.call(
        partial(create_user, f"{uuid4()}@example.com", "secret", is_superuser=True)
    )
    url = "/api/v1/contact"
    assert _as(client, person).get(url).json() == {"address": None}
    assert client.put(url, json={"address": "me@example.com"}).status_code == 403

    as_administrator = _as(client, administrator)
    saved = as_administrator.put(url, json={"address": " help@example.com "})
    assert saved.json() == {"address": "help@example.com"}, saved.text
    wrong = as_administrator.put(url, json={"address": "http://example.com"})
    assert (wrong.status_code, wrong.json()["code"]) == (400, "invalid_contact")
    assert _as(client, person).get(url).json() == {"address": "help@example.com"}

    assert _as(client, administrator).put(url, json={"address": ""}).json() == {"address": None}
