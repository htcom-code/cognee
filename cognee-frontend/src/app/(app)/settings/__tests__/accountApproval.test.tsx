import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import { toAccount } from "@/modules/accounts/accounts";
import AccountGate from "@/ui/layout/AccountGate";
import reloadPage from "@/utils/reloadPage";
import { notifyError } from "@/utils/notifyError";
import AccountsWidget from "../elements/AccountsWidget";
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
const gate = (account: Partial<typeof ACCOUNT>) => <AccountGate account={toAccount({ ...ACCOUNT, ...account })} />;

beforeEach(() => { mockTeam = "t-1"; });

describe("the page before the app opens", () => {
  it("lets a waiting person ask for several teams at once", async () => {
    const waiting = { status: "waiting", team_id: null };
    open(gate(waiting), { account: waiting, joinable: [{ id: "t-1", name: "Docs" }, { id: "t-2", name: "Ops" }] });
    expect(screen.getByRole("heading", { name: "Your account is waiting for approval" })).toBeInTheDocument();
    const send = await screen.findByRole("button", { name: "Send request" });
    expect(send).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox", { name: "Docs" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Ops" }));
    fireEvent.change(screen.getByLabelText("Message to the team (optional)"), { target: { value: "Hi" } });
    fireEvent.click(send);

    await waitFor(() => expect(changes()).toEqual([["POST", "/v1/account/team-requests", { teamIds: ["t-1", "t-2"], message: "Hi" }]]));
    expect(reloadPage).not.toHaveBeenCalled();
  });

  it("shows a rejected person why, and lets them only ask again", async () => {
    const rejected = { status: "rejected", team_id: null, reason: "Who are you?" };
    open(gate(rejected), { account: rejected });
    expect(screen.getByText("Reason: Who are you?")).toBeInTheDocument();
    expect(screen.queryByText("My teams and requests")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Ask again" }));

    await waitFor(() => expect(reloadPage).toHaveBeenCalled());
    expect(changes()).toEqual([["POST", "/v1/account/request", { message: null }]]);
  });

  it("opens the app when the decision comes while it is shown", async () => {
    open(gate({ status: "waiting", team_id: null }), { account: { status: "approved", team_id: "t-1" } });
    await waitFor(() => expect(reloadPage).toHaveBeenCalled());
  });

  it("lists the answers and withdraws a request that waits", async () => {
    mockTeam = null;
    const mine = [
      { id: "r-1", team: "Docs", team_id: "t-1", state: "waiting", created_at: "2026-12-25T00:00:00Z", reason: null },
      { id: "r-2", team: "Ops", team_id: "t-2", state: "rejected", created_at: "2026-12-24T00:00:00Z", reason: "Not yet" },
    ];
    open(gate({ team_id: null }), { account: { team_id: null }, mine, joinable: [{ id: "t-1", name: "Docs" }, { id: "t-2", name: "Ops" }] });
    expect(screen.getByRole("heading", { name: "You are not in a team yet" })).toBeInTheDocument();
    expect(await screen.findByText("Not yet")).toBeInTheDocument();
    // One that waits is not asked twice; one that said no is.
    expect(await screen.findByRole("checkbox", { name: "Ops" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "Docs" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Withdraw the request to Docs" }));

    await waitFor(() => expect(changes()).toEqual([["DELETE", "/v1/account/team-requests/r-1", undefined]]));
  });

  it("lets an administrator without a team decide about accounts", async () => {
    mockTeam = null;
    const administrator = { team_id: null, is_administrator: true };
    open(gate(administrator), { account: administrator });
    expect(await screen.findByRole("button", { name: "Approve new@example.com" })).toBeInTheDocument();
  });
});

describe("accounts", () => {
  const ADMINISTRATOR = { is_administrator: true };

  it("approves with a reason, naming the state that was seen", async () => {
    open(<AccountsWidget />, { account: ADMINISTRATOR });
    fireEvent.click(await screen.findByRole("button", { name: "Approve new@example.com" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve new@example.com?" });
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Welcome" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));

    await waitFor(() => expect(changes()).toEqual([["POST", "/v1/accounts/p-2/approve", { reason: "Welcome", seen: "waiting" }]]));
  });

  it("approves a refused account and blocks an approved one", async () => {
    open(<AccountsWidget />, { account: ADMINISTRATOR });
    fireEvent.click(await screen.findByRole("button", { name: "Approve no@example.com" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve" }));
    await waitFor(() => expect(changes()).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Block member@example.com" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Block member@example.com" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Block member@example.com?" })).getByRole("button", { name: "Block" }));

    await waitFor(() => expect(changes()).toEqual([
      ["POST", "/v1/accounts/p-3/approve", { reason: null, seen: "rejected" }],
      ["POST", "/v1/accounts/p-4/block", { reason: null }],
    ]));
  });

  it("names an administrator, and offers no way to lose the last one", async () => {
    open(<AccountsWidget />, { account: ADMINISTRATOR });
    fireEvent.click(await screen.findByRole("button", { name: "Make member@example.com administrator" }));
    const dialog = await screen.findByRole("dialog");
    // What it allows is said before.
    expect(within(dialog).getByText(/open graphs of other people's datasets/)).toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox")).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Make administrator" }));

    await waitFor(() => expect(changes()).toEqual([["PUT", "/v1/accounts/p-4/administrator", undefined]]));
    expect(screen.queryByRole("button", { name: "Block admin@example.com" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove administrator admin@example.com" })).not.toBeInTheDocument();
  });

  it("asks the server for nothing when the person is no administrator", async () => {
    open(<AccountsWidget />);
    expect(await screen.findByText("The administrators of this server manage this.")).toBeInTheDocument();
    expect(mockFetch.mock.calls.map(([url]) => url)).toEqual(["/v1/account"]);
  });

  it("shows the server's reason when a decision is refused", async () => {
    open(<AccountsWidget />, { account: ADMINISTRATOR, failing: true });
    fireEvent.click(await screen.findByRole("button", { name: "Reject new@example.com" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Accounts not updated", new Error("Refused by the server"), expect.any(Function)));
  });
});

describe("system accounts", () => {
  const ADMINISTRATOR = { account: { is_administrator: true } };

  it("creates one in the chosen team, reading unless said otherwise", async () => {
    open(<AccountsWidget />, { ...ADMINISTRATOR, system: [] });
    fireEvent.change(await screen.findByLabelText("Name, for example System"), { target: { value: " System " } });
    await screen.findByRole("option", { name: "Ops" });
    fireEvent.change(screen.getByRole("combobox", { name: "Team" }), { target: { value: "t-2" } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));

    await waitFor(() => expect(changes()).toEqual([["POST", "/v1/system-accounts", { name: "System", teamId: "t-2", access: "read" }]]));
  });

  it("shows a new key once, until the dialog is closed", async () => {
    open(<AccountsWidget />, ADMINISTRATOR);
    fireEvent.click(await screen.findByRole("button", { name: "Issue a key for Jira" }));
    const dialog = await screen.findByRole("dialog", { name: "New key for Jira" });
    expect(within(dialog).getByText(KEY)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "I have copied it" }));

    await waitFor(() => expect(screen.queryByText(KEY)).not.toBeInTheDocument());
    expect(screen.getByText("abcd1234****")).toBeInTheDocument();
  });

  it("switches the API on for one account", async () => {
    open(<AccountsWidget />, ADMINISTRATOR);
    const account = await screen.findByRole("group", { name: "Jira" });
    expect(within(account).getByRole("checkbox", { name: "API as well" })).not.toBeChecked();
    expect(within(account).getByRole("checkbox", { name: "May renew its own keys" })).not.toBeChecked();
    fireEvent.click(within(account).getByRole("checkbox", { name: "API as well" }));

    await waitFor(() => expect(changes()).toEqual([["PATCH", "/v1/system-accounts/s-1", { apiAccess: true }]]));
  });

  it.each([
    ["Block", "Block Jira?", ["POST", "/v1/accounts/s-1/block", {}]],
    ["Delete", "Delete Jira?", ["DELETE", "/v1/system-accounts/s-1", undefined]],
    ["Revoke the key first of Jira", "Revoke the key first?", ["DELETE", "/v1/system-accounts/s-1/keys/k-1", undefined]],
  ])("asks before: %s", async (button, question, expected) => {
    open(<AccountsWidget />, ADMINISTRATOR);
    const account = await screen.findByRole("group", { name: "Jira" });
    fireEvent.click(within(account).getByRole("button", { name: button }));
    const dialog = await screen.findByRole("dialog", { name: question });
    expect(changes()).toEqual([]);
    const buttons = within(dialog).getAllByRole("button");
    fireEvent.click(buttons[buttons.length - 1]);

    await waitFor(() => expect(changes()).toEqual([expected]));
  });

  it("says when the server cannot recognise its MCP server", async () => {
    open(<AccountsWidget />, { ...ADMINISTRATOR, mcpReady: false });
    expect(await screen.findByText(/MCP_SERVER_SECRET is not set/)).toBeInTheDocument();
  });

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

describe("somebody in no team who has or may create one", () => {
  const nowhere = { team_id: null };

  it("chooses the team to work in", async () => {
    mockTeam = null;
    open(gate(nowhere), { account: nowhere, teams: [{ id: "t-1", name: "Docs", is_owner: false, access: "write" }] });
    fireEvent.change(await screen.findByRole("combobox", { name: "Working in" }), { target: { value: "t-1" } });

    await waitFor(() => expect(reloadPage).toHaveBeenCalled());
    expect(changes()).toEqual([["POST", "/v1/permissions/tenants/select", { tenantId: "t-1" }]]);
  });

  it("works in the team they create", async () => {
    mockTeam = null;
    open(gate(nowhere), { account: nowhere, teams: [{ id: "t-1", name: "Docs", is_owner: true, access: "admin" }] });
    fireEvent.change(await screen.findByLabelText("Name of the new team"), { target: { value: "Ops" } });
    fireEvent.click(screen.getByRole("button", { name: "Create team" }));

    await waitFor(() => expect(reloadPage).toHaveBeenCalled());
    expect(changes()).toEqual([["POST", "/v1/permissions/tenants?tenant_name=Ops&select=true", undefined]]);
  });
});
