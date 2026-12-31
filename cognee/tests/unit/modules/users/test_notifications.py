"""Mail and MCP servers that tell people what happened, and answers in tickets that decide.

The contract: what happens is told to those who may decide it, or to the person it is about,
the way that was chosen; a message that does not arrive changes nothing and is tried again; and
an answer in a ticket decides only when its address is that of somebody who may.
"""

import asyncio
import base64
import json
import os
import socketserver
import threading
from datetime import timedelta
from email import message_from_bytes, policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID, uuid4

import pytest
from sqlalchemy import delete, select, update

from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.data.methods import create_authorized_dataset
from cognee.modules.integrations.source_wishes import end_wish
from cognee.modules.notifications import mcp_client, worker
from cognee.modules.notifications.models import (
    Notice,
    NoticeDelivery,
    NotificationWay,
    _now,
)
from cognee.modules.notifications.texts import say
from cognee.modules.notifications.tickets import read_decision
from cognee.modules.notifications.tools import ToolCall, find_fields, get_rows
from cognee.modules.users.methods import get_user
from cognee.modules.users.methods.set_language import set_language
from cognee.modules.users.models import PrincipalConfiguration, ServerSetting, User
from cognee.modules.users.team_access import set_member_access
from cognee.tests.unit.modules.users.test_account_approval import (
    SETTINGS,
    TEAMS,
    _as,
    _switch_on,
    _use_database,
    _world,
)

ACCOUNTS = "/api/v1/accounts"
NOTIFICATIONS = "/api/v1/notifications"
MAIL = "/api/v1/mail"
UI = "https://cognee.example.com/brain"
TOKEN = "a token of the ticket system"


@pytest.fixture(autouse=True, scope="module")
def _isolated_db():
    _use_database("test_notifications")


@pytest.fixture(autouse=True)
def _settings(monkeypatch):
    _switch_on(monkeypatch, SETTINGS)
    monkeypatch.setenv("INTEGRATION_CREDENTIALS_KEY", base64.b64encode(os.urandom(32)).decode())
    monkeypatch.delenv("INTEGRATION_CREDENTIALS_KEYS", raising=False)

    async def rest():
        await asyncio.Event().wait()

    # Each test says when the worker does a round.
    monkeypatch.setattr(worker, "_run", rest)


async def _empty():
    async with get_relational_engine().get_async_session() as session:
        for table in (NoticeDelivery, NotificationWay, Notice, ServerSetting):
            await session.execute(delete(table))
        await session.execute(
            delete(PrincipalConfiguration).where(PrincipalConfiguration.name == "notifications")
        )
        await session.commit()


@pytest.fixture
def client(monkeypatch):
    from fastapi.testclient import TestClient

    from cognee.api.client import app

    # The tests send by themselves: the service of the server would take mails away from them.
    monkeypatch.setattr(worker, "_run", asyncio.Event().wait)
    with TestClient(app, raise_server_exceptions=False) as test_client:
        test_client.portal.call(_empty)
        yield test_client


@pytest.fixture
def world(client):
    async def prepare():
        world = await _world()
        await set_member_access(world.team_id, world.member.id, world.owner.id, {"access": "read"})
        # What it took to get here is not told.
        await _empty()
        return world

    return client.portal.call(prepare)


@pytest.fixture
def mailbox():
    """A mail server that takes everything, or refuses it while ``refuses`` is set."""
    box = SimpleNamespace(mails=[], refuses=False)

    class Handler(socketserver.StreamRequestHandler):
        def handle(self):
            say_ = lambda line: self.wfile.write(line.encode() + b"\r\n")
            say_("220 test")
            to = None
            while line := self.rfile.readline().decode().strip():
                command = line.split(":")[0].upper()
                if command == "RCPT TO":
                    to = line.partition("<")[2].partition(">")[0]
                    say_("550 no" if box.refuses else "250 ok")
                elif command == "DATA":
                    say_("354 go")
                    data = b""
                    while not data.endswith(b"\r\n.\r\n"):
                        if not (line := self.rfile.readline()):
                            return  # The sender went away in the middle of a mail.
                        data += line
                    box.mails.append((to, message_from_bytes(data[:-5], policy=policy.default)))
                    say_("250 ok")
                elif command == "QUIT":
                    say_("221 bye")
                    return
                else:
                    say_("250 ok")

    with socketserver.ThreadingTCPServer(("127.0.0.1", 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        box.port = server.server_address[1]
        yield box
        server.shutdown()


TICKET_TOOLS = [
    {
        "name": "create_issue",
        "inputSchema": {
            "type": "object",
            "properties": {
                "project": {"type": "string", "description": "Key of the project"},
                "title": {"type": "string"},
                "description": {"type": "string"},
                "labels": {"type": "array", "items": {"type": "string"}},
            },
            "required": ["project", "title", "description"],
        },
    },
    {
        "name": "list_comments",
        "annotations": {"readOnlyHint": True},
        "inputSchema": {"type": "object", "properties": {"issue": {"type": "integer"}}},
    },
    {
        "name": "add_comment",
        "annotations": {"readOnlyHint": False},
        "inputSchema": {
            "type": "object",
            "properties": {"issue": {"type": "integer"}, "body": {"type": "string"}},
        },
    },
    {
        "name": "close_issue",
        "inputSchema": {
            "type": "object",
            "properties": {"issue": {"type": "integer"}, "comment": {"type": "string"}},
        },
    },
]


@pytest.fixture
def desk():
    """An issue tracker as an MCP server. It answers as JSON, or as events with ``streams``."""
    desk = SimpleNamespace(issues=[], streams=False, down=False, token=TOKEN)

    def call(name, given):
        if name == "create_issue":
            desk.issues.append(SimpleNamespace(**given, comments=[], closed=None))
            return {"issue": {"id": len(desk.issues), "status": "open"}}
        issue = desk.issues[given["issue"] - 1]
        if name == "list_comments":
            return {"comments": [
                {"author": {"email": email}, "body": body} for email, body in issue.comments
            ]}  # fmt: skip
        if name == "add_comment":
            issue.comments.append(("desk-robot@example.com", given["body"]))
        else:
            issue.closed = given["comment"]
        return {}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def _answer(self, status, body=b"", type_="application/json"):
            self.send_response(status)
            self.send_header("Content-Type", type_)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Mcp-Session-Id", "one")
            self.end_headers()
            self.wfile.write(body)

        def do_DELETE(self):
            self._answer(405)

        def do_POST(self):
            asked = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            if desk.down:
                return self._answer(503)
            if self.headers.get("Authorization") != f"Bearer {desk.token}":
                return self._answer(401)
            if "id" not in asked:
                return self._answer(202)
            params = asked["params"]
            if asked["method"] == "initialize":
                result = {"protocolVersion": "2025-06-18", "capabilities": {}}
            elif asked["method"] == "tools/list":
                result = {"tools": TICKET_TOOLS}
            else:
                text = json.dumps(call(params["name"], params["arguments"]))
                result = {"content": [{"type": "text", "text": text}]}
            body = json.dumps({"jsonrpc": "2.0", "id": asked["id"], "result": result})
            if desk.streams:
                notice = json.dumps({"jsonrpc": "2.0", "method": "notifications/message"})
                events = f"data: {notice}\n\nevent: message\ndata: {body}\n\n".encode()
                return self._answer(200, events, "text/event-stream")
            return self._answer(200, body.encode())

    with ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        desk.address = f"http://127.0.0.1:{server.server_address[1]}/mcp"
        yield desk
        server.shutdown()


def _set_up_mail(client, world, mailbox) -> None:
    saved = _as(client, world.administrator)("PUT", MAIL, json=_mail(mailbox))
    assert saved.status_code == 200, saved.text


def _mail(mailbox, **changes) -> dict:
    return {
        "host": "127.0.0.1",
        "port": mailbox.port,
        "security": "none",
        "account": "",
        "sender": "cognee@example.com",
        "linkAddress": f"{UI}/",
        **changes,
    }


def _way(desk, **changes) -> dict:
    ticket = {"from": "ticket"}
    return {
        "name": "Service desk",
        "address": desk.address,
        "credential": TOKEN,
        "post": {
            "tool": "create_issue",
            "fills": {
                "project": {"from": "fixed", "value": "ACCESS"},
                "title": {"from": "title"},
                "description": {"from": "text"},
                "labels": {"from": "fixed", "value": "cognee"},
            },
        },
        "ticketAt": "issue.id",
        "close": {
            "tool": "close_issue",
            "fills": {"issue": ticket, "comment": {"from": "decision"}},
        },
        "read": {
            "tool": "list_comments",
            "fills": {"issue": ticket},
            "emailAt": "comments.author.email",
            "textAt": "comments.body",
            "tell": {"tool": "add_comment", "fills": {"issue": ticket, "body": {"from": "notice"}}},
        },
        **changes,
    }


def _use_desk(client, world, desk, *events) -> str:
    """Register the issue tracker for the server and send these events there, without mail."""
    send = _as(client, world.administrator)
    saved = send("PUT", f"{NOTIFICATIONS}/ways", json=_way(desk))
    assert saved.status_code == 200, saved.text
    [way] = saved.json()["ways"]
    for event in events:
        choice = {"mail": False, "to": [way["id"]]}
        assert send("PUT", f"{NOTIFICATIONS}/events/{event}", json=choice).status_code == 200
    return way["id"]


def _round(client, tickets=False) -> None:
    client.portal.call(worker.send_notifications)
    if tickets:
        client.portal.call(worker.check_tickets)
        client.portal.call(worker.send_notifications)


def _ask(client, world, **body) -> str:
    path = f"{TEAMS}/{world.team_id}/my-access"
    asked = _as(client, world.member)("POST", f"{path}/requests", json=body)
    assert asked.status_code == 200, asked.text
    return asked.json()["requests"][0]["id"]


def _my_requests(client, world) -> list[dict]:
    path = f"{TEAMS}/{world.team_id}/my-access"
    return _as(client, world.member)("GET", path).json()["requests"]


LEVEL = {"kind": "access", "access": "write", "message": "I write the minutes."}


# --- Mail --------------------------------------------------------------------------------------


def test_a_request_goes_to_those_who_decide_and_the_answer_to_the_person(client, world, mailbox):
    _set_up_mail(client, world, mailbox)
    client.portal.call(set_language, world.member.id, "ko")
    request_id = _ask(client, world, **LEVEL)
    assert mailbox.mails == []  # Nobody waits for a mail server.
    _round(client)
    assert sorted(to for to, _ in mailbox.mails) == sorted([world.owner.email, world.admin.email])
    mail = mailbox.mails[0][1]
    assert mail["Subject"].startswith(f"{world.member.email} asks for more access in ")
    for kind in ("plain", "html"):
        text = mail.get_body((kind,)).get_content()
        assert "I write the minutes." in text
        assert f"{UI}/team/requests" in text

    mailbox.mails.clear()
    path = f"{TEAMS}/{world.team_id}/access-requests/{request_id}/accept"
    accepted = _as(client, world.admin)("POST", path, json={"access": "write", "reason": "<b>ok"})
    assert accepted.is_success, accepted.text
    _round(client)
    [(to, mail)] = mailbox.mails
    assert to == world.member.email
    assert mail["Subject"] == say(
        "ko", "mails.notify.requestAnswered.title", actor=world.admin.email
    )
    assert "만들기와 편집" in mail.get_body(("plain",)).get_content()
    # What somebody typed is text in a mail, and no markup.
    assert "&lt;b&gt;ok" in mail.get_body(("html",)).get_content()
    _round(client)
    assert len(mailbox.mails) == 1


def test_without_a_mail_server_nothing_is_kept_to_be_sent(client, world):
    _ask(client, world, **LEVEL)
    _round(client)

    async def count():
        async with get_relational_engine().get_async_session() as session:
            return len((await session.scalars(select(NoticeDelivery))).all())

    assert client.portal.call(count) == 0
    seen = _as(client, world.administrator)("GET", NOTIFICATIONS).json()
    assert (seen["mail_works"], seen["failures"]) == (False, [])


def test_a_mail_that_is_refused_is_tried_again_and_can_be_sent_now(client, world, mailbox):
    _set_up_mail(client, world, mailbox)
    mailbox.refuses = True
    _ask(client, world, **LEVEL)
    _round(client)
    send = _as(client, world.administrator)
    failures = send("GET", NOTIFICATIONS).json()["failures"]
    assert [(one["event"], one["way"], one["tries"], one["problem"]) for one in failures] == [
        ("levelRequest", None, 1, "refused")
    ] * 2
    assert all(one["next_at"] for one in failures)
    # The team sees what is about it, and another team does not.
    of_team = _as(client, world.owner)("GET", f"{NOTIFICATIONS}?team_id={world.team_id}").json()
    assert {one["id"] for one in of_team["failures"]} == {one["id"] for one in failures}

    async def fail_until_given_up():
        async with get_relational_engine().get_async_session() as session:
            await session.execute(
                update(NoticeDelivery).values(tries=5, next_at=_now() - timedelta(seconds=1))
            )
            await session.commit()
        await worker.send_notifications()

    client.portal.call(fail_until_given_up)
    failures = send("GET", NOTIFICATIONS).json()["failures"]
    assert [(one["tries"], one["next_at"]) for one in failures] == [(6, None)] * 2

    mailbox.refuses = False
    again = send("POST", f"{NOTIFICATIONS}/failures/{failures[0]['id']}/retry")
    assert again.status_code == 200, again.text
    _round(client)
    assert len(mailbox.mails) == 1
    assert len(send("GET", NOTIFICATIONS).json()["failures"]) == 1


def test_what_was_decided_meanwhile_is_not_asked_for(client, world, mailbox):
    _set_up_mail(client, world, mailbox)
    request_id = _ask(client, world, **LEVEL)
    path = f"{TEAMS}/{world.team_id}/my-access/requests/{request_id}"
    assert _as(client, world.member)("DELETE", path).is_success
    _round(client)
    assert mailbox.mails == []


def test_an_approved_account_hears_of_it_once_with_its_teams(client, world, mailbox):
    _set_up_mail(client, world, mailbox)
    person = client.portal.call(_make_waiting)
    send = _as(client, world.administrator)
    places = [{"teamId": str(world.team_id), "access": "read"}]
    approved = send("POST", f"{ACCOUNTS}/{person.id}/approve", json={"teams": places})
    assert approved.is_success, approved.text
    _round(client)
    mails = [mail for to, mail in mailbox.mails if to == person.email]
    assert [mail["Subject"] for mail in mails] == [say("en", "mails.notify.accountApproved.title")]
    assert "with this access: Read." in mails[0].get_body(("plain",)).get_content()


async def _make_waiting(team_id: UUID | None = None):
    from cognee.modules.users.approval.team_requests import request_teams
    from cognee.modules.users.methods.get_or_create_provider_user import (
        get_or_create_provider_user,
    )

    person = await get_or_create_provider_user(f"{uuid4()}@example.com", None)
    if team_id:
        await request_teams(person, [team_id], "I am new here.")
    return person


def test_a_team_hears_of_a_new_person_after_the_approval(client, world, mailbox):
    _set_up_mail(client, world, mailbox)
    person = client.portal.call(_make_waiting, world.team_id)
    _round(client)
    # Only the administrators of the server know of an account that waits.
    assert mailbox.mails
    assert {mail["Subject"] for _, mail in mailbox.mails} == {
        say("en", "mails.notify.signUp.title", person=person.email)
    }
    mailbox.mails.clear()
    approved = _as(client, world.administrator)("POST", f"{ACCOUNTS}/{person.id}/approve", json={})
    assert approved.is_success, approved.text
    _round(client)
    _round(client)
    asked = [to for to, mail in mailbox.mails if "would like to join" in mail["Subject"]]
    assert sorted(asked) == sorted([world.owner.email, world.admin.email])


def test_a_shared_dataset_is_told_once_and_only_to_people(client, world, mailbox):
    _set_up_mail(client, world, mailbox)
    dataset = client.portal.call(create_authorized_dataset, "minutes. {all}", world.owner)
    path = f"/api/v1/permissions/datasets/{dataset.id}/sharing"
    send = _as(client, world.owner)
    for permissions in (["read"], ["read", "write"], ["read"]):
        changes = [
            {"principalId": str(world.member.id), "permissions": permissions},
            {"principalId": str(world.team_id), "permissions": ["read"]},
        ]
        shared = send("PUT", path, json={"changes": changes})
        assert shared.is_success, shared.text
    _round(client)
    # Getting more is told, and having less is not.
    assert [to for to, _ in mailbox.mails] == [world.member.email] * 2
    assert mailbox.mails[0][1]["Subject"] == "minutes. {all} was shared with you"


def test_the_mail_settings_never_show_the_password(client, world, mailbox):
    send = _as(client, world.administrator)
    assert send("GET", MAIL).json() is None
    secret = "a password nobody sees"
    saved = send("PUT", MAIL, json=_mail(mailbox, password=secret))
    assert saved.json()["password_set"] is True
    assert saved.json()["link_address"] == UI
    assert saved.json()["changed"]["by_email"] == world.administrator.email
    assert secret not in saved.text

    async def stored():
        async with get_relational_engine().get_async_session() as session:
            return json.dumps((await session.get(ServerSetting, "mail")).value)

    assert secret not in client.portal.call(stored)
    # Left out, it stays.
    assert send("PUT", MAIL, json=_mail(mailbox)).json()["password_set"] is True
    for person in (world.owner, world.member):
        for method, body in (("GET", None), ("PUT", _mail(mailbox))):
            assert _as(client, person)(method, MAIL, json=body).status_code == 403


def test_a_test_mail_goes_to_the_administrator_or_says_what_is_wrong(client, world, mailbox):
    send = _as(client, world.administrator)
    assert send("POST", f"{MAIL}/test", json=_mail(mailbox)).status_code == 200
    [(to, mail)] = mailbox.mails
    assert (to, mail["Subject"]) == (world.administrator.email, say("en", "mails.test.title"))
    assert send("GET", MAIL).json() is None

    def problem(**changes):
        answer = send("POST", f"{MAIL}/test", json=_mail(mailbox, **changes))
        return answer.status_code, answer.json()["code"]

    assert problem(port=1) == (502, "no_answer")
    assert problem(security="starttls") == (502, "no_security")
    mailbox.refuses = True
    assert problem() == (502, "sender_refused")


def test_without_a_key_a_password_is_not_kept(client, world, mailbox, monkeypatch):
    monkeypatch.delenv("INTEGRATION_CREDENTIALS_KEY")
    send = _as(client, world.administrator)
    refused = send("PUT", MAIL, json=_mail(mailbox, password="secret"))
    assert refused.status_code == 500
    assert "INTEGRATION_CREDENTIALS_KEYS" in refused.json()["detail"]
    assert send("GET", MAIL).json() is None


# --- MCP servers ---------------------------------------------------------------------------------


@pytest.mark.parametrize("streams", [False, True])
def test_a_way_is_tried_before_it_is_saved(client, world, desk, streams):
    desk.streams = streams
    send = _as(client, world.administrator)
    at = {"address": desk.address, "credential": TOKEN}
    tools = send("POST", f"{NOTIFICATIONS}/tools", json=at)
    assert [(one["name"], one["reads"]) for one in tools.json()] == [
        ("create_issue", None),
        ("list_comments", True),
        ("add_comment", False),
        ("close_issue", None),
    ]
    assert tools.json()[0]["params"][0] == {
        "name": "project",
        "required": True,
        "about": "Key of the project",
    }
    found = send("POST", f"{NOTIFICATIONS}/test", json=_way(desk))
    assert {"path": "issue.id", "value": "1"} in found.json()
    [issue] = desk.issues
    assert (issue.project, issue.labels) == ("ACCESS", ["cognee"])
    assert issue.title == say("en", "mails.test.title")

    issue.comments.append(("jun@example.com", "approve"))
    way = _way(desk)
    read = {"way": way | {"read": None}, "read": way["read"], "ticket": "1"}
    answers = send("POST", f"{NOTIFICATIONS}/read", json=read)
    assert answers.json() == [
        {"path": "comments.author.email", "value": "jun@example.com"},
        {"path": "comments.body", "value": "approve"},
    ]
    assert send("GET", NOTIFICATIONS).json()["ways"] == []


def test_a_token_is_never_shown_nor_sent_to_another_address(client, world, desk):
    way_id = _use_desk(client, world, desk)
    send = _as(client, world.administrator)
    shown = send("GET", NOTIFICATIONS)
    assert TOKEN not in shown.text
    [way] = shown.json()["ways"]
    assert way["credential_set"] is True
    assert way["read"] == _way(desk)["read"]
    at = {"id": way_id, "address": desk.address}
    assert send("POST", f"{NOTIFICATIONS}/tools", json=at).status_code == 200
    elsewhere = send(
        "POST", f"{NOTIFICATIONS}/tools", json=at | {"address": f"{desk.address}/other"}
    )
    assert (elsewhere.status_code, elsewhere.json()["code"]) == (502, "wrong_credential")
    moved = _way(desk, id=way_id, address=f"{desk.address}/other")
    del moved["credential"]
    [way] = send("PUT", f"{NOTIFICATIONS}/ways", json=moved).json()["ways"]
    assert (way["id"], way["credential_set"]) == (way_id, False)


def test_a_team_registers_no_address_inside_the_network(client, world, desk):
    send = _as(client, world.owner)
    team = f"?team_id={world.team_id}"
    for path, body in (
        ("tools", {"address": desk.address}),
        ("test", _way(desk)),
    ):
        refused = send("POST", f"{NOTIFICATIONS}/{path}{team}", json=body)
        assert (refused.status_code, refused.json()["code"]) == (502, "address_refused")
    refused = send("PUT", f"{NOTIFICATIONS}/ways{team}", json=_way(desk))
    assert refused.json()["code"] == "address_refused"
    assert desk.issues == []


def test_a_team_way_connects_to_the_address_that_was_checked(client, world, desk, monkeypatch):
    """The name is looked up once, so it cannot lead inside after the check."""

    async def resolve(host):
        assert host == "desk.example.com"
        return ["127.0.0.1"]

    monkeypatch.setattr(mcp_client, "_resolve_host_ips", resolve)
    monkeypatch.setattr(mcp_client, "is_blocked_ip", lambda _: False)
    address = desk.address.replace("127.0.0.1", "desk.example.com")
    tools = _as(client, world.owner)(
        "POST",
        f"{NOTIFICATIONS}/tools?team_id={world.team_id}",
        json={"address": address, "credential": TOKEN},
    )
    assert tools.status_code == 200, tools.text


def test_only_those_who_run_it_see_and_change_the_settings(client, world, desk):
    team = f"?team_id={world.team_id}"
    choice = {"mail": False, "to": []}
    for person, where in ((world.owner, ""), (world.member, ""), (world.member, team)):
        send = _as(client, person)
        assert send("GET", f"{NOTIFICATIONS}{where}").status_code == 403
        path = f"{NOTIFICATIONS}/events/joinRequest{where}"
        assert send("PUT", path, json=choice).status_code == 403
        assert send("PUT", f"{NOTIFICATIONS}/ways{where}", json=_way(desk)).status_code == 403
    send = _as(client, world.owner)
    assert [one["id"] for one in send("GET", f"{NOTIFICATIONS}{team}").json()["events"]] == [
        "joinRequest",
        "levelRequest",
        "datasetRequest",
        "requestAnswered",
        "addedToTeam",
        "datasetShared",
    ]
    assert send("PUT", f"{NOTIFICATIONS}/events/signUp{team}", json=choice).status_code == 404


def test_a_team_decides_about_the_mail_of_its_business(client, world, mailbox):
    _set_up_mail(client, world, mailbox)
    send, team = _as(client, world.owner), f"?team_id={world.team_id}"
    path = f"{NOTIFICATIONS}/events/levelRequest"
    assert _as(client, world.administrator)("PUT", path, json={"mail": False, "to": []}).is_success

    def by_mail():
        events = send("GET", f"{NOTIFICATIONS}{team}").json()["events"]
        return next(one["mail"] for one in events if one["id"] == "levelRequest")

    assert by_mail() is False
    assert send("PUT", f"{path}{team}", json={"mail": True, "to": []}).is_success
    assert by_mail() is True
    _ask(client, world, **LEVEL)
    _round(client)
    assert len(mailbox.mails) == 2


# --- Decisions in tickets ------------------------------------------------------------------------


def test_an_answer_in_a_ticket_decides_only_for_those_who_may(client, world, desk):
    _use_desk(client, world, desk, "levelRequest")
    _ask(client, world, **LEVEL)
    _round(client, tickets=True)
    [issue] = desk.issues
    assert world.member.email in issue.title
    assert f"{UI}" not in issue.description  # No mail settings, no address to link to.
    assert issue.description.endswith(say("en", "ticket.howTo"))
    assert issue.comments == []

    # The person who asks may not, a stranger neither, and a remark is no decision.
    for email, text in (
        (world.member.email, "approve"),
        ("nobody@example.com", "approve"),
        (world.admin.email, "approve later"),
    ):
        issue.comments.append((email, text))
    for _ in range(3):
        _round(client, tickets=True)
    said = [body for email, body in issue.comments if email == "desk-robot@example.com"]
    assert sorted(said) == sorted(
        [
            say("en", "ticket.notCounted", email=world.member.email),
            say("en", "ticket.notCounted", email="nobody@example.com"),
            say("en", "ticket.notUnderstood"),
        ]
    )
    assert _my_requests(client, world)[0]["state"] == "waiting"

    issue.comments.append((world.admin.email.upper(), "<p>Approve.</p>"))
    _round(client, tickets=True)
    [request] = _my_requests(client, world)
    assert (request["state"], request["given"]["access"]) == ("accepted", "write")
    assert issue.closed == say("en", "ticket.approved", email=world.admin.email)
    before = len(issue.comments)
    issue.comments.append((world.admin.email, "refuse"))
    _round(client, tickets=True)
    assert len(issue.comments) == before + 1


def test_a_ticket_of_a_dataset_names_the_dataset(client, world, desk):
    _use_desk(client, world, desk, "datasetRequest")
    dataset = client.portal.call(create_authorized_dataset, f"Minutes {uuid4()}", world.admin)
    _ask(client, world, kind="dataset", access="write", about="the minutes")
    _round(client, tickets=True)
    [issue] = desk.issues
    assert issue.description.endswith(say("en", "ticket.howToDataset"))
    for text in ("approve", "approve: something else"):
        issue.comments.append((world.admin.email, text))
        _round(client, tickets=True)
        assert issue.comments[-1][1] == say("en", "ticket.notUnderstood")
    issue.comments.append((world.admin.email, f"승인: {dataset.name.upper()}"))
    _round(client, tickets=True)
    [request] = _my_requests(client, world)
    # For reading, whatever was asked for.
    assert request["given"]["access"] == "read"
    assert request["given"]["dataset"]["name"] == dataset.name


def test_a_new_account_is_refused_or_approved_in_its_ticket(client, world, desk):
    _use_desk(client, world, desk, "signUp")
    wanted, unwanted = [client.portal.call(_make_waiting, world.team_id) for _ in range(2)]
    _round(client, tickets=True)
    by_title = {
        person.id: next(issue for issue in desk.issues if person.email in issue.title)
        for person in (wanted, unwanted)
    }
    boss = world.administrator.email
    # The owner of a team does not decide who gets into the server.
    by_title[wanted.id].comments += [(world.owner.email, "approve"), (boss, "approve")]
    by_title[unwanted.id].comments.append((boss, "거절: 회사 주소가 아닙니다"))
    _round(client, tickets=True)

    async def state(user_id):
        user = await get_user(user_id)
        return user.account_status, user.tenant_id

    assert client.portal.call(state, wanted.id) == (None, world.team_id)
    assert client.portal.call(state, unwanted.id) == ("rejected", None)
    assert by_title[unwanted.id].closed == say(
        "en", "ticket.refused", email=boss, reason="회사 주소가 아닙니다"
    )


def test_a_data_source_can_only_be_refused_in_its_ticket(client, world, desk):
    """To switch one on takes the values of its app, which do not go into a ticket."""
    _use_desk(client, world, desk, "sourceRequest")
    path = "/api/v1/integrations/sources/services/notion/requests"
    answer = _as(client, world.member)("POST", path, json={"message": "for the minutes"})
    assert answer.is_success, answer.text
    _round(client, tickets=True)
    [issue] = desk.issues
    assert world.member.email in issue.title and "Notion" in issue.title
    assert "for the minutes" in issue.description
    assert issue.description.endswith(say("en", "ticket.howToSource"))

    boss = world.administrator.email
    issue.comments += [(world.owner.email, "refuse"), (boss, "approve")]
    for _ in range(2):
        _round(client, tickets=True)
    said = {body for email, body in issue.comments if email == "desk-robot@example.com"}
    assert said == {
        say("en", "ticket.notCounted", email=world.owner.email),
        say("en", "ticket.notUnderstood"),
    }
    issue.comments.append((boss, "refuse: we use the wiki"))
    _round(client, tickets=True)
    assert issue.closed == say("en", "ticket.refused", email=boss, reason="we use the wiki")
    services = _as(client, world.member)("GET", "/api/v1/integrations/sources").json()["services"]
    [mine] = [one["mine"] for one in services if one["id"] == "notion"]
    assert (mine["state"], mine["reason"]) == ("rejected", "we use the wiki")


@pytest.mark.parametrize("read_in", ["ticket", "page", "taken back"])
def test_a_wish_for_a_service_has_a_ticket_as_well(client, world, desk, read_in):
    _use_desk(client, world, desk, "sourceRequest")
    wishes = "/api/v1/integrations/sources/wishes"
    asked = _as(client, world.member)("POST", wishes, json={"name": "Harbor Wiki"})
    assert asked.is_success, asked.text
    [wish] = asked.json()["wishes"]
    _round(client, tickets=True)
    [issue] = desk.issues
    assert "Harbor Wiki" in issue.title and issue.closed is None
    if read_in == "ticket":
        issue.comments.append((world.administrator.email, "refuse: we use the wiki"))
    elif read_in == "page":
        client.portal.call(end_wish, UUID(wish["id"]), world.administrator)
    else:
        assert _as(client, world.member)("DELETE", f"{wishes}/{wish['id']}").is_success
    _round(client, tickets=True)
    withdrawn = say("en", "ticket.withdrawn", email=world.member.email)
    assert issue.closed == (withdrawn if read_in == "taken back" else say("en", "ticket.already"))
    assert _as(client, world.member)("GET", "/api/v1/integrations/sources").json()["wishes"] == []


def test_a_ticket_hears_of_what_was_done_elsewhere(client, world, desk):
    _use_desk(client, world, desk, "levelRequest")
    request_id = _ask(client, world, **LEVEL)
    _round(client, tickets=True)
    path = f"{TEAMS}/{world.team_id}/my-access/requests/{request_id}"
    assert _as(client, world.member)("DELETE", path).is_success
    desk.down = True
    _round(client, tickets=True)
    [failure] = _as(client, world.administrator)("GET", NOTIFICATIONS).json()["failures"]
    assert (failure["way"], failure["problem"]) == ("Service desk", "noAnswer")
    desk.down = False
    retry = f"{NOTIFICATIONS}/failures/{failure['id']}/retry"
    assert _as(client, world.administrator)("POST", retry).is_success
    _round(client)
    assert desk.issues[0].closed == say("en", "ticket.withdrawn", email=world.member.email)


def test_a_removed_way_gets_nothing_more(client, world, desk):
    way_id = _use_desk(client, world, desk, "levelRequest")
    _ask(client, world, **LEVEL)
    left = _as(client, world.administrator)("DELETE", f"{NOTIFICATIONS}/ways/{way_id}")
    assert left.json()["ways"] == []
    assert all(one["to"] == [] for one in left.json()["events"])
    _round(client, tickets=True)
    assert desk.issues == []


# --- Texts ---------------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("text", "approves", "rest"),
    [
        ("approve", True, None),
        (" Approve. ", True, None),
        ("승인", True, None),
        ("승인：회의록", True, "회의록"),
        ("거절: 이유가 없습니다.\n다시 적어 주세요", False, "이유가 없습니다.\n다시 적어 주세요"),
        ("refuse", False, None),
        ("<p>refuse: see &amp; read</p>", False, "see & read"),
    ],
)
def test_the_words_that_decide(text, approves, rest):
    decision = read_decision(text)
    assert (decision.approves, decision.rest) == (approves, rest)


@pytest.mark.parametrize(
    "text", ["", "approved", "승인합니다", "승인 안 함", "approve?", "I approve", "refuse later"]
)
def test_words_that_do_not_decide(text):
    assert read_decision(text) is None


def test_fields_of_an_answer():
    answer = {"result": [{"by": {"mail": "a"}, "text": 1}, {"by": {"mail": "b"}}]}
    assert find_fields(answer) == [
        {"path": "result.by.mail", "value": "a"},
        {"path": "result.text", "value": "1"},
    ]
    assert list(get_rows(answer, "result.by.mail", "result.text")) == [("a", "1"), ("b", None)]


def test_a_sentence_without_its_value_is_left_out():
    text = "mails.notify.connectionRequest.text"
    assert say("en", text, level="Read", message="work") == "Access: Read. What it is for: work"


def test_the_texts_are_those_of_the_screens():
    root = Path(__file__).parents[5]
    for language in ("en", "ko"):
        screens = json.loads(
            (root / f"cognee-frontend/design/screens/src/messages/{language}.json").read_text()
        )
        ours = json.loads(
            (root / f"cognee/modules/notifications/messages/{language}.json").read_text()
        )
        assert ours == {
            "levels": {"team": screens["team"]["levels"], "share": screens["share"]["levels"]},
            "mails": screens["mails"],
            "ticket": screens["ticket"],
        }


def test_what_the_web_ui_is_shown_in_is_the_language_of_the_mails(client, world):
    def language():
        async def read():
            async with get_relational_engine().get_async_session() as session:
                return await session.scalar(select(User.language).where(User.id == world.member.id))

        return client.portal.call(read)

    account = "/api/v1/account"
    send = _as(client, world.member)
    assert send("GET", account).status_code == 200
    assert language() is None
    accepts = {"Accept-Language": "fr, ko;q=0.8, en;q=0.5"}
    assert _as(client, world.member, accepts)("GET", account).status_code == 200
    assert language() == "ko"


def test_a_call_is_kept_as_the_screens_write_it():
    call = _way(SimpleNamespace(address=""))["post"]
    assert ToolCall.model_validate(call).to_json() == call
