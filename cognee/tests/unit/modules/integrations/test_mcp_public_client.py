"""The sign-in at an MCP server reaches no address inside the server's own network."""

import asyncio
import socket

import pytest

httpx2 = pytest.importorskip("httpx2")

from cognee.modules.integrations.mcp import public_client as module  # noqa: E402
from cognee.modules.integrations.outbound import OutboundHttpDisabledError  # noqa: E402


@pytest.fixture
def seen(monkeypatch):
    """The addresses that a connection was opened to."""
    seen = []

    async def connect_tcp(self, host, port, **_):
        seen.append((host, port))
        raise module.httpcore2.ConnectError("closed")

    monkeypatch.setattr(module.httpcore2.AnyIOBackend, "connect_tcp", connect_tcp)
    return seen


def _resolve_to(monkeypatch, *addresses):
    async def getaddrinfo(self, host, port, **_):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", (one, 0)) for one in addresses]

    monkeypatch.setattr(asyncio.BaseEventLoop, "getaddrinfo", getaddrinfo)
    monkeypatch.setattr(
        socket,
        "getaddrinfo",
        lambda *_, **__: [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", (one, 0)) for one in addresses
        ],
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("address", ["127.0.0.1", "10.0.0.7", "169.254.169.254"])
async def test_a_name_inside_the_network_is_not_connected_to(monkeypatch, seen, address):
    _resolve_to(monkeypatch, address)
    async with module.public_client() as client:
        with pytest.raises(httpx2.ConnectError):
            await client.get("https://wiki.example/")
    assert seen == []


@pytest.mark.asyncio
async def test_the_connection_goes_to_the_address_that_was_checked(monkeypatch, seen):
    _resolve_to(monkeypatch, "93.184.216.34")
    monkeypatch.setenv("HTTPS_PROXY", "http://127.0.0.1:3128")
    async with module.public_client() as client:
        with pytest.raises(httpx2.ConnectError):
            await client.get("https://wiki.example/")
    assert seen == [("93.184.216.34", 443)]


@pytest.mark.asyncio
async def test_nothing_is_sent_when_the_server_may_not_go_out(monkeypatch, seen):
    monkeypatch.setenv("ALLOW_HTTP_REQUESTS", "false")
    async with module.public_client() as client:
        with pytest.raises(OutboundHttpDisabledError):
            await client.get("https://wiki.example/")
    assert seen == []
