"""What a search answers while the graph of a dataset is built, first and anew."""

from uuid import uuid4

import pytest

from cognee.modules.cognify import build_state
from cognee.modules.cognify.memory_status import derive_memory_status
from cognee.shared.pipeline_names import COGNIFY_PIPELINE_NAME, INDEXING_PIPELINE_NAME
from cognee.tests.unit.modules.cognify.test_memory_status import COMPLETED, STARTED, _run


@pytest.mark.parametrize(
    "built_before, done, indexed, answers",
    [
        (False, 0, False, "nothing"),
        # A graph that was built before, and emptied to be built anew.
        (True, 0, False, "nothing"),
        (True, 0, True, "text"),
        (True, 1, True, "all"),
    ],
)
@pytest.mark.asyncio
async def test_what_is_answered_during_a_build(monkeypatch, built_before, done, indexed, answers):
    dataset_id = uuid4()
    earlier = {INDEXING_PIPELINE_NAME, COGNIFY_PIPELINE_NAME} if built_before else set()
    runs = {COGNIFY_PIPELINE_NAME: _run(STARTED, 5)}
    if built_before:
        runs[INDEXING_PIPELINE_NAME] = _run(COMPLETED, 1)
    memory = derive_memory_status(runs, completed_pipelines=earlier)

    async def count(_dataset_id):
        return done, 2

    async def status(dataset_ids):
        return {str(dataset_ids[0]): memory}

    async def indexed_ones(dataset_ids):
        return set(dataset_ids) if indexed else set()

    monkeypatch.setattr(build_state, "count_documents_in_graph", count)
    monkeypatch.setattr(build_state, "get_memory_status", status)
    monkeypatch.setattr(build_state, "datasets_with_indexed_items", indexed_ones)

    build = await build_state.get_build_state(dataset_id)
    assert (build.state, build.done, build.answers) == ("building", done, answers)
