"""An upload of a stored name with other content is refused, whatever the kind of file."""

import io
from types import SimpleNamespace
from uuid import uuid4

import pytest

from cognee.api.v1.exceptions import DocumentUpdateRequiredError

FILES = {
    "notes.txt": (b"one", b"two"),
    "notes.md": (b"# one", b"# two"),
    "notes.pdf": (b"%PDF-1.4 one", b"%PDF-1.4 two"),
}


@pytest.mark.asyncio
@pytest.mark.parametrize("filename", FILES)
async def test_a_changed_upload_is_refused(filename, monkeypatch):
    import importlib

    from cognee.infrastructure.files.utils.get_file_metadata import get_file_metadata

    module = importlib.import_module("cognee.tasks.ingestion.refuse_changed_existing_documents")
    first, second = FILES[filename]
    stored = await get_file_metadata(io.BytesIO(first), name=filename)
    document_id = uuid4()

    class Session:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_):
            return None

        async def execute(self, statement):
            # The columns the query asks for, as ingestion stores them: what cognee keeps of
            # a file is text, so ``extension`` says txt.
            row = {
                "id": document_id,
                "name": "notes",
                "extension": "txt",
                "original_extension": stored["extension"],
                "original_data_location": "file:///data/text_1",
                "content_hash": stored["content_hash"],
            }
            rows = [tuple(row[column.name] for column in statement.selected_columns)]
            return SimpleNamespace(fetchall=lambda: rows)

    engine = SimpleNamespace(get_async_session=Session)
    monkeypatch.setattr(module, "get_relational_engine", lambda: engine)
    user, dataset = SimpleNamespace(id=uuid4(), tenant_id=None), SimpleNamespace(id=uuid4())

    def upload(content):
        return SimpleNamespace(file=io.BytesIO(content), filename=filename)

    await module.refuse_changed_existing_documents(upload(first), user, dataset)
    with pytest.raises(DocumentUpdateRequiredError) as refused:
        await module.refuse_changed_existing_documents(upload(second), user, dataset)
    assert refused.value.conflicts == [{"name": filename, "data_id": document_id}]
