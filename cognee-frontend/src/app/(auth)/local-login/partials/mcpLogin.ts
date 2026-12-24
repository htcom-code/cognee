/**
 * The query of the backend's /mcp-login route when it sent the browser here to
 * log in first. The login then goes back there and not to the app. The backend
 * checks it: whatever stands in it, the browser stays on that route.
 */
export function getMcpLogin(): string | null {
  return new URLSearchParams(window.location.search).get("mcp_login");
}
