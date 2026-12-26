import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import AgentsSection from "../AgentsSection";

const mockFetch = jest.fn();
let mockConnected: Record<string, boolean> = {};
jest.mock("@/modules/tenant/TenantProvider", () => ({
  useCogniInstance: () => ({ localInstance: { fetch: mockFetch } }),
  useTenant: () => ({ tenant: { tenant_id: "t-1", tenant_name: "Example" } }),
}));
jest.mock("@/utils/isCloudEnvironment", () => ({ __esModule: true, default: () => false }));
jest.mock("../useAgentConnectionStatus", () => ({ useAgentConnectionStatus: () => ({ connected: mockConnected, lastSeenAt: {}, running: new Set(), loading: false }) }));
jest.mock("@/ui/elements/AgentSetupModal", () => ({ AgentSetupModal: () => null }));

const ADDRESS = "https://brain.example.com/mcp";

function open(mcp: { server_url: string | null; browser_sign_in: boolean } | null): void {
  mockFetch.mockImplementation(async () => {
    if (!mcp) throw new Error("Down");
    return { json: async () => ({ ...mcp, tools: [], access: "write", scope: "write", enabled: true, default_scope: "write" }) };
  });
  render(<QueryClientProvider client={new QueryClient()}><AgentsSection /></QueryClientProvider>);
}

beforeEach(() => { mockConnected = { "claude-code": false, codex: false }; });

it("explains the sign-in address of the server instead of the steps for each agent", async () => {
  open({ server_url: ADDRESS, browser_sign_in: true });
  expect(await screen.findByText(`claude mcp add --transport http cognee ${ADDRESS}`)).toBeInTheDocument();
  expect(screen.queryByText("Cursor")).not.toBeInTheDocument();
  expect(mockFetch).toHaveBeenCalledWith("/v1/permissions/mcp?tenant_id=t-1");
});

it("keeps the card of a plugin that is connected", async () => {
  mockConnected = { "claude-code": true, codex: false, cursor: true };
  open({ server_url: ADDRESS, browser_sign_in: true });
  expect(await screen.findByRole("button", { name: /Claude Code/ })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: /Codex|Cursor|Cline/ })).not.toBeInTheDocument();
});

it.each([[null, true], [ADDRESS, false]])("keeps the steps for each agent on a server without it (%s, %s)", async (server_url, browser_sign_in) => {
  open({ server_url, browser_sign_in });
  expect(await screen.findByText("Cursor")).toBeInTheDocument();
  expect(screen.queryByText("Connect an AI tool")).not.toBeInTheDocument();
});

it("shows neither when the server does not say", async () => {
  open(null);
  expect(await screen.findByRole("alert")).toHaveTextContent("The MCP settings could not be loaded.");
  expect(screen.queryByText("Cursor")).not.toBeInTheDocument();
});
