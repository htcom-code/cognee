import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import MembersWidget from "../elements/MembersWidget";
import HistoryCard from "../elements/HistoryCard";
import JoinRequests from "../elements/JoinRequests";
import type { Team } from "@/modules/permissions/teams";

const mockFetch = jest.fn();
let mockTeam: string | null = "t-1";
jest.mock("@/modules/tenant/TenantContext", () => ({ localInstance: { fetch: (...args: unknown[]) => mockFetch(...args) } }));
jest.mock("@/modules/tenant/TenantProvider", () => ({
  useCogniInstance: () => ({ localInstance: { fetch: mockFetch } }),
  useTenant: () => ({ tenant: { tenant_id: mockTeam ?? "local", tenant_name: "Docs" } }),
}));
jest.mock("@/modules/users/useLocalUser", () => ({ useLocalUser: () => ({ data: { email: "me@example.com", is_superuser: false } }) }));
jest.mock("@/utils/isCloudEnvironment", () => ({ __esModule: true, default: () => false }));
jest.mock("@/utils/reloadPage", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("@/utils/memberNotifications", () => ({ notifySuccess: jest.fn() }));
jest.mock("@/utils/notifyError", () => ({ notifyError: jest.fn() }));

const ACCOUNT = {
  id: "me", email: "me@example.com", status: "approved", reason: null as string | null, approval_required: true, team_id: "t-1" as string | null,
  is_administrator: false, waiting_accounts: null as number | null, waiting_team_requests: null as number | null,
};
const TEAM: Team = { id: "t-1", name: "Docs", isOwner: true, access: "admin", memberCount: 1, waitingRequests: 1 };
const PEOPLE = [
  { id: "p-1", email: "admin@example.com", status: "approved", is_administrator: true, since: null, reason: null, requested_teams: [] },
  { id: "p-2", email: "new@example.com", status: "waiting", is_administrator: false, since: "2026-12-25T00:00:00Z", reason: null, message: "Hello", requested_teams: [{ id: "t-1", name: "Docs" }, { id: "t-2", name: "Ops" }] },
  { id: "p-3", email: "no@example.com", status: "rejected", is_administrator: false, since: null, reason: null, requested_teams: [] },
  { id: "p-4", email: "member@example.com", status: "approved", is_administrator: false, since: null, reason: null, requested_teams: [] },
];
const KEY = "abcd1234" + "e".repeat(56);
const SYSTEM = {
  id: "s-1", name: "Jira", status: "active", team_id: "t-1", team: "Docs", access: "read", api_access: false, renews_keys: false,
  keys: [{ id: "k-1", name: "first", label: "abcd1234****", created_at: null, last_used_at: null }],
};
const REQUEST = { id: "r-1", email: "asks@example.com", state: "waiting", created_at: "2026-12-25T00:00:00Z", message: "Let me in", reason: null };
const EVENT = { id: 1, created_at: "2026-12-25T00:00:00Z", action: "team_accepted", user_email: "in@example.com", actor_email: "owner@example.com", team: "Docs", access: "read", reason: "Welcome", via: "mcp" };

interface Server { account?: Partial<typeof ACCOUNT>; people?: object[]; accepts?: boolean; requests?: object[]; mine?: object[]; joinable?: object[]; teams?: object[]; failing?: boolean; system?: object[]; mcpReady?: boolean; agents?: object[]; members?: object[] }

function open(page: ReactElement, { account = {}, people = PEOPLE, accepts = true, requests = [REQUEST], mine = [], joinable = [], teams = [], failing, system = [SYSTEM], mcpReady = true, agents = [], members = [] }: Server = {}): void {
  mockFetch.mockImplementation(async (url: string, options: RequestInit = {}) => {
    if (failing && options.method) throw new Error("Refused by the server");
    const path = url.split("?")[0];
    const body = path === "/v1/account" ? { ...ACCOUNT, ...account }
      : path === "/v1/accounts" ? { accounts: people, datasets_without_team: 0 }
      : path === "/v1/system-accounts" ? { accounts: system, mcp_ready: mcpReady }
      : path === "/v1/system-accounts/teams" ? [{ id: "t-1", name: "Docs" }, { id: "t-2", name: "Ops" }]
      : path.endsWith("/keys") ? { id: "k-2", key: KEY }
      : path.endsWith("/agents") ? agents
      : path.endsWith("/users") ? members
      : path.endsWith("/history") ? { total: 1, events: [EVENT] }
      : path === "/v1/account/teams" ? joinable
      : path === "/v1/account/team-requests" ? mine
      : path.endsWith("/requests") ? { accepts, requests }
      : path.endsWith("/tenants/me") ? teams : [];
    return { json: async () => body };
  });
  render(<MantineProvider><QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider></MantineProvider>);
}
const changes = () => mockFetch.mock.calls.filter(([, options]) => options?.method)
  .map(([url, { method, body }]) => [method, url, body && JSON.parse(body)]);

beforeEach(() => { mockTeam = "t-1"; });

describe("system accounts", () => {
  it("is marked among the members, and never an admin", async () => {
    const members = [{ id: "s-1", email: "system-1@cognee.system", name: "Jira", kind: "system", is_owner: false, access: "read", mcp_scope: null }];
    open(<MembersWidget team={TEAM} />, { members, agents: [{ id: "a-1", name: "helper", created_by: "member@example.com" }] });
    expect((await screen.findByText("Jira")).textContent).toBe("Jira · system account");
    const access = screen.getByRole("combobox", { name: "Access of Jira" });
    expect(within(access).queryByRole("option", { name: "Admin" })).not.toBeInTheDocument();
    expect(screen.queryByText("system-1@cognee.system")).not.toBeInTheDocument();
    expect(screen.getByText(/choose the account in its Share dialog/)).toBeInTheDocument();
    const agent = (await screen.findByText("helper")).closest("tr") as HTMLElement;
    expect(within(agent).getByText("member@example.com")).toBeInTheDocument();
  });
});

describe("requests and history", () => {
  it("accepts a request to read only", async () => {
    open(<JoinRequests teamId="t-1" />);
    fireEvent.click(await screen.findByRole("button", { name: "Accept asks@example.com" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.change(within(dialog).getByRole("combobox", { name: "Access" }), { target: { value: "read" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Accept" }));

    await waitFor(() => expect(changes()).toEqual([["POST", "/v1/permissions/tenants/t-1/requests/r-1/accept", { access: "read", reason: null }]]));
  });

  it("points to the setting while nobody can ask", async () => {
    open(<JoinRequests teamId="t-1" />, { accepts: false, requests: [] });
    expect(await screen.findByText(/Nobody can ask to join now/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("checkbox", { name: "People can ask to join this team" }));

    await waitFor(() => expect(changes()).toEqual([["PUT", "/v1/permissions/tenants/t-1/requests", { accepts: true }]]));
  });

  it("shows the history of the team", async () => {
    open(<HistoryCard teamId="t-1" />);
    const row = (await screen.findByText("Request accepted (Read only)")).closest("tr") as HTMLElement;
    expect(within(row).getByText("in@example.com")).toBeInTheDocument();
    expect(within(row).getByText("owner@example.com (MCP)")).toBeInTheDocument();
    expect(mockFetch.mock.calls.map(([url]) => url)).toContain("/v1/permissions/tenants/t-1/history?limit=20&offset=0");
  });
});
