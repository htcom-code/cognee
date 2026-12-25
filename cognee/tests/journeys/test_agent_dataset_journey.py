"""Journey: an agent account that was given one dataset works in it, and only there.

The owner of a team creates an agent, gives it read, write and delete on one of two datasets, and
the agent uses its API key as a script does: it recalls chunks, remembers a text and replaces it.
It never sees the other dataset, and cannot manage the team its creator owns.
"""

from __future__ import annotations

import json
import uuid

import pytest

from cognee.tests.journeys.test_http_api_journey import (
    DOC_1,
    DOC_2,
    DOC_3,
    Session,
    api,
)

PERMISSIONS = "/api/v1/permissions"


@pytest.mark.journey
def test_an_agent_with_one_dataset_reads_writes_and_updates_it(api):  # noqa: F811
    from cognee.modules.users.methods import get_user_by_email
    from cognee.modules.users.tenants.methods import create_tenant

    owner = Session(api, f"owner-{uuid.uuid4().hex[:8]}@cognee-journeys.org").register_and_login()

    async def _team():
        account = await get_user_by_email(owner.email)
        return await create_tenant("Journey team", account.id)

    team_id = api.portal.call(_team)
    for name, text in (("ours", DOC_1), ("theirs", DOC_2)):
        made = owner.post("/api/v1/remember", data={"raw_data": [text], "datasetName": name})
        assert made.status_code == 200, made.text
    ours, theirs = owner.dataset("ours")["id"], owner.dataset("theirs")["id"]

    created = owner.post(f"/api/v1/agents/create?name=helper&datasets={ours}")
    assert created.status_code == 200, created.text
    agent_id = created.json()["agentId"]
    for permission in ("read", "write", "delete"):
        given = owner.post(
            f"{PERMISSIONS}/datasets/{agent_id}",
            params={"permission_name": permission},
            json=[ours],
        )
        assert given.status_code == 200, given.text

    api.cookies.clear()
    headers = {"X-Api-Key": created.json()["agentApiKey"]}

    def recall(query: str, dataset_id: str):
        return api.post(
            "/api/v1/recall",
            headers=headers,
            json={
                "query": query,
                "searchType": "CHUNKS",
                "scope": "graph",
                "datasetIds": [dataset_id],
            },
        )

    listed = api.get("/api/v1/datasets", headers=headers).json()
    assert [dataset["id"] for dataset in listed] == [ours]
    found = recall("Who coxswains the Harrowgate lifeboat?", ours)
    assert found.status_code == 200, found.text
    assert "aldermann" in found.text.lower()
    refused = recall("Who makes Pellworth Cheese?", theirs)
    assert refused.status_code in (403, 404), refused.text
    assert "vasquez" not in refused.text.lower()

    remembered = api.post(
        "/api/v1/remember", headers=headers, data={"raw_data": [DOC_3], "datasetId": ours}
    )
    assert remembered.status_code == 200, remembered.text
    rows = api.get(f"/api/v1/datasets/{ours}/data", headers=headers).json()
    assert len(rows) == 2, rows

    # The document the agent added is the newer one.
    newest = max(rows, key=lambda row: row["createdAt"])
    updated = api.patch(
        "/api/v1/update",
        headers=headers,
        params={"data_id": newest["id"], "dataset_id": ours},
        files={"data": ("club.txt", DOC_3.replace("dawn", "dusk").encode(), "text/plain")},
    )
    assert updated.status_code == 200, updated.text
    assert "dusk" in json.dumps(recall("Greywater Kayak Club estuary dusk", ours).json())

    for method, path in (
        ("GET", f"{PERMISSIONS}/tenants/{team_id}/users"),
        ("POST", f"{PERMISSIONS}/tenants?tenant_name=Mine"),
    ):
        assert api.request(method, path, headers=headers).status_code == 403
