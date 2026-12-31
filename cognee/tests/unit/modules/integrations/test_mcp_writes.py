"""Tools of MCP servers while cognee answers, and what waits for a person's yes."""

import asyncio
import importlib
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from openai import OpenAIError
from sqlalchemy import update

from cognee.api.v1.sessions import answer_with_tools as answering
from cognee.infrastructure.databases.cache.models import FoundPassage, FoundPassages
from cognee.infrastructure.llm.prompts import read_query_prompt
from cognee.modules.call_log.models import CallLog
from cognee.modules.integrations.mcp import use, writes
from cognee.modules.notifications.errors import SendingError
from cognee.modules.retrieval.agentic_retriever import AgentStep, ToolCall
from cognee.modules.users.connections.credential import Credential, current_credential
from cognee.modules.users.exceptions import PermissionDeniedError
from cognee.modules.users.models import AccessEvent, Tenant, UserTenant
from cognee.tests.unit.modules.integrations.test_mcp_sources import (
    Wiki,
    _register,
    _rows,
    _tool,
    _wish,
    link,
    world,
)

DATASET = uuid4()
# The fixture ``model`` puts an answer in its place.
_need_tools = answering._need_tools


class WritingWiki(Wiki):
    def __init__(self):
        super().__init__()
        self.tools.append(
            _tool(
                "update_document",
                ["id", "title", "text", "editMode", "findText"],
                ["id"],
                reads=False,
            )
        )
        create = next(one for one in self.tools if one["name"] == "create_document")
        create["inputSchema"]["properties"]["publish"] = {"type": "boolean"}
        self.on_write = lambda: None

    async def call_tool(self, name, arguments):
        if name in ("create_document", "update_document"):
            self.on_write()
            self.calls.append((name, arguments))
            await asyncio.sleep(0)
            return {"document": {"id": "new", "url": "https://wiki.example/doc/new"}}
        answer = await super().call_tool(name, arguments)
        if name == "fetch" and arguments["resource"] == "document":
            url = f"https://wiki.example/doc/{arguments['id']}"
            answer[0]["document"] |= {"url": url}
            answer[0]["breadcrumb"] = "Handbook"
        return answer

    def written(self):
        return [arguments for name, arguments in self.calls if name.endswith("e_document")]


@pytest.fixture
def wiki(monkeypatch):
    wiki = WritingWiki()
    monkeypatch.setattr(link, "open_session", wiki.open)
    return wiki


@pytest_asyncio.fixture
async def source(world, monkeypatch):  # noqa: F811
    monkeypatch.setattr(writes, "get_relational_engine", lambda: world.database)
    world.id = await _register(
        world, tools=["create_document", "update_document", "list_documents"]
    )
    world.member = world.people[1]
    return world


async def _prepare(source, name, arguments):
    tool = next(one for one in await use.list_tools(source.member) if one.name == name)
    async with tool.integration.open_account(tool.credential) as opened:
        return await writes.prepare(tool, arguments, opened)


async def _ask(source, name, arguments):
    """One write that waits. Returns its row."""
    prepared = await _prepare(source, name, arguments)
    turn = {"question": "q", "at": "2026-01-01T00:00:00+00:00", "found": {}}
    turn_id = str(uuid4())
    await writes.keep(source.member, "s", turn_id, DATASET, turn, [prepared])
    return (await writes.list_of_session(source.member.id, "s"))[turn_id][0]


async def _state(source, row):
    return await writes.get_own(row.id, source.member)


async def _logged(source):
    rows = await _rows(source, CallLog)
    return [(one.source, one.action, one.target, one.problem) for one in rows]


async def _actions(source):
    return [one.action for one in await _rows(source, AccessEvent)][2:]


@pytest.mark.asyncio
async def test_a_new_document_is_shown_with_its_place(source, wiki):
    prepared = await _prepare(
        source,
        "create_document",
        {"title": "Plan", "text": "# Go", "collectionId": "c1", "icon": "x"},
    )
    shown = prepared.shown
    assert (shown["what"], shown["title"], shown["place"]) == ("new", "Plan", "Handbook")
    assert (shown["text"], shown["before"]) == ("# Go", None)
    assert shown["values"] == [{"name": "icon", "value": "x", "minor": True}]
    assert (shown["visibility"], shown["title_before"]) == ("published", None)
    assert shown["account"] == "robot@wiki.example"
    assert wiki.written() == []


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "arguments, text, sent",
    [
        ({"text": "All"}, "All", "All"),
        ({"text": "end", "editMode": "append"}, "Text 0\n\nend", "\n\nend"),
        ({"text": "\nend", "editMode": "append"}, "Text 0\n\nend", "\n\nend"),
        ({"text": "start", "editMode": "prepend"}, "start\n\nText 0", "start\n\n"),
        ({"text": "Word", "editMode": "patch", "findText": "Text"}, "Word 0", "Word"),
    ],
)
async def test_a_change_is_shown_as_the_whole_text(source, arguments, text, sent):
    prepared = await _prepare(source, "update_document", {"id": "d0", **arguments})
    assert (prepared.shown["what"], prepared.shown["before"]) == ("change", "Text 0")
    assert prepared.shown["text"] == text
    assert prepared.arguments["text"] == sent
    assert prepared.shown["visibility"] is None
    # What is sent and shown in the changed lines is there too, only not to decide about.
    assert prepared.shown["values"] == [
        {"name": name, "value": value, "minor": True}
        for name, value in {"id": "d0", **arguments}.items()
        if name != "text"
    ]


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "arguments, visibility, values",
    [
        ({"publish": False, "format": "markdown"}, "draft", [("format", "markdown", True)]),
        ({"publish": True, "format": "html"}, "published", [("format", "html", False)]),
        ({"fullWidth": True, "color": "#fff"}, "published", None),
        # Not a value that Outline takes, so nobody can say what it does.
        ({"publish": "no"}, None, [("publish", "no", False)]),
        ({"collectionId": "gone"}, "published", [("collectionId", "gone", False)]),
        ({"later": {"a": ["가", None]}}, "published", [("later", '{"a": ["가", null]}', False)]),
    ],
)
async def test_what_decides_something_stands_out(source, arguments, visibility, values):
    wanted = {"title": "Plan", "text": "x", **arguments}
    shown = (await _prepare(source, "create_document", wanted)).shown
    assert shown["visibility"] == visibility
    values = values or [("fullWidth", "true", True), ("color", "#fff", True)]
    assert [tuple(one.values()) for one in shown["values"]] == values


@pytest.mark.asyncio
async def test_of_an_unknown_service_nothing_is_minor(source, monkeypatch):
    monkeypatch.setattr(writes, "know", lambda _: None)
    wanted = {"title": "Plan", "text": "x", "publish": False, "icon": "x"}
    shown = (await _prepare(source, "create_document", wanted)).shown
    assert shown["visibility"] is None
    assert [tuple(one.values()) for one in shown["values"]] == [
        ("publish", "false", False),
        ("icon", "x", False),
    ]


@pytest.mark.asyncio
async def test_a_new_title_is_shown_with_the_one_there(source, wiki):
    same = await _prepare(source, "update_document", {"id": "d0", "text": "x", "title": "Page 0"})
    assert (same.shown["title"], same.shown["title_before"]) == ("Page 0", None)
    row = await _ask(source, "update_document", {"id": "d0", "text": "x", "title": "New"})
    assert (row.shown["title"], row.shown["title_before"]) == ("New", "Page 0")
    wiki.documents["d0"]["title"] = "Of somebody else"
    await writes.approve(row, source.member)
    row = await _state(source, row)
    assert (row.state, row.moved, wiki.written()) == ("waiting", True, [])
    assert (row.shown["title_before"], row.shown["text"]) == ("Of somebody else", "x")
    await writes.approve(row, source.member)
    assert (await _state(source, row)).state == "done"


@pytest.mark.asyncio
async def test_a_change_of_only_the_title_is_shown_with_the_one_there(source, wiki):
    wanted = {"id": "d0", "title": "New", "publish": True, "icon": "x", "collectionId": "c9"}
    shown = (await _prepare(source, "update_document", wanted)).shown
    assert (shown["what"], shown["title"], shown["title_before"]) == ("change", "New", "Page 0")
    assert (shown["text"], shown["before"], shown["visibility"]) == (None, None, "published")
    assert (shown["place"], shown["where"]) == ("Handbook", "https://wiki.example/doc/d0")
    assert [tuple(one.values()) for one in shown["values"]] == [
        ("id", "d0", True),
        ("icon", "x", True),
        ("collectionId", "c9", False),
    ]
    same = await _prepare(source, "update_document", {"id": "d0", "title": "Page 0"})
    assert (same.shown["what"], same.shown["title_before"]) == ("change", None)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "meanwhile, before", [("Of somebody else", "Of somebody else"), ("New", None)]
)
async def test_a_title_that_changed_meanwhile_is_shown_again(source, wiki, meanwhile, before):
    row = await _ask(source, "update_document", {"id": "d0", "title": "New"})
    # The text is not part of it.
    wiki.documents["d0"].update(title=meanwhile, text="Other")
    await writes.approve(row, source.member)
    row = await _state(source, row)
    assert (row.state, row.moved, wiki.written()) == ("waiting", True, [])
    assert (row.shown["title"], row.shown["title_before"]) == ("New", before)
    assert (row.shown["text"], row.shown["before"]) == (None, None)
    await writes.approve(row, source.member)
    assert (await _state(source, row)).state == "done"
    assert wiki.written() == [{"id": "d0", "title": "New"}]


@pytest.mark.asyncio
async def test_a_title_is_changed_whatever_became_of_the_text(source, wiki):
    row = await _ask(source, "update_document", {"id": "d0", "title": "New"})
    wiki.documents["d0"]["text"] = "Other"
    await writes.approve(row, source.member)
    assert (await _state(source, row)).state == "done"
    assert wiki.written() == [{"id": "d0", "title": "New"}]


@pytest.mark.asyncio
async def test_the_title_of_what_is_gone_is_not_changed(source, wiki):
    row = await _ask(source, "update_document", {"id": "d0", "title": "New"})
    del wiki.documents["d0"]
    await writes.approve(row, source.member)
    assert ((await _state(source, row)).state, wiki.written()) == ("refused", [])


@pytest.mark.asyncio
@pytest.mark.parametrize("known, document_id", [(False, "d0"), (True, "no document")])
async def test_a_title_nobody_can_compare_is_shown_as_it_is_sent(
    source, monkeypatch, known, document_id
):
    if not known:
        way = writes.suggest([writes.describe_tool(one) for one in Wiki().tools])
        integration = writes.get_mcp_integration(UUID(source.id))
        monkeypatch.setattr(integration.wish, "bring", way)
        monkeypatch.setattr(writes, "know", lambda _: None)
    wanted = {"id": document_id, "title": "New"}
    shown = (await _prepare(source, "update_document", wanted)).shown
    assert (shown["what"], shown["title"], shown["title_before"]) == ("other", None, None)
    assert [tuple(one.values()) for one in shown["values"]] == [
        ("id", document_id, False),
        ("title", "New", False),
    ]


@pytest.mark.asyncio
async def test_a_title_kept_before_it_was_understood_can_be_approved(source, wiki):
    """Then it was "other", with its values as they are."""
    row = await _ask(source, "update_document", {"id": "d0", "title": "New"})
    values = [{"name": "id", "value": "d0"}, {"name": "title", "value": "New"}]
    old = {k: v for k, v in row.shown.items() if k not in ("title_before", "visibility")}
    old |= {"what": "other", "title": None, "place": None, "where": None, "values": values}
    await writes._change(row.id, shown=old)
    await writes.approve(await _state(source, row), source.member)
    assert (await _state(source, row)).state == "done"
    assert wiki.written() == [{"id": "d0", "title": "New"}]


@pytest.mark.asyncio
async def test_what_is_not_understood_is_shown_as_it_is_sent(source):
    prepared = await _prepare(source, "update_document", {"id": "d0", "publish": True})
    assert prepared.shown["what"] == "other"
    assert prepared.shown["values"] == [
        {"name": "id", "value": "d0", "minor": False},
        {"name": "publish", "value": "true", "minor": False},
    ]


@pytest.mark.asyncio
async def test_two_approvals_write_once(source, wiki):
    row = await _ask(source, "create_document", {"title": "Plan", "text": "x"})
    decided = await asyncio.gather(*(writes.approve(row, source.member) for _ in range(3)))
    assert sorted(decided) == [False, False, True]
    assert len(wiki.written()) == 1
    row = await _state(source, row)
    assert (row.state, row.href) == ("done", "https://wiki.example/doc/new")
    assert await _actions(source) == ["write_approved"]
    assert await _logged(source) == [("web", "write_to_service", "Wiki", None)]
    assert not await writes.reject(row, source.member)


@pytest.mark.asyncio
async def test_a_rejected_one_is_not_written(source, wiki):
    row = await _ask(source, "create_document", {"title": "Plan", "text": "x"})
    assert await writes.reject(row, source.member)
    assert not await writes.approve(row, source.member)
    assert wiki.written() == []
    assert await _actions(source) == ["write_rejected"]
    assert await _logged(source) == []


@pytest.mark.asyncio
async def test_only_who_was_asked_decides(source):
    row = await _ask(source, "create_document", {"title": "Plan", "text": "x"})
    with pytest.raises(Exception, match="no such request"):
        await writes.get_own(row.id, source.people[0])


@pytest.mark.asyncio
async def test_a_text_that_changed_meanwhile_is_shown_again(source, wiki):
    row = await _ask(source, "update_document", {"id": "d0", "text": "end", "editMode": "append"})
    wiki.documents["d0"]["text"] = "Other"
    await writes.approve(row, source.member)
    row = await _state(source, row)
    assert (row.state, row.moved, row.decided_at) == ("waiting", True, None)
    assert (row.shown["before"], row.shown["text"]) == ("Other", "Other\n\nend")
    assert wiki.written() == []
    assert await _actions(source) == []
    await writes.approve(row, source.member)
    assert wiki.written() == [{"id": "d0", "text": "\n\nend", "editMode": "append"}]


@pytest.mark.asyncio
@pytest.mark.parametrize("changed", [False, True])
async def test_one_kept_before_titles_were_compared_can_be_approved(source, wiki, changed):
    row = await _ask(source, "update_document", {"id": "d0", "text": "end", "editMode": "append"})
    old = {k: v for k, v in row.shown.items() if k not in ("title_before", "visibility")}
    await writes._change(row.id, shown=old)
    if changed:
        wiki.documents["d0"]["text"] = "Other"
    await writes.approve(await _state(source, row), source.member)
    row = await _state(source, row)
    assert (row.state, row.moved) == (("waiting", True) if changed else ("done", False))
    assert len(wiki.written()) == (not changed)


@pytest.mark.asyncio
async def test_a_whole_text_is_made_anew_or_waits_as_it_was(source, wiki, monkeypatch):
    row = await _ask(source, "update_document", {"id": "d0", "text": "Mine"})
    wiki.documents["d0"]["text"] = "Other"

    async def fail(*_):
        raise OpenAIError("off")

    monkeypatch.setattr(writes, "_write_anew", fail)
    with pytest.raises(OpenAIError):
        await writes.approve(row, source.member)
    assert (await _state(source, row)).state == "waiting"

    async def write(before, wanted, now):
        return f"{now} and {wanted}"

    monkeypatch.setattr(writes, "_write_anew", write)
    await writes.approve(row, source.member)
    row = await _state(source, row)
    assert row.arguments["text"] == row.shown["text"] == "Other and Mine"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "error, state", [(("tool_failed", "no"), "refused"), (("no_answer", "?"), "unknown")]
)
async def test_how_it_ends_when_the_service_does_not_take_it(source, wiki, error, state):
    row = await _ask(source, "create_document", {"title": "Plan", "text": "x"})

    def fail():
        raise SendingError(*error)

    wiki.on_write = fail
    await writes.approve(row, source.member)
    row = await _state(source, row)
    assert (row.state, row.reason) == (state, error[1] if state == "refused" else None)
    assert [problem for *_, problem in await _logged(source)] == ["unknown"]
    wiki.on_write = lambda: None
    # One without an answer is never sent again.
    assert await writes.approve(row, source.member) == (state == "refused")
    assert len(wiki.written()) == (state == "refused")


@pytest.mark.asyncio
async def test_a_server_that_cannot_be_reached_was_sent_nothing(source, wiki):
    row = await _ask(source, "create_document", {"title": "Plan", "text": "x"})
    wiki.problem = SendingError("no_answer", "?")
    await writes.approve(row, source.member)
    row = await _state(source, row)
    assert (row.state, row.reason) == ("refused", None)


@pytest.mark.asyncio
async def test_nothing_is_written_after_it_was_forbidden(source, wiki):
    row = await _ask(source, "create_document", {"title": "Plan", "text": "x"})
    await source.act(0, "PUT", f"/mcp/cards/{source.id}/account", {"reach": "read"}, 204)
    await writes.approve(row, source.member)
    assert (await _state(source, row)).state == "refused"
    assert wiki.written() == []
    assert [one.name for one in await use.list_tools(source.member)] == ["list_documents"]


@pytest.mark.asyncio
async def test_what_was_being_sent_when_the_server_stopped_is_unknown(source):
    row = await _ask(source, "create_document", {"title": "Plan", "text": "x"})
    await writes._claim(row, "writing")
    await writes.settle_interrupted()
    assert (await _state(source, row)).state == "unknown"


# --- An AI tool through cognee's own MCP server ----------------------------------------------------


@pytest.mark.asyncio
async def test_an_ai_tool_writes_only_when_its_connection_may(source, wiki, monkeypatch):
    asked = {"sourceId": source.id, "tool": "create_document", "arguments": {"title": "Plan"}}
    monkeypatch.setattr(use, "may_write_in_team", _answer(False))
    listed = await source.act(1, "GET", "/mcp/tools", status=200)
    assert [one["name"] for one in listed.json()] == ["list_documents"]
    monkeypatch.setattr(use, "may_write_in_team", _answer(True))
    # It does not write when the person was told that it reads.
    await source.act(1, "POST", "/mcp/tools/read", asked, 409)
    assert wiki.written() == []
    answer = await source.act(1, "POST", "/mcp/tools/write", asked, 200)
    assert answer.json()["answer"]["document"]["id"] == "new"
    assert await _actions(source) == ["write_done"]
    # A tool that the administrator did not tick is none, and neither is one of another team.
    await source.act(1, "POST", "/mcp/tools/write", {**asked, "tool": "fetch"}, 404)
    await source.act(2, "POST", "/mcp/tools/write", asked, 404)
    assert len(wiki.written()) == 1


def _answer(value):
    async def answer(*_):
        return value

    return answer


@pytest.mark.asyncio
async def test_a_key_that_only_reads_does_not_write(source):
    assert await use.may_write_in_team(source.member)
    token = current_credential.set(Credential(uuid4(), source.member.id, access="read"))
    try:
        assert not await use.may_write_in_team(source.member)
    finally:
        current_credential.reset(token)


# --- Who may only read in the team ------------------------------------------------------------------


@pytest_asyncio.fixture
async def let(source):
    """Sets what the member may do in the team they work in, which belongs to somebody else."""

    async def let(access, owner=0):
        async with source.database.get_async_session() as session:
            await session.execute(update(Tenant).values(owner_id=source.people[owner].id))
            await session.execute(update(UserTenant).values(access=access))
            await session.commit()

    await let("write")
    return let


async def _own_account(source, reach="write"):
    """Everybody connects their own from now on, and the member did."""
    wish = _wish(source, whose="each", teamId=None, tools=["create_document", "list_documents"])
    source.id = (
        await source.act(
            0, "POST", "/mcp/sources/check", {"id": None, "wish": wish, "key": "good"}, 200
        )
    ).json()["id"]
    await source.act(0, "PUT", f"/mcp/sources/{source.id}", wish, 204)
    path = f"/mcp/cards/{source.id}/account"
    await source.act(1, "POST", path, {"reach": reach, "key": "good"}, 200)


async def _reaches(source, person=1):
    """What the card says is possible, and with the account."""
    said = (await source.act(person, "GET", "/mcp/cards", status=200)).json()
    card = next(one for one in said["cards"] if one["id"] == source.id)
    assert said["mayWrite"] == (card["reach"] == "write")
    return card["reach"], card["mine"] and card["mine"]["reach"]


async def _offered(source):
    tools = (await source.act(1, "GET", "/mcp/tools", status=200)).json()
    return sorted(one["name"] for one in tools if one["sourceId"] == source.id)


@pytest.mark.asyncio
@pytest.mark.parametrize("own", [False, True])
async def test_who_only_reads_in_the_team_is_offered_no_writing(source, wiki, let, own):
    if own:
        await _own_account(source)
    everything = await _offered(source)
    assert "create_document" in everything
    assert await _reaches(source) == ("write", "write")
    asked = {"sourceId": source.id, "tool": "create_document", "arguments": {"title": "Plan"}}

    await let("read")
    assert await _offered(source) == ["list_documents"]
    assert await _reaches(source) == ("read", "read")
    refused = await source.act(1, "POST", "/mcp/tools/write", asked, 403)
    assert "read only" in refused.text
    listing = {**asked, "tool": "list_documents", "arguments": {}}
    await source.act(1, "POST", "/mcp/tools/read", listing, 200)
    assert wiki.written() == []
    # The administrator sees what is set.
    sources = (await source.act(0, "GET", "/mcp/sources", status=200)).json()["sources"]
    assert {one["reach"] for one in sources} == {"write"}

    # What was chosen for the account is still there.
    await let("write")
    assert await _offered(source) == everything
    assert await _reaches(source) == ("write", "write")
    await source.act(1, "POST", "/mcp/tools/write", asked, 200)
    assert len(wiki.written()) == 1


@pytest.mark.asyncio
async def test_a_limit_does_not_count_for_the_owner_of_the_team(source, let):
    await let("read", owner=1)
    assert "create_document" in await _offered(source)
    assert await _reaches(source) == ("write", "write")


@pytest.mark.asyncio
async def test_an_own_account_goes_by_the_team_worked_in(source, let):
    await _own_account(source)
    await let("read")
    source.member.tenant_id = None
    assert "create_document" in await _offered(source)


@pytest.mark.asyncio
@pytest.mark.parametrize("person", [0, 1])
async def test_the_source_of_a_team_is_used_only_in_that_team(source, wiki, model, person):
    """Person 0 runs the server, and is no exception."""
    who = source.people[person]
    who.tenant_id = source.team.id
    asked = {"sourceId": source.id, "tool": "list_documents", "arguments": {}}
    await source.act(person, "POST", "/mcp/tools/read", asked, 200)
    assert "create_document" in [one.name for one in await use.list_tools(who)]

    # They may write in the team they work in now, which is not that of the source.
    who.tenant_id = uuid4()
    called = len(wiki.calls)
    assert (await source.act(person, "GET", "/mcp/tools", status=200)).json() == []
    await source.act(person, "POST", "/mcp/tools/read", asked, 404)
    writing = {**asked, "tool": "create_document", "arguments": {"title": "Plan"}}
    await source.act(person, "POST", "/mcp/tools/write", writing, 404)
    assert await answering.answer_with_tools(who, "q", "s", _find) is None
    assert len(wiki.calls) == called


@pytest.mark.asyncio
async def test_what_waits_for_the_source_of_a_team_is_approved_in_that_team(source, wiki):
    row = await _ask(source, "create_document", {"title": "Plan", "text": "x"})

    def may_approve():
        [one] = writes.describe([row], source.member, True)["writes"]
        return one["may_approve"]

    assert may_approve()
    source.member.tenant_id = uuid4()
    assert not may_approve()
    with pytest.raises(PermissionDeniedError, match="belongs to another team"):
        await writes.approve(row, source.member)
    assert (await _state(source, row)).state == "waiting"
    assert wiki.written() == []

    source.member.tenant_id = source.team.id
    assert await writes.approve(row, source.member)
    assert len(wiki.written()) == 1


@pytest.mark.asyncio
@pytest.mark.parametrize("own", [False, True])
async def test_what_waits_does_not_go_out_once_somebody_only_reads(source, wiki, let, own):
    if own:
        await _own_account(source)
    first, second = [
        await _ask(source, "create_document", {"title": title, "text": "x"}) for title in "ab"
    ]
    await let("read")
    with pytest.raises(PermissionDeniedError) as refused:
        await writes.approve(first, source.member)
    assert refused.value.status_code == 403
    assert (await _state(source, first)).state == "waiting"
    assert wiki.written() == []
    assert await writes.reject(second, source.member)
    assert (await _state(source, second)).state == "rejected"

    await let("write")
    assert await writes.approve(first, source.member)
    assert [one["title"] for one in wiki.written()] == ["a"]


@pytest.mark.asyncio
async def test_without_asking_nothing_is_written_either(source, wiki, let, model):
    await source.act(0, "PUT", f"/mcp/sources/{source.id}", _wish(source, asks=False), 204)
    tools = answering._name_tools(await use.list_tools(source.member))
    await let("read")
    # Lowered while the model was answering.
    said = await answering._run(
        tools["s1.create_document"], {"title": "P", "text": "x"}, source.member, True, []
    )
    assert said.startswith("ERROR: Your access to this team is read only.")
    assert wiki.written() == []


@pytest.mark.asyncio
async def test_the_model_is_not_told_of_writing_that_is_not_possible(source, wiki, let, model):
    await let("read")
    model.steps += [
        _call("s1.create_document", title="Plan", text="x"),
        AgentStep(final_answer="I cannot write there."),
    ]
    _, prepared = await _answer_it(source)
    assert (prepared, wiki.written()) == ([], [])
    assert "list_documents" in model.contexts[0]
    assert "create_document" not in model.contexts[0]
    assert "no such tool" in model.contexts[1]
    rules = read_query_prompt(answering._SYSTEM)
    assert "When none of the listed tools of a service writes" in rules
    assert "never claim that it lacks the function" in rules


@pytest.mark.asyncio
@pytest.mark.parametrize("level", ["read", "write"])
async def test_the_model_knows_why_a_person_writes_nowhere(source, let, model, monkeypatch, level):
    asked = []

    async def decide(**prompt):
        asked.append(prompt)
        return answering.ToolsNeeded(needed=True)

    monkeypatch.setattr(answering, "_need_tools", _need_tools)
    monkeypatch.setattr(answering.LLMGateway, "acreate_structured_output", decide)
    await let(level)
    model.steps.append(AgentStep(final_answer="Done."))
    await _answer_it(source)
    # Before it is decided whether tools are needed, and in the answer.
    for told in (asked[0]["text_input"], model.contexts[0]):
        assert "list_documents" in told
        for reason in ("Nothing can be written", "read only", "owner and admins can change that"):
            assert (reason in told) == (level == "read")
    assert "do not judge whether it can be done" in asked[0]["system_prompt"]


@pytest.mark.asyncio
async def test_an_account_that_only_reads_is_not_the_limit_of_the_person(source, model):
    await source.act(0, "PUT", f"/mcp/cards/{source.id}/account", {"reach": "read"}, 204)
    model.steps.append(AgentStep(final_answer="Not allowed there."))
    await _answer_it(source)
    assert "create_document" not in model.contexts[0]
    assert "Nothing can be written" not in model.contexts[0]


# --- Answering --------------------------------------------------------------------------------------


@pytest.fixture
def model(monkeypatch):
    """What the model says at each turn. An exception is raised."""
    completion = importlib.import_module("cognee.modules.retrieval.utils.completion")
    steps, contexts = [], []

    async def generate(*, context, **_):
        contexts.append(context)
        step = steps.pop(0)
        if isinstance(step, Exception):
            raise step
        return step

    monkeypatch.setattr(completion, "generate_completion", generate)
    monkeypatch.setattr(answering, "_get_history", _answer(""))
    monkeypatch.setattr(answering, "_need_tools", _answer(True))
    steps_and_contexts = type("Model", (), {"steps": steps, "contexts": contexts})
    return steps_and_contexts


def _call(name, **arguments):
    return AgentStep(tool_call=ToolCall(tool_name=name, arguments=arguments))


async def _find():
    passage = FoundPassage(data_id=None, text="Known")
    return FoundPassages(way="passages", answer=None, passages=[passage], partly=False)


async def _answer_it(source, session="s"):
    return await answering.answer_with_tools(source.member, "q", session, _find)


@pytest.mark.asyncio
async def test_cognee_reads_and_then_asks_to_write(source, wiki, model):
    model.steps += [
        _call("s1.list_documents"),
        _call("s1.create_document", title="Plan", text="x"),
        AgentStep(final_answer="It waits."),
    ]
    found, prepared = await _answer_it(source)
    assert (found.way, found.answer) == ("answer", "It waits.")
    assert [one.state for one in prepared] == ["waiting"]
    assert wiki.written() == []
    assert "Known" in model.contexts[0]
    assert "Page 0" in model.contexts[1]
    assert "not written yet" in model.contexts[2]


@pytest.mark.asyncio
async def test_without_a_conversation_nothing_can_wait(source, model):
    model.steps += [_call("s1.create_document", title="P", text="x"), AgentStep(final_answer="No")]
    _, prepared = await _answer_it(source, session=None)
    assert prepared == []
    assert "Nothing was written" in model.contexts[1]


@pytest.mark.asyncio
async def test_where_the_administrator_does_not_ask_it_is_written(source, wiki, model):
    wish = _wish(source, asks=False)
    await source.act(0, "PUT", f"/mcp/sources/{source.id}", wish, 204)
    model.steps += [_call("s1.create_document", title="P", text="x"), OpenAIError("off")]
    found, prepared = await _answer_it(source)
    # The model failed afterwards, and what was written is seen all the same.
    assert found.answer is None
    assert [one.state for one in prepared] == ["done"]
    assert len(wiki.written()) == 1
    assert (await _actions(source))[-1] == "write_done"


@pytest.mark.asyncio
@pytest.mark.parametrize("asks", [True, False])
async def test_a_model_that_repeats_itself_writes_once(source, wiki, model, asks):
    await source.act(0, "PUT", f"/mcp/sources/{source.id}", _wish(source, asks=asks), 204)
    model.steps += [
        _call("s1.create_document", title="Plan", text="x"),
        _call("s1.create_document", text="x", title="Plan"),
        _call("s1.create_document", title="Another", text="x"),
        AgentStep(final_answer="Two."),
    ]
    _, prepared = await _answer_it(source)
    assert [one.shown["title"] for one in prepared] == ["Plan", "Another"]
    assert len(wiki.written()) == (0 if asks else 2)
    assert "called this already" in model.contexts[2]


@pytest.mark.asyncio
async def test_wrong_calls_are_said_to_the_model(source, wiki, model):
    model.steps += [
        _call("s1.fetch", resource="document", id="d0"),
        _call("s1.update_document", id="d0", text="x", editMode="patch", findText="nowhere"),
        AgentStep(final_answer="It cannot."),
    ]
    _, prepared = await _answer_it(source)
    assert prepared == []
    assert "no such tool" in model.contexts[1]
    assert "does not stand in the text" in model.contexts[2]


@pytest.mark.asyncio
async def test_a_question_that_needs_no_tool_is_answered_as_before(source, model, monkeypatch):
    monkeypatch.setattr(answering, "_need_tools", _answer(False))
    assert await _answer_it(source) is None
    # Nor does somebody without a data source ever wait for that decision.
    monkeypatch.setattr(answering, "_need_tools", None)
    assert await answering.answer_with_tools(source.people[2], "q", "s", _find) is None


def test_a_result_that_is_too_long_is_refused_and_not_cut(monkeypatch):
    fit = importlib.import_module("cognee.modules.retrieval.utils.fit_context")
    monkeypatch.setattr(fit, "get_answer_room", lambda: 1000)
    passages = [FoundPassage(data_id=None, text="word " * 200) for _ in range(9)]
    talk = answering._Talk("q", "", "tools", passages)
    talk.add_result("s1.fetch", {}, "x " * 5000)
    assert "10000 characters" in talk.results[0]
    talk.add_result("s1.fetch", {}, "short")
    context = talk.fit()
    assert 0 < len(talk.passages) < 9
    assert context.endswith("short")
