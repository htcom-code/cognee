"""Refuse an add() with an upload that no loader reads.

This runs once, over the whole request, before the add pipeline starts: the
pipeline stores items one at a time, so a refusal inside it would leave the
files before the offending one in the dataset.

Only the kind of a file is checked. A file of a known kind whose content turns
out to be broken still fails inside the pipeline.
"""

from typing import Any

from fastapi import status

from cognee.infrastructure.loaders import get_loader_engine
from cognee.modules.ingestion.exceptions import IngestionError
from cognee.tasks.ingestion.data_item import DataItem


class UnreadableUploadsError(IngestionError):
    """``error_files`` names every upload that no loader reads. Nothing was added."""

    def __init__(self, files: list[str], message: str):
        self.error_files = files
        super().__init__(message, "UnreadableUploadsError", status.HTTP_415_UNSUPPORTED_MEDIA_TYPE)


def refuse_unreadable_uploads(
    data: Any, preferred_loaders: dict[str, dict[str, Any]] | None
) -> None:
    """Raise ``UnreadableUploadsError`` when an upload in ``data`` has no loader."""
    engine = get_loader_engine()
    refused = []
    for item in data if isinstance(data, list) else [data]:
        if isinstance(item, DataItem):
            item = item.data
        stream, name = getattr(item, "file", None), getattr(item, "filename", None)
        if stream is None or not name:
            continue
        if engine.get_loader_for_stream(stream, str(name), preferred_loaders) is None:
            refused.append(str(name))
        stream.seek(0)
    if refused:
        raise UnreadableUploadsError(
            refused, " ".join(engine.no_loader_message(name) for name in refused)
        )


__all__ = ["UnreadableUploadsError", "refuse_unreadable_uploads"]
