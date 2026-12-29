"""The team tools, and what the API's call log gets of a tool call.

The MCP server only passes on what the caller asks for: the API decides. So these tests watch
the requests, with an API that answers like the real one.
"""

import json
from pathlib import Path
from uuid import UUID

import httpx
import pytest
import pytest_asyncio
from fastmcp import Client
from fastmcp.exceptions import ToolError
from src import server
from src.cognee_client import CogneeClient

from cognee.infrastructure.background_tasks import wait_for_background_tasks

TEAM = "aaaaaaaa-1111-4111-8111-111111111111"
OTHER_TEAM = "bbbbbbbb-2222-4222-8222-222222222222"
REQUEST = "00000000-0000-0000-0000-0000000000f7"
KEY = "00000000-0000-0000-0000-0000000000e1"
SECRET_KEY = "abcd1234" + "e" * 56
NOTES = "cccccccc-3333-4333-8333-333333333333"
MEMBER = "dddddddd-4444-4444-8444-444444444444"

pytestmark = pytest.mark.asyncio


class Api:
    def __init__(self):
        self.requests: list[httpx.Request] = []
        self.team: str | None = TEAM
        self.refuse: str | None = None
        self.scope: str | None = None  # None: an API without MCP limits
        self.account = "approved"
        self.teams_only = False
        self.more: dict[str, dict] = {}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path.removeprefix("/api/v1")
        if path == "/activity/calls":
            return httpx.Response(204)
        if self.account != "approved" and path != "/account":
            if path == "/users/me":
                return httpx.Response(401, json={"detail": "Unauthorized"})
            text = f"Your account is {self.account}. [AccountNotApprovedError]"
            return httpx.Response(403, json={"detail": text})
        if path.startswith("/integrations/mcp/tools/") and not self.refuse:
            return httpx.Response(200, json={"answer": {"id": "d1"}})
        if self.refuse and request.method != "GET":
            return httpx.Response(403, json={"detail": self.refuse})
        if request.method == "POST" and path.endswith("keys"):
            return httpx.Response(200, json={"id": KEY, "key": SECRET_KEY, "label": "abcd1234****"})
        if request.method != "GET":
            return httpx.Response(
                200, json={"status": "completed"}, headers={"X-Cognee-Call-Logged": "1"}
            )
        answers = {
            "/permissions/tenants/me": [
                {"id": TEAM, "name": "Docs"},
                {"id": OTHER_TEAM, "name": "Ops"},
            ],
            "/users/me": {"id": MEMBER, "tenant_id": self.team},
            "/datasets": [{"id": NOTES, "name": "notes", "ownerId": MEMBER}],
            f"/permissions/tenants/{TEAM}/users": [
                {"id": "1", "email": "owner@example.com", "is_owner": True, "access": "admin"},
                {"id": "2", "email": "admin@example.com", "is_owner": False, "access": "admin"},
                {"id": MEMBER, "email": "Member@example.com", "is_owner": False, "access": "write"},
            ],
        }
        answers |= {
            "/account": {"id": MEMBER, "approval_required": self.teams_only},
            f"/permissions/tenants/{TEAM}/requests": {
                "accepts": True,
                "requests": [
                    {
                        "id": REQUEST,
                        "email": "New@example.com",
                        "created_at": "2026-12-25T00:00:00Z",
                        "message": "Let me in",
                    }
                ],
            },
            f"/permissions/tenants/{TEAM}/access-requests": {
                "requests": [
                    {
                        "id": REQUEST,
                        "email": "Member@example.com",
                        "current_access": "read",
                        "access": "write",
                        "created_at": "2026-12-25T00:00:00Z",
                    }
                    | asked
                    for asked in (
                        {"kind": "access", "about": None, "message": "I write the minutes"},
                        {"kind": "dataset", "about": "the notes", "message": None},
                    )
                ],
                "datasets": [],
            },
            "/system-accounts": {
                "accounts": [
                    {
                        "id": "11",
                        "name": "Jira",
                        "status": "active",
                        "team": "Docs",
                        "access": "read",
                        "keys": [{"id": KEY, "name": "one", "label": "abcd1234****"}],
                    }
                ]
            },
            "/integrations/mcp/tools": [
                {
                    "sourceId": KEY,
                    "source": "Wiki",
                    "name": name,
                    "about": "About it",
                    "writes": writes,
                    "inputSchema": {"properties": {"id": {"type": "string"}}},
                }
                for name, writes in (("fetch", False), ("create_document", True))
            ],
            "/auth/api-keys": [{"id": KEY, "name": "one", "label": "abcd1234****"}],
            "/accounts": {
                "accounts": [
                    {"id": "7", "email": "wait@example.com", "status": "waiting"}
                    | {"since": "2026-12-25T00:00:00Z", "message": "Hello"}
                    | {
                        "requested_teams": [{"id": "1", "name": "Docs"}, {"id": "2", "name": "Ops"}]
                    },
                    {"id": "8", "email": "no@example.com", "status": "rejected"},
                    {"id": "9", "email": "yes@example.com", "status": "approved"},
                ]
            },
        }
        answers |= self.more
        if self.scope is not None:
            answers["/permissions/mcp"] = {"scope": self.scope}
        return httpx.Response(200, json=answers[path]) if path in answers else httpx.Response(404)

    def changes(self) -> list[tuple]:
        return [
            (r.method, r.url.path, dict(r.url.params), json.loads(r.content or b"null"))
            for r in self.requests
            if r.method != "GET" and r.url.path != "/api/v1/activity/calls"
        ]

    def requests_to(self, path_end: str) -> list[httpx.Request]:
        return [r for r in self.requests if r.url.path.endswith(path_end)]

    def reported(self) -> list[dict]:
        return [
            json.loads(r.content) for r in self.requests if r.url.path == "/api/v1/activity/calls"
        ]


@pytest_asyncio.fixture
async def api(monkeypatch):
    answers = Api()
    client = CogneeClient(api_url="http://cognee.test")
    # The client's own hooks stay: they label the requests.
    client.client._transport = httpx.MockTransport(answers)
    client.client._mounts = {}
    monkeypatch.setattr(server, "cognee_client", client)
    try:
        yield answers
    finally:
        await client.close()


async def call(tool: str, /, **arguments) -> str:
    async with Client(server.mcp) as client:
        result = await client.call_tool(tool, arguments, raise_on_error=False)
    await wait_for_background_tasks(5)
    text = result.content[0].text
    # A tool that failed says so in its text. What kept it from running does not.
    if result.is_error and not text.startswith("Error:"):
        raise ToolError(text)
    assert result.is_error or not text.startswith("Error:")
    return text


async def test_list_teams_shows_the_current_one(api):
    text = await call("list_teams")
    assert f"- Docs (id {TEAM}), you work in this one" in text
    assert f"- Ops (id {OTHER_TEAM})\n" in text
    api.team = None
    assert "- Personal (no team), you work here" in await call("list_teams")


async def test_list_teams_has_no_space_outside_of_teams_where_there_is_none(api):
    api.teams_only = True
    assert "Personal" not in await call("list_teams")
    api.team = None
    assert "ask to join one in the web UI" in await call("list_teams")


async def test_join_requests(api):
    listed = await call("list_join_requests")
    assert "- New@example.com, since 2026-12-25" in listed and "'Let me in'" in listed
    accepted = await call("approve_join_request", email=" new@example.com ", access="read")
    assert "now in team 'Docs' and may read." in accepted
    assert "rejected" in await call("reject_join_request", email="new@example.com", reason="No")
    assert "no open request of who@example.com" in await call(
        "reject_join_request", email="who@example.com"
    )
    path = f"/api/v1/permissions/tenants/{TEAM}/requests/{REQUEST}"
    assert api.changes() == [
        ("POST", f"{path}/accept", {}, {"access": "read", "reason": None}),
        ("POST", f"{path}/reject", {}, {"reason": "No"}),
    ]


async def test_access_requests(api):
    listed = await call("list_access_requests")
    assert "- Member@example.com, has read and asks for write, since 2026-12-25" in listed
    assert "'I write the minutes'" in listed and f"id {REQUEST}" in listed
    assert "wants to write a dataset: 'the notes'" in listed
    given = await call("approve_access_request", request_id=REQUEST, access="write")
    assert "approved: write in the team" in given
    given = await call(
        "approve_access_request", request_id=REQUEST, access="read", dataset_id=NOTES
    )
    assert "approved: read on dataset 'notes'" in given
    assert "rejected" in await call("reject_access_request", request_id=REQUEST, reason="No")
    # Nothing is sent for what is no request or no dataset of the team.
    assert "Error" in await call("reject_access_request", request_id="../../accounts")
    assert "Error" in await call(
        "approve_access_request", request_id=REQUEST, access="read", dataset_id=OTHER_TEAM
    )
    path = f"/api/v1/permissions/tenants/{TEAM}/access-requests/{REQUEST}"
    assert api.changes() == [
        ("POST", f"{path}/accept", {}, {"access": "write", "dataset_id": None, "reason": None}),
        ("POST", f"{path}/accept", {}, {"access": "read", "dataset_id": NOTES, "reason": None}),
        ("POST", f"{path}/reject", {}, {"reason": "No"}),
    ]


async def test_account_requests(api):
    listed = await call("list_account_requests")
    assert "- wait@example.com, since 2026-12-25T00:00:00Z, asks for: Docs, Ops" in listed
    assert "no@example.com" not in listed and "yes@example.com" not in listed
    assert "is approved" in await call("approve_account", email="Wait@example.com")
    assert "is approved" in await call("approve_account", email="no@example.com", reason="Sorry")
    assert "is rejected" in await call("reject_account", email="wait@example.com")
    for tool, email in (
        ("reject_account", "yes@example.com"),
        ("approve_account", "yes@example.com"),
    ):
        assert "is approved, not waiting" in await call(tool, email=email)
    assert api.changes() == [
        ("POST", "/api/v1/accounts/7/approve", {}, {"reason": None, "seen": "waiting"}),
        ("POST", "/api/v1/accounts/8/approve", {}, {"reason": "Sorry", "seen": "rejected"}),
        ("POST", "/api/v1/accounts/7/reject", {}, {"reason": None}),
    ]


async def test_system_accounts(api):
    listed = await call("list_system_accounts")
    assert "- Jira: team 'Docs', read, active" in listed and "abcd1234****" in listed
    assert "in team 'Docs'" in await call("create_system_account", name="Bot", access="read")
    issued = await call("issue_system_account_key", account="jira", key_name="two")
    assert SECRET_KEY in issued and "web UI" in issued
    assert "revoked" in await call("revoke_system_account_key", account="Jira", key_id=KEY)
    assert "no system account named 'Nobody'" in await call(
        "issue_system_account_key", account="Nobody"
    )
    accounts = "/api/v1/system-accounts"
    body = {"name": "Bot", "team_id": TEAM, "access": "read"}
    assert api.changes() == [
        ("POST", accounts, {}, body),
        ("POST", f"{accounts}/11/keys", {}, {"name": "two"}),
        ("DELETE", f"{accounts}/11/keys/{KEY}", {}, None),
    ]


async def test_a_system_account_renews_its_own_key(api):
    api.scope = "read"
    assert "abcd1234****" in await call("list_own_keys")
    assert SECRET_KEY in await call("issue_own_key", key_name="next")
    assert "revoked" in await call("revoke_own_key", key_id=KEY)
    api.refuse = "This system account cannot renew its keys."
    refused = await call("issue_own_key")
    assert "cannot renew its keys" in refused and SECRET_KEY not in refused


async def test_a_key_is_in_no_log_here(api, caplog):
    caplog.set_level("DEBUG")
    await call("issue_system_account_key", account="Jira")
    await call("issue_own_key")
    assert SECRET_KEY not in caplog.text + repr([record.args for record in caplog.records])
    assert SECRET_KEY not in json.dumps(api.reported())


async def test_the_secret_goes_to_the_api_and_nowhere_else(monkeypatch):
    monkeypatch.setenv("MCP_SERVER_SECRET", "shared")
    seen = []

    def _answer(request: httpx.Request) -> httpx.Response:
        seen.append((request.url.host, request.headers.get("X-Cognee-Mcp-Secret")))
        if request.url.host == "cognee.test":
            return httpx.Response(307, headers={"Location": "http://elsewhere.test/"})
        return httpx.Response(200, json=[])

    client = CogneeClient(api_url="http://cognee.test")
    client.client._transport = httpx.MockTransport(_answer)
    client.client._mounts = {}
    await client.client.get("http://cognee.test/api/v1/datasets")
    await client.close()
    assert seen == [("cognee.test", "shared"), ("elsewhere.test", None)]


async def test_an_account_that_waits_connects_and_is_told_so(api):
    api.account = "waiting"
    client = server.cognee_client
    assert await client.get_credential_owner("token") == MEMBER
    for tool in ("list_datasets", "list_team_members"):
        with pytest.raises(ToolError, match="Your account is waiting"):
            await call(tool)
    assert "Your account is waiting" in await call("list_teams")
    assert api.changes() == []


async def test_select_team(api):
    assert "'Ops'" in await call("select_team", team_id=OTHER_TEAM)
    assert "Personal" in await call("select_team", team_id="personal")
    path = "/api/v1/permissions/tenants/select"
    assert api.changes() == [
        ("POST", path, {}, {"tenant_id": OTHER_TEAM}),
        ("POST", path, {}, {"tenant_id": None}),
    ]
    assert (await call("select_team", team_id="Ops")).startswith("Error:")
    assert len(api.changes()) == 2


@pytest.mark.parametrize("access,granted", [("read", ["read"]), ("edit", ["read", "write"])])
async def test_share_dataset(api, access, granted):
    text = await call("share_dataset", dataset_id=NOTES, access=access)
    assert "'notes'" in text and "team 'Docs'" in text
    assert ("add data" in text) == (access == "edit")
    # "read" ends an earlier "edit".
    taken = [] if access == "edit" else ["share", "delete", "write"]
    assert api.changes() == [
        (method, f"/api/v1/permissions/datasets/{TEAM}", {"permission_name": permission}, [NOTES])
        for method, permissions in (("DELETE", taken), ("POST", granted))
        for permission in permissions
    ]


async def test_unshare_takes_everything_the_team_has(api):
    text = await call("unshare_dataset", dataset_id=NOTES)
    assert "no longer shared with team 'Docs'" in text
    assert {(m, p, q["permission_name"]) for m, p, q, _ in api.changes()} == {
        ("DELETE", f"/api/v1/permissions/datasets/{TEAM}", permission)
        for permission in ("read", "write", "delete", "share")
    }


async def test_members(api):
    listed = await call("list_team_members")
    assert listed.splitlines() == [
        "Members of team 'Docs':",
        "- owner@example.com: owner",
        "- admin@example.com: admin",
        "- Member@example.com: member",
    ]
    assert "new@example.com was added to team 'Docs'" in await call(
        "add_team_member", email=" new@example.com "
    )
    assert "was removed from team 'Docs'" in await call(
        "remove_team_member", email="member@example.com"
    )
    users = f"/api/v1/permissions/tenants/{TEAM}/users"
    assert api.changes() == [
        ("POST", users, {}, {"email": "new@example.com"}),
        ("DELETE", f"{users}/{MEMBER}", {}, None),
    ]


async def test_somebody_takes_care_of_the_datasets_of_a_removed_member(api):
    unknown = {"email": "member@example.com", "successor_email": "who@example.com"}
    assert "who@example.com is not a member" in await call("remove_team_member", **unknown)
    assert api.changes() == []
    named = {"email": "member@example.com", "successor_email": "admin@example.com"}
    await call("remove_team_member", **named)
    [(method, _, params, _)] = api.changes()
    assert method == "DELETE" and list(params) == ["successor_id"]


@pytest.mark.parametrize(
    "tool,arguments",
    [
        ("share_dataset", {"dataset_id": NOTES, "access": "read"}),
        ("unshare_dataset", {"dataset_id": NOTES}),
        ("list_team_members", {}),
        ("add_team_member", {"email": "new@example.com"}),
        ("remove_team_member", {"email": "member@example.com"}),
    ],
)
async def test_without_a_team_nothing_is_changed(api, tool, arguments):
    api.team = None
    text = await call(tool, **arguments)
    assert text.startswith("Error:") and "select_team" in text
    assert api.changes() == []


async def test_the_tools_of_connected_services(api):
    api.scope = "read"
    listed = await call("list_service_tools")
    assert f"Wiki (service_id {KEY})" in listed
    assert "fetch (reads)" in listed and "create_document (writes)" in listed
    asked = {"service_id": KEY, "tool": "fetch", "arguments": {"id": "d1"}}
    assert json.loads(await call("read_from_service", **asked)) == {"id": "d1"}
    with pytest.raises(ToolError, match="may only read"):
        await call("write_to_service", **asked)
    api.scope = "write"
    await call("write_to_service", **asked)
    sent = [
        json.loads(request.content)
        for kind in ("read", "write")
        for request in api.requests_to(f"/integrations/mcp/tools/{kind}")
    ]
    assert len(sent) == 2
    assert sent[0]["source_id"] == KEY and sent[0]["arguments"] == {"id": "d1"}
    api.refuse = "There is no such tool that you may use."
    assert "no such tool" in await call("write_to_service", **asked)


async def test_unclear_targets_are_refused(api):
    unknown = str(UUID(int=7))
    assert "no dataset" in await call("share_dataset", dataset_id=unknown, access="read")
    assert "UUID" in await call("unshare_dataset", dataset_id="notes")
    assert "not a member" in await call("remove_team_member", email="who@example.com")
    assert api.changes() == []


async def test_a_refusal_of_the_api_reaches_the_user(api):
    api.refuse = "Only the owner may do this"
    text = await call("add_team_member", email="new@example.com")
    assert text.startswith("Error:") and "Only the owner may do this" in text


async def test_every_tool_says_whether_it_changes_anything():
    from src.access import ADMIN_TOOLS, READ_TOOLS

    server.apply_tool_mode("all")
    tools = {tool.name: tool.annotations for tool in await server.mcp.list_tools()}
    # Allowed to who may only read, but they do change something.
    of_the_caller = {"select_team", "issue_own_key", "revoke_own_key"}
    for name, annotations in tools.items():
        if name not in ADMIN_TOOLS:
            assert annotations.read_only_hint is (name in READ_TOOLS - of_the_caller), name
        assert annotations.read_only_hint or annotations.destructive_hint is not None, name
    for name in ("forget", "update_document"):
        assert tools[name].destructive_hint is True
    for name in ("list_teams", "list_team_members"):
        assert tools[name].read_only_hint is True
    for name in ("select_team", "share_dataset", "add_team_member"):
        assert (tools[name].read_only_hint, tools[name].destructive_hint) == (False, False)
    for name in ("unshare_dataset", "remove_team_member"):
        assert (tools[name].read_only_hint, tools[name].destructive_hint) == (False, True)


# -- Documents --------------------------------------------------------------

DOCUMENT = "eeeeeeee-5555-4555-8555-555555555555"


def _document(api, name="notes.md", kind="file", **read) -> str:
    """Let the API have one document, and return the address of its dataset there."""
    one = {"id": DOCUMENT, "name": name, "kind": kind, "bytes": 12, "ready": True}
    one["addedAt"] = "2026-12-25T00:00:00Z"
    path = f"/datasets/{NOTES}/documents"
    api.more[path] = {"documents": [one], "hasMore": True}
    api.more[f"{path}/{DOCUMENT}"] = {
        "document": one,
        "text": "# Old",
        "extracted": False,
        "cut": False,
    } | read
    return path


async def test_documents_are_listed_page_by_page(api):
    path = _document(api)
    text = await call("list_documents", dataset_id=NOTES, find="notes", after=DOCUMENT)
    assert f"- notes.md (data_id {DOCUMENT}, file, 12 bytes" in text
    assert f"pass after={DOCUMENT}" in text
    [asked] = api.requests_to(path)
    assert dict(asked.url.params) == {"find": "notes", "after": DOCUMENT}


async def test_a_document_is_read_and_says_what_is_missing(api):
    _document(api)
    text = await call("read_document", dataset_id=NOTES, data_id=DOCUMENT)
    assert text == "Document 'notes.md'.\n\n# Old"
    _document(api, "plan.pdf", extracted=True, cut=True)
    text = await call("read_document", dataset_id=NOTES, data_id=DOCUMENT)
    assert "taken out of the file" in text and "only its beginning" in text
    _document(api, text=None)
    text = await call("read_document", dataset_id=NOTES, data_id=DOCUMENT)
    assert "no text" in text


async def test_a_text_file_keeps_its_name_when_its_text_is_replaced(api):
    _document(api)
    text = await call("update_document", dataset_id=NOTES, data_id=DOCUMENT, data="# 새 글")
    assert "is replaced" in text
    [sent] = api.requests_to("/update")
    assert dict(sent.url.params) == {"dataset_id": NOTES, "data_id": DOCUMENT}
    assert b'filename="notes.md"' in sent.content and "# 새 글".encode() in sent.content


@pytest.mark.parametrize("new", [{}, {"data": "a", "filename": "b", "content_base64": "Yg=="}])
async def test_a_document_needs_one_new_version(api, new):
    _document(api)
    text = await call("update_document", dataset_id=NOTES, data_id=DOCUMENT, **new)
    assert text.startswith("Error:") and not api.requests_to("/update")


async def test_the_text_of_a_pdf_does_not_replace_the_pdf(api):
    _document(api, "plan.pdf", extracted=True)
    text = await call("update_document", dataset_id=NOTES, data_id=DOCUMENT, data="text")
    assert text.startswith("Error:") and "is not a text" in text
    assert not api.requests_to("/update")


async def test_a_stored_text_gets_a_name_and_facts(api):
    text = await call(
        "remember", data="Hello", dataset_id=NOTES, name="인사", external_metadata={"from": "crm"}
    )
    assert "No dataset_id was given" not in text
    [sent] = api.requests_to("/remember")
    body = sent.content.decode()
    assert json.dumps(["인사"]) in body and json.dumps([{"from": "crm"}]) in body


async def test_a_text_without_a_dataset_says_where_it_went(api):
    assert "No dataset_id was given" in await call("remember", data="Hello")


# -- The call log -----------------------------------------------------------


async def test_a_read_is_reported_once(api):
    await call("list_datasets")
    [row] = api.reported()
    assert row.pop("duration_ms") >= 0
    assert row == {"tool": "list_datasets", "success": True, "dataset_ids": []}


async def test_a_recorded_request_is_not_reported_again(api):
    await call("share_dataset", dataset_id=NOTES, access="edit")
    assert api.reported() == []
    grants = [r for r in api.requests if r.method == "POST"]
    assert {r.headers["X-Cognee-Tool"] for r in grants} == {"share_dataset"}
    assert len({r.headers["X-Cognee-Call-Id"] for r in grants}) == 1
    assert all(r.headers["X-Cognee-Client"] == "mcp" for r in api.requests)


async def test_background_ingestion_is_left_to_its_own_request(api):
    await call("remember", data="note", dataset_id=NOTES, background=True)
    for task in list(server._background_tasks):
        await task
    assert api.reported() == []
    assert api.requests[-1].headers["X-Cognee-Tool"] == "remember"


async def test_a_call_that_never_reached_the_api_is_a_failure(api):
    await call("remember")
    with pytest.raises(ToolError):
        await call("share_dataset", dataset_id=NOTES, access="everything")
    await wait_for_background_tasks(5)
    assert [(row["tool"], row["success"], row["dataset_ids"]) for row in api.reported()] == [
        ("remember", False, []),
        ("share_dataset", False, [NOTES]),
    ]


async def test_through_the_proxy_there_is_one_row(api):
    server.apply_tool_mode("default")
    try:
        await call("call_tool", name="list_teams", arguments={})
        await call("search_tools", query="share a private thing")
        with pytest.raises(ToolError):
            await call("call_tool", name="my_secret_question", arguments={})
    finally:
        server.apply_tool_mode("all")
    assert [row["tool"] for row in api.reported()] == ["list_teams", "search_tools"]
    assert "private" not in repr(api.reported())


async def test_a_log_that_does_not_answer_changes_nothing(api, monkeypatch):
    def handle(request):
        if request.url.path == "/api/v1/activity/calls":
            raise httpx.ConnectError("down")
        return api(request)

    server.cognee_client.client._transport = httpx.MockTransport(handle)
    assert "notes" in await call("list_datasets")


async def test_a_read_scope_refuses_the_tools_that_write(api):
    from src.access import READ_TOOLS

    api.scope = "read"
    for tool in sorted(set(server.registry.tags) - READ_TOOLS):
        with pytest.raises(ToolError, match="may only read"):
            await call(tool)
    assert api.changes() == []
    assert api.requests_to("/users") == []
    assert "notes" in await call("list_datasets")
    assert "'Ops'" in await call("select_team", team_id=OTHER_TEAM)


async def test_a_write_scope_refuses_the_tools_that_manage_the_team(api):
    from src.access import ADMIN_TOOLS

    api.scope = "write"
    for tool in sorted(ADMIN_TOOLS):
        with pytest.raises(ToolError, match="no admin scope"):
            await call(tool)
    assert api.changes() == []
    assert api.requests_to("/users") == []
    assert "notes" in await call("list_datasets")


async def test_the_admin_scope_lets_the_managing_tools_through(api):
    api.scope = "admin"
    assert await call("list_team_members")
    assert api.requests_to("/users")


async def test_the_proxy_tool_is_no_way_around_the_scope(api):
    api.scope = "read"
    server.apply_tool_mode("default")
    try:
        with pytest.raises(ToolError, match="may only read"):
            await call("call_tool", name="create_dataset", arguments={"name": "new"})
    finally:
        server.apply_tool_mode("all")
    assert api.changes() == []


async def test_mcp_switched_off_leaves_the_team_choice(api):
    api.scope = "off"
    with pytest.raises(ToolError, match="switched off"):
        await call("list_datasets")
    assert "Docs" in await call("list_teams")
    assert "'Ops'" in await call("select_team", team_id=OTHER_TEAM)


async def test_every_request_is_marked_as_coming_from_mcp(api):
    api.scope = "admin"
    await call("list_datasets")
    await call("share_dataset", dataset_id=NOTES, access="edit")
    assert api.requests
    assert {request.headers.get("X-Cognee-Client") for request in api.requests} == {"mcp"}


async def test_the_web_ui_shows_the_tools_of_this_server():
    from src.access import ADMIN_TOOLS, READ_TOOLS

    from cognee.modules.users.team_access.mcp_tools import MCP_TOOLS

    def level(name: str) -> str:
        if name in ADMIN_TOOLS:
            return "admin"
        return "read" if name in READ_TOOLS else "write"

    assert not ADMIN_TOOLS & READ_TOOLS
    assert MCP_TOOLS == {name: level(name) for name in server.registry.tags}


async def test_the_web_ui_describes_the_tools_as_they_are():
    """The page on which people read what a tool does has texts of its own, in two languages."""
    from src.access import ADMIN_TOOLS, READ_TOOLS

    # Refused to everybody but system accounts, which use no web UI.
    for_system_accounts = {"list_own_keys", "issue_own_key", "revoke_own_key"}
    path = Path(__file__).parents[2] / "cognee-frontend/src/screens/servers/mcp-tools.json"
    described = {tool["name"]: tool for tool in json.loads(path.read_text(encoding="utf-8"))}

    assert set(described) == set(server.registry.tags) - for_system_accounts
    for tool in await server.mcp.list_tools():
        if tool.name in for_system_accounts:
            continue
        level = "read" if tool.name in READ_TOOLS else "write"
        told = described[tool.name]
        assert told["needs"] == ("manage" if tool.name in ADMIN_TOOLS else level), tool.name
        inputs = {one["name"]: one["required"] for one in told["inputs"]}
        required = tool.parameters.get("required", [])
        assert inputs == {
            name: name in required for name in tool.parameters.get("properties", {})
        }, tool.name
        for text in [told["does"], *(one["about"] for one in told["inputs"])]:
            assert text["en"] and text["ko"], tool.name
