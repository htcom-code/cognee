"""Finding the picture of an MCP server: what it names itself, else the icon of its web site.

It is kept as a copy, like one that an administrator uploads (``images.py``).
"""

import asyncio
import base64
import binascii
import io
import ipaddress
import json
import sys
from collections.abc import Iterator
from dataclasses import dataclass
from html.parser import HTMLParser
from typing import Any
from urllib.parse import urljoin, urlsplit

from cognee.shared.logging_utils import get_logger

from .images import MOST_BYTES, media_type

logger = get_logger("mcp_icons")

# An administrator waits for the check meanwhile. Without a picture there is the first letter.
_MOST_SECONDS = 5

# Below these stand sites of different owners, and the icon there is not the one of the service.
# With a country behind it, as in co.kr.
_SECOND_LEVELS = {
    "ac",
    "co",
    "com",
    "edu",
    "go",
    "gob",
    "gouv",
    "gov",
    "ltd",
    "mil",
    "ne",
    "net",
    "nom",
    "or",
    "org",
    "pe",
    "plc",
    "re",
    "sch",
}
_HOSTING = {
    "amazonaws.com",
    "azurewebsites.net",
    "cloudfront.net",
    "fly.dev",
    "github.io",
    "herokuapp.com",
    "netlify.app",
    "ngrok.app",
    "ngrok.io",
    "onrender.com",
    "pages.dev",
    "railway.app",
    "run.app",
    "vercel.app",
    "workers.dev",
}


@dataclass(frozen=True)
class _Icon:
    address: str
    # The length of a side in pixels as the site says it, 0 when it does not.
    side: int = 0


def _is_shared(host: str) -> bool:
    labels = host.split(".")
    if len(labels) == 1 or host in _HOSTING:
        return True
    return len(labels) == 2 and len(labels[1]) == 2 and labels[0] in _SECOND_LEVELS


def list_hosts(host: str) -> list[str]:
    """The host, and those above it that belong to the same owner."""
    hosts = [host]
    try:
        ipaddress.ip_address(host)
    except ValueError:
        while not _is_shared(parent := hosts[-1].partition(".")[2]):
            hosts.append(parent)
    return hosts


def _read_side(sizes: Any) -> int:
    """Of "16x16 32x32", or of a list of such. "any" says nothing."""
    words = " ".join(sizes) if isinstance(sizes, list) else str(sizes or "")
    sides = [word.lower().partition("x")[0] for word in words.split()]
    return max((int(side) for side in sides if side.isdecimal()), default=0)


def _read_icons(entries: Any, base: str) -> Iterator[_Icon]:
    """The "icons" of an MCP server or of a web manifest."""
    for entry in entries if isinstance(entries, list) else []:
        # A "maskable" or "monochrome" one is made to be cut or coloured.
        if (
            isinstance(entry, dict)
            and isinstance(entry.get("src"), str)
            and "any" in str(entry.get("purpose") or "any").split()
        ):
            yield _Icon(urljoin(base, entry["src"]), _read_side(entry.get("sizes")))


class _Head(HTMLParser):
    """The icons and the manifest that a page names."""

    def __init__(self, page: str):
        super().__init__()
        self._base, self.icons, self.manifest = page, [], None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        values = dict(attrs)
        rel, href = (values.get("rel") or "").lower().split(), values.get("href")
        if tag != "link" or not href:
            return
        address = urljoin(self._base, href)
        if "manifest" in rel:
            self.manifest = address
        elif "icon" in rel or "apple-touch-icon" in rel:
            # One for a phone is 180 pixels wide unless it says otherwise.
            usual = 180 if "apple-touch-icon" in rel else 0
            self.icons.append(_Icon(address, _read_side(values.get("sizes")) or usual))


def _read_page(page: str, content: bytes) -> _Head:
    head = _Head(page)
    head.feed(content.decode("utf-8", "ignore"))
    return head


def _to_picture(data: bytes) -> str | None:
    """A square picture as a data address, or None when it is nothing of the kind."""
    from PIL import Image
    from PIL.IcoImagePlugin import IcoFile

    try:
        if data.startswith(b"\x00\x00\x01\x00"):
            icon = IcoFile(io.BytesIO(data))
            frame = icon.frame(0)  # The largest.
            # Before anything is unpacked: a picture within it may be larger than it says.
            if frame.size != icon.entry[0].dim:
                return None
            packed = io.BytesIO()
            frame.convert("RGBA").save(packed, "PNG")
            data = packed.getvalue()
        kind = media_type(data)
        if kind is None or len(data) > MOST_BYTES:
            return None
        with Image.open(io.BytesIO(data)) as picture:
            if picture.width != picture.height:
                return None
    except Exception as error:  # noqa: BLE001 - what a broken file raises is not said anywhere.
        logger.info("An icon could not be read: %r", error)
        return None
    return f"data:{kind};base64,{base64.b64encode(data).decode()}"


class _Finder:
    def __init__(self, client: Any, owned: str):
        # ``owned`` is the uppermost host of the owner of the MCP server.
        self._client, self._owned = client, owned

    async def _get(self, address: str, *, whole: bool = True) -> tuple[str, bytes] | None:
        """Where it was in the end, and what is there. ``whole``: nothing if it is too large."""
        if urlsplit(address).scheme not in ("http", "https"):
            return None
        content = b""
        try:
            async with self._client.stream("GET", address, follow_redirects=True) as response:
                if not response.is_success:
                    return None
                async for part in response.aiter_bytes():
                    content += part
                    if len(content) > MOST_BYTES:
                        if whole:
                            return None
                        break
                return str(response.url), content
        except Exception as error:  # noqa: BLE001 - another icon may still do.
            logger.info("No icon from %s: %r", address, error)
            return None

    async def _load(self, icon: _Icon) -> str | None:
        if icon.address.startswith("data:"):
            try:
                data = base64.b64decode(icon.address.partition(",")[2], validate=True)
            except binascii.Error:
                return None
        else:
            found = await self._get(icon.address)
            if found is None:
                return None
            data = found[1]
        return await asyncio.to_thread(_to_picture, data)

    async def _load_best(self, icons: list[_Icon]) -> str | None:
        for icon in sorted(icons, key=lambda one: one.side, reverse=True):
            if picture := await self._load(icon):
                return picture
        return None

    async def named(self, entries: Any, address: str) -> str | None:
        return await self._load_best(list(_read_icons(entries, address)))

    async def of_site(self, site: str) -> str | None:
        icons = []
        found = await self._get(site, whole=False)
        # A page elsewhere, such as the sign-in of a company, has the icon of somebody else.
        if found and self._owned in list_hosts(urlsplit(found[0]).hostname or ""):
            head = await asyncio.to_thread(_read_page, *found)
            icons = head.icons
            if head.manifest and (manifest := await self._get(head.manifest)):
                icons += _read_manifest(*manifest)
        return await self._load_best(icons) or await self._load(
            _Icon(urljoin(site, "/favicon.ico"))
        )


def _read_manifest(address: str, content: bytes) -> list[_Icon]:
    try:
        manifest = json.loads(content)
    except ValueError:
        return []
    entries = manifest.get("icons") if isinstance(manifest, dict) else None
    return list(_read_icons(entries, address))


async def find_icon(address: str, named: Any) -> str | None:
    """A picture for the MCP server at ``address``, as a data address.

    ``named`` is what it says of its icons itself. None when there is no picture, or none in
    time: a check of the server never fails for it.
    """
    if sys.version_info < (3, 11):
        return None  # The HTTP client comes with the package for the sign-in, see ``login.py``.
    from .public_client import public_client

    parts = urlsplit(address)
    hosts = list_hosts(parts.hostname or "")
    sites = [f"{parts.scheme}://{parts.netloc}/", *(f"https://{one}/" for one in hosts[1:])]
    loop = asyncio.get_running_loop()
    end = loop.time() + _MOST_SECONDS
    async with public_client() as client:
        finder = _Finder(client, hosts[-1])
        # All at once, so that one that hangs takes no time from the next. The first one counts.
        tasks = [
            asyncio.create_task(one)
            for one in (finder.named(named, address), *map(finder.of_site, sites))
        ]
        try:
            for task in tasks:
                await asyncio.wait({task}, timeout=max(0, end - loop.time()))
                if task.done() and not task.exception() and task.result():
                    return task.result()
        finally:
            for task in tasks:
                task.cancel()
            await asyncio.gather(*tasks, return_exceptions=True)
    return None
