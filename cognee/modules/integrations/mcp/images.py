"""The pictures of data sources: uploaded by administrators, or found (``icons.py``)."""

import base64
import binascii
from uuid import UUID

from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession

from cognee.infrastructure.databases.exceptions import EntityNotFoundError
from cognee.infrastructure.databases.relational import get_relational_engine
from cognee.modules.integrations.models.McpSource import McpImage

from .errors import UnfinishedSourceError

IMAGE_PATH = "/api/v1/integrations/mcp/images"
MOST_BYTES = 1_000_000


def media_type(data: bytes) -> str | None:
    """By what it is, whatever its name says. No SVG, which can carry a script."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


async def keep_image(session: AsyncSession, source_id: UUID, image: str | None) -> str | None:
    """The address of a picture that is new, or of the one it has already.

    Raises:
        UnfinishedSourceError: If it is no picture that a page can show safely.
    """
    if not image:
        return None
    if not image.startswith("data:"):
        kept = await _find(session, image)
        if kept is None or kept.source_id != source_id:
            raise UnfinishedSourceError("There is no such picture.")
        return image
    try:
        data = base64.b64decode(image.partition(",")[2], validate=True)
    except binascii.Error:
        data = b""
    kind = media_type(data)
    if kind is None or len(data) > MOST_BYTES:
        raise UnfinishedSourceError("The picture has to be a PNG, JPEG or WebP of up to 1 MB.")
    row = McpImage(source_id=source_id, media_type=kind, data=data)
    session.add(row)
    await session.flush()
    return f"{IMAGE_PATH}/{row.id}"


async def _find(session: AsyncSession, address: str) -> McpImage | None:
    try:
        return await session.get(McpImage, UUID(address.removeprefix(f"{IMAGE_PATH}/")))
    except ValueError:
        return None


async def forget_other_images(
    session: AsyncSession, source_id: UUID, used: set[str | None]
) -> None:
    ids = [UUID(one.rpartition("/")[2]) for one in used if one]
    await session.execute(
        delete(McpImage).where(McpImage.source_id == source_id, McpImage.id.not_in(ids))
    )


async def get_image(image_id: UUID) -> McpImage:
    async with get_relational_engine().get_async_session() as session:
        image = await session.get(McpImage, image_id)
    if image is None:
        raise EntityNotFoundError(message="There is no such picture.")
    return image
