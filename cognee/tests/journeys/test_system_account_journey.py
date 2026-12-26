"""Journey: two system accounts serve an issue tracker, on one dataset a person owns.

One writes over the API as a script does: it looks up its dataset and the issue's earlier
document, remembers a new issue, replaces it when the issue changes, and searches. The other
reads through the MCP server. Neither sees anything else.
"""

from __future__ import annotations

import json
import time
import uuid

import pytest

from cognee.tests.journeys.test_http_api_journey import (
    DOC_1,
    DOC_2,
    Session,
    api,
)

PERMISSIONS = "/api/v1/permissions"
SYSTEM = "/api/v1/system-accounts"
ISSUE = "Issue HAR-7: the kelp boiler at Harrowgate leaks. Reported by Ottoline Vance."
CHANGED = "Issue HAR-7: the kelp boiler at Harrowgate is repaired. Closed by Ottoline Vance."


@pytest.mark.journey
def test_one_system_account_writes_and_another_reads(api, monkeypatch):  # noqa: F811
    from cognee.modules.users.methods import create_user, get_user_by_email
    from cognee.modules.users.tenants.methods import create_tenant

    monkeypatch.setenv("MCP_SERVER_SECRET", "journey")
    unique = uuid.uuid4().hex[:8]
    owner = Session(api, f"owner-{unique}@cognee-journeys.org").register_and_login()

    async def _prepare():
        account = await get_user_by_email(owner.email)
        address, password = f"root-{unique}@cognee-journeys.org", "journey-password-1"
        await create_user(address, password, is_superuser=True, is_verified=True)
        return await create_tenant("Journey team", account.id), address, password

    team_id, address, password = api.portal.call(_prepare)
    for name, text in (("issues", DOC_1), ("private", DOC_2)):
        made = owner.post("/api/v1/remember", data={"raw_data": [text], "datasetName": name})
        assert made.status_code == 200, made.text
    issues, private = owner.dataset("issues")["id"], owner.dataset("private")["id"]

    def give(account_id: str, *permissions: str) -> None:
        for permission in permissions:
            given = owner.post(
                f"{PERMISSIONS}/datasets/{account_id}",
                params={"permission_name": permission},
                json=[issues],
            )
            assert given.status_code == 200, given.text

    api.cookies.clear()
    form = {"username": address, "password": password}
    token = api.post("/api/v1/auth/login", data=form).json()["access_token"]
    api.cookies.clear()
    admin = {"Authorization": f"Bearer {token}"}

    def system_account(name: str, **fields) -> tuple[str, dict[str, str]]:
        body = {"name": f"{name} {unique}", "teamId": str(team_id), **fields}
        account_id = api.post(SYSTEM, headers=admin, json=body).json()["id"]
        issued = api.post(f"{SYSTEM}/{account_id}/keys", headers=admin, json={}).json()
        return account_id, {"X-Api-Key": issued["key"]}

    writer_id, writer = system_account("Jira", access="write", apiAccess=True)
    reader_id, reader = system_account("Reader", access="read")
    give(writer_id, "read", "write", "delete")
    give(reader_id, "read")
    api.cookies.clear()

    def recall(headers, query: str, dataset_id: str = issues):
        body = {
            "query": query,
            "searchType": "CHUNKS",
            "scope": "graph",
            "datasetIds": [dataset_id],
        }
        return api.post("/api/v1/recall", headers=headers, json=body)

    def documents() -> list[dict]:
        found = api.get(f"/api/v1/datasets/{issues}/data", headers=writer)
        assert found.status_code == 200, found.text
        return [row for row in found.json() if "HAR-7" in json.dumps(row.get("externalMetadata"))]

    # What the script does: the dataset, the earlier document, a new one.
    listed = api.get("/api/v1/datasets", headers=writer).json()
    assert [dataset["id"] for dataset in listed] == [issues]
    assert documents() == []
    remembered = api.post(
        "/api/v1/remember",
        headers=writer,
        data={
            "raw_data": [ISSUE],
            "datasetId": issues,
            "run_in_background": "true",
            "node_set": ["jira"],
            "external_metadata": json.dumps([{"issue": "HAR-7"}]),
        },
    )
    assert remembered.status_code == 200, remembered.text
    deadline = time.monotonic() + 120
    while "leaks" not in recall(writer, "kelp boiler Harrowgate leaks").text:
        assert time.monotonic() < deadline, "the background run did not finish"
        time.sleep(1)

    # The issue changes, and its one document with it.
    [document] = documents()
    updated = api.patch(
        "/api/v1/update",
        headers=writer,
        params={"data_id": document["id"], "dataset_id": issues},
        files={"data": ("issue.txt", CHANGED.encode(), "text/plain")},
    )
    assert updated.status_code == 200, updated.text
    found = recall(writer, "kelp boiler Harrowgate repaired")
    assert found.status_code == 200 and "repaired" in found.text
    assert len(api.get(f"/api/v1/datasets/{issues}/data", headers=writer).json()) == 2

    # The reader: through the MCP server only, reading only.
    through_mcp = {**reader, "X-Cognee-Client": "mcp", "X-Cognee-Mcp-Secret": "journey"}
    assert [d["id"] for d in api.get("/api/v1/datasets", headers=through_mcp).json()] == [issues]
    assert "repaired" in recall(through_mcp, "kelp boiler Harrowgate repaired").text
    assert recall({**reader, "X-Cognee-Client": "mcp"}, "kelp boiler").status_code == 403
    refused = api.post(
        "/api/v1/remember", headers=through_mcp, data={"raw_data": ["x"], "datasetId": issues}
    )
    assert refused.status_code == 403

    for headers in (writer, through_mcp):
        hidden = recall(headers, "Who makes Pellworth Cheese?", private)
        assert hidden.status_code in (403, 404), hidden.text
        assert api.get(f"/api/v1/datasets/{private}/data", headers=headers).status_code in (
            403,
            404,
        )

    # The owner takes the dataset back from the reader, whose connection stays as it is.
    ended = api.request(
        "DELETE",
        f"{PERMISSIONS}/datasets/{reader_id}",
        headers=owner.headers,
        params={"permission_name": "read"},
        json=[issues],
    )
    assert ended.status_code == 200, ended.text
    assert api.get("/api/v1/datasets", headers=through_mcp).json() == []
    assert recall(through_mcp, "kelp boiler Harrowgate repaired").status_code in (403, 404)
    # The other account and the content are as before.
    assert "repaired" in recall(writer, "kelp boiler Harrowgate repaired").text
    assert len(api.get(f"/api/v1/datasets/{issues}/data", headers=writer).json()) == 2
