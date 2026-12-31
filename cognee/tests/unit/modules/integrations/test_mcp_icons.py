"""Finding a picture for an MCP server at itself and at the web sites of its hosts."""

import asyncio
import base64
import io
import json

import pytest
from PIL import Image

httpx2 = pytest.importorskip("httpx2")

from cognee.modules.integrations.mcp import icons, public_client  # noqa: E402

ADDRESS = "https://mcp.wiki.example/mcp"


def _picture(kind="PNG", size=(64, 64), color="red"):
    file = io.BytesIO()
    options = {"sizes": [(16, 16), (32, 32)]} if kind == "ICO" else {}
    Image.new("RGB", size, color).save(file, kind, **options)
    return file.getvalue()


@pytest.fixture
def web(monkeypatch):
    """What stands at an address: content, a status, an address it leads to, or None to hang."""
    web = {}

    async def answer(request):
        found = web.get(str(request.url), 404)
        if found is None:
            await asyncio.sleep(60)
        if isinstance(found, int):
            return httpx2.Response(found)
        if isinstance(found, str) and found.startswith("https://"):
            return httpx2.Response(302, headers={"Location": found})
        return httpx2.Response(200, content=found)

    monkeypatch.setattr(
        public_client,
        "public_client",
        lambda: httpx2.AsyncClient(transport=httpx2.MockTransport(answer)),
    )
    return web


async def _find(named=None, address=ADDRESS):
    """The picture that was found, opened."""
    found = await icons.find_icon(address, named)
    if found is None:
        return None
    kind, _, data = found.partition(";base64,")
    picture = Image.open(io.BytesIO(base64.b64decode(data)))
    assert kind == f"data:image/{picture.format.lower()}"
    return picture


@pytest.mark.asyncio
async def test_what_the_server_names_comes_before_its_site(web):
    web["https://cdn.example/s.png"] = _picture(size=(32, 32))
    web["https://cdn.example/l.webp"] = _picture("WEBP", (96, 96))
    web["https://cdn.example/x.svg"] = b"<svg/>"
    web["https://mcp.wiki.example/favicon.ico"] = _picture()
    named = [
        {"src": "https://cdn.example/s.png", "sizes": ["32x32"]},
        {"src": "https://cdn.example/x.svg", "sizes": ["512x512"]},
        {"src": "https://cdn.example/l.webp", "sizes": ["96x96"]},
    ]
    assert (await _find(named)).size == (96, 96)
    inline = "data:image/png;base64," + base64.b64encode(_picture(size=(8, 8))).decode()
    assert (await _find([{"src": inline}])).size == (8, 8)


@pytest.mark.asyncio
@pytest.mark.parametrize("named", [None, "x", [1, {}, {"src": 3}, {"src": "file:///etc/hosts"}]])
async def test_the_page_and_the_manifest_of_the_site_name_icons(web, named):
    web["https://mcp.wiki.example/"] = (
        b'<link rel="shortcut icon" href="/a.png" sizes="16x16">'
        b"<link rel=apple-touch-icon href=b.png><link rel=manifest href=/m.json><link rel=icon>"
    )
    web["https://mcp.wiki.example/a.png"] = _picture(size=(16, 16))
    web["https://mcp.wiki.example/b.png"] = _picture(size=(180, 180))
    assert (await _find(named)).size == (180, 180)
    entries = [
        {"src": "c.png", "sizes": "256x256"},
        {"src": "d.png", "sizes": "512x512", "purpose": "maskable"},
    ]
    web["https://mcp.wiki.example/m.json"] = json.dumps({"icons": entries}).encode()
    web["https://mcp.wiki.example/c.png"] = _picture("JPEG", (256, 256))
    web["https://mcp.wiki.example/d.png"] = _picture(size=(512, 512))
    assert (await _find(named)).size == (256, 256)


@pytest.mark.asyncio
async def test_an_ico_of_the_host_above_becomes_a_png(web):
    web["https://wiki.example/favicon.ico"] = _picture("ICO")
    found = await _find()
    assert (found.format, found.size) == ("PNG", (32, 32))


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "content",
    [
        _picture(size=(64, 60)),
        b"<svg/>",
        b"\x00\x00\x01\x00\x00\x00",
        b"\x89PNG\r\n\x1a\nrest",
        _picture("ICO")[:60],
        _picture() + b"x" * 1_000_000,
    ],
)
async def test_what_is_no_square_picture_of_the_allowed_size_is_left_out(web, content):
    web["https://mcp.wiki.example/favicon.ico"] = content
    assert await _find() is None


@pytest.mark.asyncio
async def test_a_page_of_somebody_else_is_not_read(web):
    web["https://mcp.wiki.example/"] = "https://sign-in.example/"
    web["https://sign-in.example/"] = b'<link rel=icon href="/i.png">'
    web["https://sign-in.example/i.png"] = _picture()
    assert await _find() is None
    web["https://mcp.wiki.example/"] = "https://www.wiki.example/"
    web["https://www.wiki.example/"] = b'<link rel=icon href="https://sign-in.example/i.png">'
    assert await _find() is not None


@pytest.mark.asyncio
async def test_a_site_that_hangs_takes_no_time_from_the_next(web, monkeypatch):
    monkeypatch.setattr(icons, "_MOST_SECONDS", 0.5)
    web["https://mcp.wiki.example/"] = None
    web["https://wiki.example/favicon.ico"] = _picture()
    assert await _find() is not None
    web["https://wiki.example/"] = None
    assert await _find() is None


@pytest.mark.asyncio
async def test_no_address_inside_the_network_is_reached(monkeypatch):
    async def connect_tcp(*_, **__):
        raise AssertionError("connected")

    monkeypatch.setattr(public_client.httpcore2.AnyIOBackend, "connect_tcp", connect_tcp)
    named = [{"src": "http://169.254.169.254/i.png"}]
    assert await _find(named, "https://127.0.0.1/mcp") is None


@pytest.mark.parametrize(
    "host, hosts",
    [
        ("mcp.notion.com", ["mcp.notion.com", "notion.com"]),
        ("a.b.wiki.co.kr", ["a.b.wiki.co.kr", "b.wiki.co.kr", "wiki.co.kr"]),
        ("wiki.com", ["wiki.com"]),
        ("wiki.fly.dev", ["wiki.fly.dev"]),
        ("mcp.linear.app", ["mcp.linear.app", "linear.app"]),
        ("10.1.2.3", ["10.1.2.3"]),
        ("localhost", ["localhost"]),
    ],
)
def test_only_hosts_of_the_same_owner_are_asked(host, hosts):
    assert icons.list_hosts(host) == hosts
