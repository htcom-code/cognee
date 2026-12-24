"""Decomposed text, as macOS writes it, is the same memory as composed text.

One test per way into the server: a file and its name, a question, and a session entry.
"""

import io
import unicodedata
from unittest.mock import AsyncMock, patch

import pytest

from cognee.infrastructure.files.storage.LocalFileStorage import LocalFileStorage
from cognee.infrastructure.files.utils.get_file_metadata import get_file_metadata
from cognee.infrastructure.loaders.store_derived_text import store_derived_text
from cognee.memory import QAEntry

COMPOSED = "한글 회의록 café"
DECOMPOSED = unicodedata.normalize("NFD", COMPOSED)


def test_the_two_forms_differ():
    assert COMPOSED != DECOMPOSED


@pytest.mark.asyncio
async def test_extracted_text_is_stored_composed(tmp_path):
    storage = LocalFileStorage(str(tmp_path))

    await store_derived_text(storage, "text.txt", DECOMPOSED)

    assert (tmp_path / "text.txt").read_text(encoding="utf-8") == COMPOSED


@pytest.mark.asyncio
async def test_source_code_is_stored_as_written(tmp_path):
    storage = LocalFileStorage(str(tmp_path))

    await store_derived_text(storage, "code.py", DECOMPOSED, verbatim=True)

    assert (tmp_path / "code.py").read_text(encoding="utf-8") == DECOMPOSED


@pytest.mark.asyncio
async def test_a_file_name_is_composed_and_its_path_is_not():
    file = io.BytesIO(b"text")
    file.name = f"/data/{DECOMPOSED}.txt"

    metadata = await get_file_metadata(file)

    assert metadata["name"] == COMPOSED
    # The path has to keep naming the file on disk.
    assert metadata["file_path"] == file.name


@pytest.mark.asyncio
@pytest.mark.parametrize("operation", ["search", "recall"])
async def test_a_question_is_asked_composed(operation):
    import cognee

    client = AsyncMock()
    getattr(client, operation).return_value = []

    with patch("cognee.api.v1.serve.state.get_remote_client", return_value=client):
        await getattr(cognee, operation)(DECOMPOSED)

    assert getattr(client, operation).await_args.args[0] == COMPOSED


def test_a_session_turn_is_composed():
    entry = QAEntry(question=DECOMPOSED, answer=DECOMPOSED, context=DECOMPOSED)

    assert (entry.question, entry.answer, entry.context) == (COMPOSED, COMPOSED, COMPOSED)
