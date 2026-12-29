"""HTTP for MCP servers, which connects only to public addresses.

An administrator types the address, but the server at it names further ones (its sign-in), so
every connection is checked where it is opened, as in ``web_scraper/public_http_transport.py``.
That one is for ``httpx``; the MCP library uses ``httpx2``.
"""

import httpcore2
import httpx2

from cognee.modules.integrations.outbound import require_outbound_http
from cognee.tasks.web_scraper.ssrf_protection import SSRFProtectionError, resolve_public_host

# How long one answer may take. A tool that searches may need a while.
_TIMEOUT = httpx2.Timeout(60, connect=15)


class _PublicBackend(httpcore2.AsyncNetworkBackend):
    def __init__(self) -> None:
        self._backend = httpcore2.AnyIOBackend()

    async def connect_tcp(self, host, port, timeout=None, local_address=None, socket_options=None):
        try:
            addresses = await resolve_public_host(host)
        except SSRFProtectionError as error:
            raise httpcore2.ConnectError(str(error)) from error
        for index, address in enumerate(addresses):
            try:
                return await self._backend.connect_tcp(
                    str(address),
                    port,
                    timeout=timeout,
                    local_address=local_address,
                    socket_options=socket_options,
                )
            except (httpcore2.ConnectError, httpcore2.ConnectTimeout):
                if index == len(addresses) - 1:
                    raise
        raise httpcore2.ConnectError("The host has no address")

    async def connect_unix_socket(self, path, timeout=None, socket_options=None):
        raise httpcore2.ConnectError("A Unix socket is no address of an MCP server")

    async def sleep(self, seconds: float) -> None:
        await self._backend.sleep(seconds)


class _PublicTransport(httpx2.AsyncHTTPTransport):
    def __init__(self) -> None:
        # A proxy of the environment would resolve the name itself, past the check.
        super().__init__(trust_env=False)
        # httpx2 has no argument for it. ``test_mcp_public_client.py`` covers this.
        self._pool._network_backend = _PublicBackend()

    async def handle_async_request(self, request):
        require_outbound_http("MCP")
        return await super().handle_async_request(request)


def public_client(auth: httpx2.Auth | None = None) -> httpx2.AsyncClient:
    return httpx2.AsyncClient(transport=_PublicTransport(), timeout=_TIMEOUT, auth=auth)
