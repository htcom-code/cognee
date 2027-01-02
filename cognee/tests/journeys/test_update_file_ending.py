"""Journey: the same document sent again under another file ending.

``.txt`` and ``.md`` share the document class, the loader and (without a per-type
rule) the chunker, so a changed ending calls no model: the row and the document's
graph node take the new type and the chunks stay. A new name also reaches the
copies the chunks keep. A rule that cuts one of the two with another chunker makes
the update rebuild the document.
"""

from __future__ import annotations

import io

import pytest
from starlette.datastructures import UploadFile

import cognee
from cognee.api.v1.update import incremental
from cognee.context_global_variables import set_database_global_context_variables
from cognee.infrastructure.databases.graph import get_graph_engine
from cognee.infrastructure.databases.vector import get_vector_engine_async
from cognee.modules.chunking import chunker_registry
from cognee.modules.chunking.chunker_registry import register_chunker
from cognee.modules.chunking.TextChunker import TextChunker
from cognee.modules.cognify.config import get_cognify_config
from cognee.modules.data.methods import get_dataset_data
from cognee.tests.journeys import _support
from cognee.tests.journeys.test_default_chunker_update import (
    DOC_V1,
    DOC_V2,
    SectionChunker,
    _graph_extractions,
    _stored_chunks,
)

DATASET = "journey_update_file_ending"
MIME_TYPES = {"txt": "text/plain", "md": "text/markdown"}
BOTH_WAYS = pytest.mark.parametrize("old, new", [("txt", "md"), ("md", "txt")])
pytestmark = [pytest.mark.journey, pytest.mark.asyncio]


@pytest.fixture(autouse=True)
def no_rules(monkeypatch):
    monkeypatch.setattr(chunker_registry, "registered_chunkers", {"TextChunker": TextChunker})
    monkeypatch.setattr(chunker_registry, "chunkers_by_type", {})
    monkeypatch.delenv("DEFAULT_CHUNKER", raising=False)
    monkeypatch.delenv("CHUNKER_BY_TYPE", raising=False)
    get_cognify_config.cache_clear()
    yield
    get_cognify_config.cache_clear()


@pytest.fixture
def embedded(mock_llm, monkeypatch):
    """Every text embedded from now on."""
    if mock_llm is None:
        pytest.skip("counts the calls of the mocked models")
    from cognee.infrastructure.databases.vector.embeddings import get_embedding_engine

    engine_class = type(get_embedding_engine())
    embed, texts = engine_class.embed_text, []

    async def record(self, text, *args, **kwargs):
        texts.extend([text] if isinstance(text, str) else text)
        return await embed(self, text, *args, **kwargs)

    monkeypatch.setattr(engine_class, "embed_text", record)
    return texts


def _upload(text: str, filename: str) -> UploadFile:
    return UploadFile(file=io.BytesIO(text.encode()), filename=filename)


async def _ingest(user, ending: str):
    """A document of several chunks, so that an edit can leave some alone."""
    await cognee.add(_upload(DOC_V1, f"note.{ending}"), dataset_name=DATASET)
    await cognee.cognify(datasets=[DATASET], chunk_size=48)
    dataset_id = await _support.dataset_id_by_name(DATASET, user)
    return dataset_id, (await get_dataset_data(dataset_id))[0]


async def _chunks_by_id(dataset_id, user) -> dict[str, dict]:
    """The chunk nodes with their ids, which ``_stored_chunks`` leaves out."""
    async with set_database_global_context_variables(dataset_id, user.id):
        nodes, _ = await (await get_graph_engine()).get_graph_data()
    return {
        str(node_id): properties
        for node_id, properties in nodes
        if properties.get("type") == "DocumentChunk"
    }


async def _document_node(row, dataset_id, user) -> dict:
    async with set_database_global_context_variables(dataset_id, user.id):
        return await (await get_graph_engine()).get_node(str(row.id))


async def _payloads(collection, ids, dataset_id, user) -> list[dict]:
    async with set_database_global_context_variables(dataset_id, user.id):
        found = await (await get_vector_engine_async()).retrieve(collection, ids)
    return [point.payload for point in found]


async def test_txt_and_md_are_cut_alike(clean_env, default_user, mock_llm):
    await cognee.add(
        [_upload(DOC_V1, "plain.txt"), _upload(DOC_V1, "marked.md")], dataset_name=DATASET
    )
    await cognee.cognify(datasets=[DATASET], chunk_size=48)
    dataset_id = await _support.dataset_id_by_name(DATASET, default_user)
    rows = {row.name: row for row in await get_dataset_data(dataset_id)}
    chunks = await _stored_chunks(dataset_id, default_user)

    cuts = {
        name: [
            (chunk["text"], chunk["cut_type"], chunk["chunker_id"])
            for chunk in chunks
            if chunk["document_id"] == str(row.id)
        ]
        for name, row in rows.items()
    }
    assert len(cuts["plain"]) > 1
    assert cuts["plain"] == cuts["marked"]
    nodes = [await _document_node(row, dataset_id, default_user) for row in rows.values()]
    assert {node["type"] for node in nodes} == {"TextDocument"}
    assert {row.loader_engine for row in rows.values()} == {"text_loader"}


@BOTH_WAYS
async def test_another_ending_calls_no_model(clean_env, default_user, mock_llm, embedded, old, new):
    dataset_id, row = await _ingest(default_user, old)
    before = await _chunks_by_id(dataset_id, default_user)
    mock_llm.calls.clear()
    embedded.clear()

    result = await cognee.update(row.id, _upload(DOC_V1, f"note.{new}"), dataset_id, default_user)

    assert result["status"] == "incremental", result
    assert result["added_chunks"] == result["deleted_chunks"] == 0
    assert mock_llm.calls == [] and embedded == []
    assert await _chunks_by_id(dataset_id, default_user) == before

    (after,) = await get_dataset_data(dataset_id)
    assert (after.id, after.name) == (row.id, "note")
    assert (after.original_extension, after.original_mime_type) == (new, MIME_TYPES[new])
    assert after.original_data_location.endswith(f".{new}")
    node = await _document_node(row, dataset_id, default_user)
    assert node["source_mime_type"] == MIME_TYPES[new]
    assert node["raw_data_location"] == after.raw_data_location

    # The document is whole: an edit of it still takes the chunk-level path.
    edited = await cognee.update(row.id, _upload(DOC_V2, f"note.{new}"), dataset_id, default_user)
    assert edited["status"] == "incremental", edited
    assert edited["kept_chunks"] > 0


@BOTH_WAYS
async def test_another_ending_with_an_edit_extracts_the_edit(
    clean_env, default_user, mock_llm, old, new
):
    dataset_id, row = await _ingest(default_user, old)
    if mock_llm is not None:
        mock_llm.calls.clear()

    result = await cognee.update(row.id, _upload(DOC_V2, f"note.{new}"), dataset_id, default_user)

    assert result["status"] == "incremental", result
    assert result["kept_chunks"] > result["added_chunks"] > 0
    if mock_llm is not None:
        assert _graph_extractions(mock_llm) == result["added_chunks"]
    chunks = await _stored_chunks(dataset_id, default_user)
    assert "".join(chunk["text"] for chunk in chunks) == DOC_V2
    (after,) = await get_dataset_data(dataset_id)
    assert after.original_mime_type == MIME_TYPES[new]


async def test_a_new_name_reaches_every_copy(clean_env, default_user, mock_llm, embedded):
    dataset_id, row = await _ingest(default_user, "txt")
    before = await _chunks_by_id(dataset_id, default_user)
    mock_llm.calls.clear()
    embedded.clear()

    result = await cognee.update(row.id, _upload(DOC_V1, "report.md"), dataset_id, default_user)

    assert result["status"] == "incremental", result
    assert mock_llm.calls == [] and embedded == ["report"]
    assert (await _document_node(row, dataset_id, default_user))["name"] == "report"
    chunks = await _chunks_by_id(dataset_id, default_user)
    assert {chunk["document_name"] for chunk in chunks.values()} == {"report"}
    assert {key: (chunk["text"], chunk["chunk_index"]) for key, chunk in chunks.items()} == {
        key: (chunk["text"], chunk["chunk_index"]) for key, chunk in before.items()
    }
    payloads = await _payloads("DocumentChunk_text", list(chunks), dataset_id, default_user)
    assert len(payloads) == len(chunks)
    assert {payload["document_name"] for payload in payloads} == {"report"}
    (named,) = await _payloads("TextDocument_name", [str(row.id)], dataset_id, default_user)
    assert named["text"] == "report"

    edited = await cognee.update(row.id, _upload(DOC_V2, "report.md"), dataset_id, default_user)
    assert edited["status"] == "incremental", edited


async def test_a_failure_before_the_publish_leaves_the_document_usable(
    clean_env, default_user, mock_llm, monkeypatch
):
    dataset_id, row = await _ingest(default_user, "txt")
    before = await _chunks_by_id(dataset_id, default_user)

    async def fail(*args, **kwargs):
        raise RuntimeError("the database went away")

    with monkeypatch.context() as patch:
        patch.setattr(incremental, "publish_updated_data", fail)
        with pytest.raises(RuntimeError, match="went away"):
            await cognee.update(row.id, _upload(DOC_V1, "note.md"), dataset_id, default_user)

    (kept,) = await get_dataset_data(dataset_id)
    assert kept.original_mime_type == "text/plain"
    assert kept.original_data_location == row.original_data_location
    assert await _chunks_by_id(dataset_id, default_user) == before
    assert await incremental._read_processed_text(kept.raw_data_location) == DOC_V1

    again = await cognee.update(row.id, _upload(DOC_V1, "note.md"), dataset_id, default_user)
    assert again["status"] == "incremental", again
    (after,) = await get_dataset_data(dataset_id)
    assert after.original_mime_type == "text/markdown"


@BOTH_WAYS
async def test_a_rule_for_one_ending_rebuilds(clean_env, default_user, mock_llm, old, new):
    register_chunker("SectionChunker", SectionChunker, for_types=["text/markdown"])
    dataset_id, row = await _ingest(default_user, old)

    result = await cognee.update(row.id, _upload(DOC_V1, f"note.{new}"), dataset_id, default_user)

    assert result["status"] == "full_rebuild", result
    assert result["fallback"]["reason"] == incremental.RefusalReason.UNSUPPORTED_CHUNKER
    chunks = await _stored_chunks(dataset_id, default_user)
    expected = SectionChunker if new == "md" else TextChunker
    assert {chunk["chunker_id"] for chunk in chunks} == {expected.chunker_id}
