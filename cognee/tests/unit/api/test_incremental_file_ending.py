"""A file sent under another ending keeps its chunks while class, loader and chunker stay."""

import importlib
import io
from types import SimpleNamespace
from unittest.mock import AsyncMock
from uuid import uuid4

import pytest
from starlette.datastructures import UploadFile

from cognee.modules.chunking import chunker_registry
from cognee.modules.chunking.chunk_policy import DEFAULT_CHUNK_POLICY
from cognee.modules.chunking.TextChunker import TextChunker
from cognee.modules.data.methods import StagedContent
from cognee.modules.data.processing.document_types import TextDocument
from cognee.tasks.documents.classify_documents import document_class_for

incremental = importlib.import_module("cognee.api.v1.update.incremental")

TEXT = ["First paragraph.\n", "Second paragraph.\n"]
TYPES = {"txt": "text/plain", "md": "text/markdown", "csv": "text/csv"}


class SectionChunker(TextChunker):
    chunker_id = "section_chunker_test"


def _version(ending: str, name: str = "note", **overrides) -> dict:
    """The fields a text upload with this ending is stored with."""
    return {
        "name": name,
        "raw_data_location": "/data/text_same.txt",
        "original_data_location": f"/data/staged_original_same.{ending}",
        "extension": "txt",
        "mime_type": "text/plain",
        "original_extension": ending,
        "original_mime_type": TYPES[ending],
        "loader_engine": "text_loader",
        "content_hash": "same",
        "raw_content_hash": "same",
        "data_size": 35,
        **overrides,
    }


@pytest.fixture
def chunker_rules(monkeypatch):
    monkeypatch.setattr(chunker_registry, "registered_chunkers", {"TextChunker": TextChunker})
    monkeypatch.setattr(chunker_registry, "chunkers_by_type", {})
    monkeypatch.delenv("CHUNKER_BY_TYPE", raising=False)


@pytest.fixture
def run_update(monkeypatch, chunker_rules):
    """Plan and write an update from one stored version to a staged one, stores stubbed."""

    async def run(old: dict, new: dict, new_text: str = "".join(TEXT), stored_by=TextChunker):
        row = SimpleNamespace(
            id=uuid4(), external_metadata={}, importance_weight=0.5, system_metadata=None, **old
        )
        staged = StagedContent(**new)
        chunks = [
            {
                "id": str(uuid4()),
                "text": text,
                "chunk_index": index,
                "chunk_size": 3,
                "chunker_id": stored_by.chunker_id,
                "document_name": old["name"],
            }
            for index, text in enumerate(TEXT)
        ]
        calls = SimpleNamespace(
            extract=AsyncMock(return_value=[]),
            prepare=AsyncMock(),
            store=AsyncMock(),
            delete=AsyncMock(),
            publish=AsyncMock(),
            remove_files=AsyncMock(),
            vectors=SimpleNamespace(update_payload=AsyncMock()),
            chunks=chunks,
        )
        calls.prepare.return_value = calls.extract
        for name, value in {
            "get_data": AsyncMock(return_value=row),
            "_read_processed_text": AsyncMock(side_effect=["".join(TEXT), new_text]),
            "_get_stored_chunks": AsyncMock(return_value=chunks),
            "_require_chunk_scoped_ownership": AsyncMock(return_value={}),
            "is_data_processed": AsyncMock(return_value=True),
            "_stage_new_content": AsyncMock(return_value=staged),
            "_remove_unreferenced_files": calls.remove_files,
            "get_max_chunk_tokens": AsyncMock(return_value=512),
            "_extraction_step": calls.prepare,
            "add_data_points": calls.store,
            "delete_chunks_incremental": calls.delete,
            "publish_updated_data": calls.publish,
            "get_vector_engine_async": AsyncMock(return_value=calls.vectors),
        }.items():
            monkeypatch.setattr(incremental, name, value)

        dataset, user = SimpleNamespace(id=uuid4()), SimpleNamespace(id=uuid4())
        bundle = await incremental._stage_and_plan(
            row.id, "file", dataset, user, None, None, TextChunker, DEFAULT_CHUNK_POLICY
        )
        calls.bundle = bundle
        if bundle.get("status") != "unchanged":
            calls.result = await incremental._write_and_publish(
                bundle, row.id, dataset, user, None, object, None, uuid4(), TextChunker
            )
        return calls

    return run


@pytest.mark.asyncio
async def test_txt_and_md_are_staged_with_the_same_text_class_and_loader(monkeypatch, tmp_path):
    """What ingestion makes of the two endings: only the original's type differs."""
    from cognee.infrastructure.files.storage.config import file_storage_config

    token = file_storage_config.set({"data_root_directory": str(tmp_path)})
    try:
        staged = [
            await incremental._stage_new_content(
                UploadFile(file=io.BytesIO("".join(TEXT).encode()), filename=f"note.{ending}"), None
            )
            for ending in ("txt", "md")
        ]
    finally:
        file_storage_config.reset(token)

    text, markdown = staged
    assert document_class_for(text) is document_class_for(markdown) is TextDocument
    differing = {
        field
        for field in StagedContent.model_fields
        if getattr(text, field) != getattr(markdown, field)
    }
    assert differing == {"original_data_location", "original_extension", "original_mime_type"}
    assert (text.original_mime_type, markdown.original_mime_type) == (
        "text/plain",
        "text/markdown",
    )


@pytest.mark.parametrize("old, new", [("txt", "md"), ("md", "txt")])
@pytest.mark.asyncio
async def test_the_same_text_under_another_ending_changes_only_the_document(run_update, old, new):
    calls = await run_update(_version(old), _version(new))

    calls.prepare.assert_not_awaited()
    calls.extract.assert_not_awaited()
    calls.delete.assert_not_awaited()
    calls.vectors.update_payload.assert_not_awaited()
    # graph_only: nothing is embedded either.
    calls.store.assert_awaited_once()
    (documents,), kwargs = calls.store.await_args
    assert [document.source_mime_type for document in documents] == [TYPES[new]]
    assert kwargs["graph_only"] is True
    staged = calls.publish.await_args.args[2]
    assert (staged.original_extension, staged.original_mime_type) == (new, TYPES[new])
    assert calls.result["status"] == "incremental"
    assert calls.result["added_chunks"] == calls.result["deleted_chunks"] == 0
    assert calls.result["kept_chunks"] == calls.result["total_chunks"] == len(TEXT)


@pytest.mark.asyncio
async def test_the_same_file_again_is_still_unchanged(run_update):
    calls = await run_update(_version("md"), _version("md"))

    assert calls.bundle["status"] == "unchanged"
    calls.store.assert_not_awaited()


@pytest.mark.asyncio
async def test_the_same_text_pasted_is_still_unchanged(run_update):
    old = _version("txt")

    calls = await run_update(old, _version("txt", name=f"text_{old['content_hash']}"))

    assert calls.bundle["status"] == "unchanged"
    calls.store.assert_not_awaited()


@pytest.mark.parametrize("ending", ["txt", "md"])
@pytest.mark.asyncio
async def test_a_new_name_reaches_the_document_and_every_kept_chunk(run_update, ending):
    calls = await run_update(_version("txt"), _version(ending, name="report"))

    calls.extract.assert_not_awaited()
    document_write, chunk_write = calls.store.await_args_list
    assert [document.name for document in document_write.args[0]] == ["report"]
    assert document_write.kwargs["graph_only"] is False  # the name is embedded
    assert [chunk.document_name for chunk in chunk_write.args[0]] == ["report", "report"]
    assert chunk_write.kwargs["graph_only"] is True
    calls.vectors.update_payload.assert_awaited_once_with(
        "DocumentChunk_text",
        {chunk["id"]: {"document_name": "report"} for chunk in calls.chunks},
    )


@pytest.mark.parametrize("old, new", [("txt", "md"), ("md", "txt")])
@pytest.mark.asyncio
async def test_a_changed_part_under_another_ending_extracts_only_that_part(run_update, old, new):
    calls = await run_update(
        _version(old),
        _version(new, content_hash="new", raw_data_location="/data/text_new.txt"),
        new_text=TEXT[0] + "Another paragraph.\n",
    )

    (batch, _context), _ = calls.extract.await_args
    assert [chunk.text for chunk in batch] == ["Another paragraph.\n"]
    assert calls.extract.await_count == 1
    assert calls.delete.await_args.args[0] == [calls.chunks[1]["id"]]
    assert calls.result["kept_chunks"] == 1


@pytest.mark.parametrize(
    "old, new, stored_by", [("txt", "md", TextChunker), ("md", "txt", SectionChunker)]
)
@pytest.mark.asyncio
async def test_an_ending_cut_by_another_chunker_is_rebuilt(run_update, old, new, stored_by):
    """The text is the same, and its chunks are still not what the new ending is cut into."""
    chunker_registry.register_chunker("SectionChunker", SectionChunker, for_types=["text/markdown"])

    with pytest.raises(incremental.IncrementalUpdateNotPossible) as raised:
        await run_update(_version(old), _version(new), stored_by=stored_by)

    assert raised.value.reason is incremental.RefusalReason.UNSUPPORTED_CHUNKER


@pytest.mark.parametrize(
    "changed",
    [{"loader_engine": "csv_loader"}, {"extension": "csv", "mime_type": "text/csv"}],
    ids=["loader", "document_class"],
)
@pytest.mark.parametrize("to_csv", [True, False])
@pytest.mark.asyncio
async def test_another_loader_or_document_class_is_rebuilt(run_update, changed, to_csv):
    versions = _version("txt"), _version("csv", **changed)

    with pytest.raises(incremental.IncrementalUpdateNotPossible) as raised:
        await run_update(*(versions if to_csv else versions[::-1]))

    assert raised.value.reason is incremental.RefusalReason.UNSUPPORTED_METADATA
