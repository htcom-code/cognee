import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import LlmWidget from "../elements/LlmWidget";
import McpWidget from "../elements/McpWidget";
import MembersWidget from "../elements/MembersWidget";
import TeamPage from "../elements/TeamPage";
import TeamShares from "../elements/TeamShares";
import TeamsWidget from "../elements/TeamsWidget";
import type { TeamTab } from "../elements/teamTabs";
import WorkingTeamRedirect from "../elements/WorkingTeamRedirect";
import type { Team } from "@/modules/permissions/teams";
import SettingsNavItem from "@/ui/layout/Navbar/SettingsNavItem";
import { notifyError } from "@/utils/notifyError";

const mockFetch = jest.fn();
let mockTenantId = "t-1";
const mockRouter = { push: jest.fn(), replace: jest.fn() };
let mockIsSuperuser = false;
jest.mock("@/modules/tenant/TenantProvider", () => ({
  useCogniInstance: () => ({ localInstance: { fetch: mockFetch } }),
  useTenant: () => ({ tenant: { tenant_id: mockTenantId, tenant_name: "Example" } }),
}));
jest.mock("@/modules/tenant/TenantContext", () => ({ localInstance: { fetch: (...args: unknown[]) => mockFetch(...args) } }));
jest.mock("next/navigation", () => ({ useRouter: () => mockRouter }));
jest.mock("@/modules/analytics", () => ({ TrackPageView: () => null }));
jest.mock("@/utils/isCloudEnvironment", () => ({ __esModule: true, default: () => false }));
jest.mock("@/modules/users/useLocalUser", () => ({ useLocalUser: () => ({ data: { email: "me@example.com", is_superuser: mockIsSuperuser } }) }));
jest.mock("@/utils/memberNotifications", () => ({ notifySuccess: jest.fn() }));
jest.mock("@/utils/notifyError", () => ({ notifyError: jest.fn() }));

const team = (id: string, isOwner: boolean, access: Team["access"], waitingRequests: number | null = null): Team =>
  ({ id, name: `Team ${id}`, isOwner, access, memberCount: access === "admin" ? 3 : null, waitingRequests: access === "admin" ? waitingRequests ?? 0 : null });
const OWNER = team("t-1", true, "admin");
const ADMIN = team("t-1", false, "admin");
const MEMBER = team("t-1", false, "write");
const MEMBERS = [
  { id: "u-1", email: "owner@example.com", is_owner: true, capabilities: [], parent_user_id: null, access: "admin", mcp_scope: null },
  { id: "u-2", email: "admin@example.com", is_owner: false, capabilities: ["manage_users"], parent_user_id: null, access: "admin", mcp_scope: null },
  { id: "u-3", email: "member@example.com", is_owner: false, capabilities: [], parent_user_id: null, access: "read", mcp_scope: "off" },
  { id: "u-4", email: "agent@example.com", is_owner: false, capabilities: [], parent_user_id: "u-3" },
];
const MCP = {
  server_url: "https://brain.example.com/mcp", browser_sign_in: true, access: "write", scope: "read", enabled: true, default_scope: "read",
  tools: [{ name: "recall", access: "read" }, { name: "remember", access: "write" }, { name: "select_team", access: "read" }, { name: "add_team_member", access: "admin" }],
};
const model = (name: string) => ({ provider: "example", model: name });
const LLM = {
  choices: [{ id: "local", label: "Local", ...model("small") }], analysis: null as string | null, answers: null as string | null,
  server: { analysis: model("base-analysis"), summaries: model("base"), answers: model("base-answers"), other: model("base"), embedding: model("embed") },
};

const SHARES: Record<string, object[]> = {
  read: [{ id: "d-1", name: "notes", ownerId: "u-3" }, { id: "d-2", name: "archive", ownerId: "u-9" }],
  write: [{ id: "d-1", name: "notes", ownerId: "u-3" }],
};

interface Server { failing?: string; mcp?: object; llm?: object; teams?: Team[]; approval?: boolean; administrator?: boolean }

function open(page: ReactElement, { failing, mcp = MCP, llm = LLM, teams = [], approval = false, administrator = false }: Server = {}): void {
  mockFetch.mockImplementation(async (url: string, options: RequestInit = {}) => {
    if (failing && options.method === failing) throw new Error("Refused by the server");
    const path = url.split("?")[0];
    const body = path === "/v1/account" ? { id: "me", approval_required: approval, is_administrator: administrator, waiting_accounts: 2, team_id: mockTenantId }
      : path.endsWith("/tenants/me") ? teams.map(({ id, name, isOwner, access, memberCount, waitingRequests }) => (
        { id, name, is_owner: isOwner, access, member_count: memberCount, waiting_requests: waitingRequests }))
      : path.endsWith("/permissions/tenants") ? { tenant_id: "t-new" }
      : path.endsWith("/principals/t-1/datasets") ? (SHARES[new URLSearchParams(url.split("?")[1]).get("permission_name") ?? ""] ?? [])
      : path.endsWith("/permissions/mcp") ? mcp
      : path.endsWith("/llm") ? llm
      : path.endsWith("/requests") ? { accepts: true, requests: [] }
      : path.endsWith("/history") ? { total: 0, events: [] }
      : path.endsWith("/users") ? MEMBERS : [];
    return { json: async () => body };
  });
  render(<MantineProvider><QueryClientProvider client={new QueryClient()}>{page}</QueryClientProvider></MantineProvider>);
}

function changes(): [string, string | undefined, unknown][] {
  return mockFetch.mock.calls
    .filter(([, options]) => options?.method)
    .map(([url, options]) => [url, options.method, options.body && JSON.parse(options.body)]);
}
const requested = () => mockFetch.mock.calls.map(([url]) => url);

beforeEach(() => { jest.clearAllMocks(); mockTenantId = "t-1"; mockIsSuperuser = false; });

describe("the menu", () => {
  const links = () => screen.getAllByRole("link").map((link) => link.textContent);
  const menu = <SettingsNavItem pathname="/settings/teams/t-2/llm" railed={false} />;

  it("counts the requests of every team one manages, and keeps the accounts to administrators", async () => {
    open(menu, { teams: [team("t-1", true, "admin", 1), team("t-2", false, "admin", 2), team("t-3", false, "read")], approval: true, administrator: true });
    await screen.findByRole("link", { name: "Accounts (2)" });
    await screen.findByRole("link", { name: "Teams (3)" });
    expect(links()).toEqual(["Teams (3)", "Accounts (2)"]);
  });

  it("has one entry for everybody else", async () => {
    open(menu, { teams: [MEMBER], approval: true });
    await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
    expect(links()).toEqual(["Teams"]);
  });
});

describe("the list of teams", () => {
  const cells = () => within(screen.getAllByRole("table")[0]).getAllByRole("row").slice(1)
    .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));

  it("shows one's level everywhere, and members and requests where one manages", async () => {
    open(<TeamsWidget />, { teams: [team("t-1", true, "admin", 0), team("t-2", false, "admin", 2), team("t-3", false, "read")], approval: true });
    await screen.findByRole("columnheader", { name: "Requests" });
    expect(cells()).toEqual([["Team t-1 · Working in", "Owner", "3", "0"], ["Team t-2", "Admin", "3", "2 waiting"], ["Team t-3", "Read only", "", ""]]);
    expect(screen.getByRole("link", { name: "Team t-2" })).toHaveAttribute("href", "/settings/teams/t-2");
    expect(screen.getByRole("link", { name: "2 waiting" })).toHaveAttribute("href", "/settings/teams/t-2/requests");
    expect(await screen.findByText("My teams and requests")).toBeInTheDocument();
  });

  it("tells a member who creates teams", async () => {
    open(<TeamsWidget />, { teams: [MEMBER] });
    expect(await screen.findByText(/can create teams\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create team" })).not.toBeInTheDocument();
    expect(cells()).toEqual([["Team t-1 · Working in", "Read and write"]]);
    expect(screen.queryByText("My teams and requests")).not.toBeInTheDocument();
  });

  it("creates a team and opens it, without working in it", async () => {
    open(<TeamsWidget />, { teams: [ADMIN] });
    fireEvent.change(await screen.findByLabelText("Name of the new team"), { target: { value: "R&D" } });
    fireEvent.click(screen.getByRole("button", { name: "Create team" }));

    await waitFor(() => expect(mockRouter.push).toHaveBeenCalledWith("/settings/teams/t-new"));
    expect(changes()).toEqual([["/v1/permissions/tenants?tenant_name=R%26D&select=false", "POST", undefined]]);
  });

  it("stays and shows the server's reason when a team is refused", async () => {
    open(<TeamsWidget />, { teams: [ADMIN], failing: "POST" });
    fireEvent.change(await screen.findByLabelText("Name of the new team"), { target: { value: "R&D" } });
    fireEvent.click(screen.getByRole("button", { name: "Create team" }));

    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Team not created", new Error("Refused by the server"), expect.any(Function)));
    expect(mockRouter.push).not.toHaveBeenCalled();
  });

  it("lets the server's administrator create the first team, and shows how to connect outside of teams", async () => {
    mockTenantId = "local";
    mockIsSuperuser = true;
    open(<TeamsWidget />, { mcp: { ...MCP, enabled: null, default_scope: null } });
    expect(await screen.findByRole("button", { name: "Create team" })).toBeInTheDocument();
    expect(screen.getByText("You are in no team.")).toBeInTheDocument();
    expect(await screen.findByText("Connect an AI tool")).toBeInTheDocument();
    expect(requested()).toContain("/v1/permissions/mcp");
  });
});

describe("the page of a team", () => {
  const tabs = () => within(screen.getByRole("navigation")).getAllByRole("link").map((link) => link.textContent);
  const OTHER = team("t-2", false, "admin", 1);

  it("shows an admin every tab, each at its own address", async () => {
    open(<TeamPage teamId="t-2" tab="members" />, { teams: [MEMBER, OTHER], approval: true });
    expect(await screen.findByRole("heading", { name: "Team t-2" })).toBeInTheDocument();
    expect(tabs()).toEqual(["Members", "Requests (1)", "Shared", "LLM", "MCP", "History"]);
    expect(screen.getByRole("link", { name: "LLM" })).toHaveAttribute("href", "/settings/teams/t-2/llm");
    expect(screen.getByRole("link", { name: "Members" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("Your access: Admin")).toBeInTheDocument();
    expect(screen.getByText(/You work in Example\./)).toBeInTheDocument();
  });

  it.each<[TeamTab, string]>([
    ["members", "/tenants/t-2/users"], ["requests", "/tenants/t-2/requests"], ["shares", "/principals/t-2/datasets?permission_name=read&tenant_id=t-2"],
    ["llm", "/tenants/t-2/llm"], ["mcp", "/mcp?tenant_id=t-2"], ["history", "/tenants/t-2/history?limit=20&offset=0"],
  ])("asks for %s of the team that is open, never of the one worked in", async (tab, path) => {
    open(<TeamPage teamId="t-2" tab={tab} />, { teams: [ADMIN, OTHER], approval: true });
    await waitFor(() => expect(requested()).toContain(`/v1/permissions${path}`));
    expect(requested().filter((url) => url.includes("t-1") || url === "/v1/permissions/mcp")).toEqual([]);
    expect(changes()).toEqual([]);
  });

  it("shows a member what is theirs, and asks for nothing else", async () => {
    open(<TeamPage teamId="t-1" tab="mcp" />, { teams: [MEMBER], approval: true });
    expect(await screen.findByText("In this team your AI tools may only read.")).toBeInTheDocument();
    expect(tabs()).toEqual(["MCP"]);
    expect(screen.getByText("You work in this team.")).toBeInTheDocument();
    expect(screen.queryByText("For the whole team")).not.toBeInTheDocument();
    expect(requested().sort()).toEqual(["/v1/account", "/v1/permissions/mcp?tenant_id=t-1", "/v1/permissions/tenants/me"]);
  });

  it("tells a member who manages a tab, and asks the server for nothing", async () => {
    open(<TeamPage teamId="t-1" tab="members" />, { teams: [MEMBER] });
    expect(await screen.findByText("The owner and admins of the team manage this.")).toBeInTheDocument();
    expect(requested().sort()).toEqual(["/v1/account", "/v1/permissions/tenants/me"]);
  });

  it.each([["an admin", ADMIN, "members"], ["a member", MEMBER, "mcp"]])("opens the first tab of %s", async (_, mine, first) => {
    open(<TeamPage teamId="t-1" />, { teams: [mine] });
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(`/settings/teams/t-1/${first}`));
  });

  it("has no requests and history on a server without approval", async () => {
    open(<TeamPage teamId="t-1" tab="llm" />, { teams: [ADMIN] });
    await screen.findByRole("navigation");
    expect(tabs()).toEqual(["Members", "Shared", "LLM", "MCP"]);
  });

  it("does not open somebody else's team", async () => {
    open(<TeamPage teamId="t-9" tab="members" />, { teams: [ADMIN] });
    expect(await screen.findByText("You are not in this team, or it does not exist.")).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).not.toBeInTheDocument();
  });

  it("says where AI tools work when that is another team", async () => {
    open(<TeamPage teamId="t-2" tab="mcp" />, { teams: [ADMIN, OTHER] });
    expect(await screen.findByText(/AI tools always work in the team you work in/)).toBeInTheDocument();
  });
});

describe("the addresses from before", () => {
  it.each([["t-1", "/settings/teams/t-1/llm"], ["local", "/settings/teams"]])("lead to the working team (%s)", async (tenantId, path) => {
    mockTenantId = tenantId;
    open(<WorkingTeamRedirect tab="llm" />);
    await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith(path));
  });
});

it("lists what the whole team shares, by whom, and stops sharing it", async () => {
  open(<TeamShares teamId="t-1" />);
  await screen.findByText("member@example.com");
  const rows = within(screen.getByRole("table")).getAllByRole("row").slice(1);
  expect(rows.map((row) => within(row).getAllByRole("cell").slice(0, 3).map((cell) => cell.textContent))).toEqual([
    ["archive", "No longer in the team", "read"],
    ["notes", "member@example.com", "read, write"],
  ]);
  fireEvent.click(screen.getByRole("button", { name: "Stop sharing notes" }));

  await waitFor(() => expect(changes()).toEqual(["read", "write", "delete", "share"].map(
    (permission) => [`/v1/permissions/datasets/t-1?permission_name=${permission}`, "DELETE", ["d-1"]],
  )));
});

describe("members", () => {
  it("lists people with what they may do and leaves their agents out", async () => {
    open(<MembersWidget team={OWNER} />);
    await screen.findByText("owner@example.com");
    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]).getAllByRole("cell")[1]).toHaveTextContent(/^Owner$/);
    expect(screen.getByRole("combobox", { name: "Access of admin@example.com" })).toHaveValue("admin");
    expect(screen.getByRole("combobox", { name: "Access of member@example.com" })).toHaveValue("read");
    expect(screen.queryByText("agent@example.com")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove owner@example.com" })).not.toBeInTheDocument();
  });

  it("changes what a plain member may do", async () => {
    open(<MembersWidget team={ADMIN} />);
    const access = await screen.findByRole("combobox", { name: "Access of member@example.com" });
    expect(within(access).getAllByRole("option").map((option) => option.textContent)).toEqual(["Read only", "Read and write"]);
    fireEvent.change(access, { target: { value: "write" } });

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/users/u-3/access", "PATCH", { access: "write" }]]));
  });

  it("gives a person's AI tools the default of the team again", async () => {
    open(<MembersWidget team={OWNER} />);
    const scope = await screen.findByRole("combobox", { name: "AI tools of member@example.com" });
    expect(scope).toHaveValue("off");
    expect((await screen.findAllByRole("option", { name: "Team default (Read only)" }))).toHaveLength(3);
    fireEvent.change(scope, { target: { value: "" } });

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/users/u-3/access", "PATCH", { mcpScope: null }]]));
  });

  it("lets an admin manage plain members but no admins", async () => {
    open(<MembersWidget team={ADMIN} />);
    expect(await screen.findByRole("button", { name: "Remove member@example.com" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Access of admin@example.com" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove admin@example.com" })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "AI tools of member@example.com" })).toBeEnabled();
    expect(screen.queryByRole("combobox", { name: "AI tools of owner@example.com" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "AI tools of admin@example.com" })).not.toBeInTheDocument();
  });

  it("adds a person by address", async () => {
    open(<MembersWidget team={OWNER} />);
    fireEvent.change(await screen.findByLabelText("Email address to add"), { target: { value: "new@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/users", "POST", { email: "new@example.com" }]]));
  });

  it("asks before it removes a person", async () => {
    open(<MembersWidget team={OWNER} />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove member@example.com" }));
    expect(changes()).toEqual([]);
    fireEvent.click(await screen.findByRole("button", { name: "Remove from team" }));

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/users/u-3", "DELETE", undefined]]));
  });

  it("lets the owner make an admin and take it back", async () => {
    open(<MembersWidget team={OWNER} />);
    fireEvent.change(await screen.findByRole("combobox", { name: "Access of member@example.com" }), { target: { value: "admin" } });
    await waitFor(() => expect(changes()).toHaveLength(1));
    const admin = screen.getByRole("combobox", { name: "Access of admin@example.com" });
    await waitFor(() => expect(admin).toBeEnabled());
    fireEvent.change(admin, { target: { value: "write" } });

    await waitFor(() => expect(changes()).toEqual([
      ["/v1/permissions/tenants/t-1/users/u-3/access", "PATCH", { access: "admin" }],
      ["/v1/permissions/tenants/t-1/users/u-2/access", "PATCH", { access: "write" }],
    ]));
  });

  it("offers the admin scope for the AI tools of the owner and admins only", async () => {
    open(<MembersWidget team={OWNER} />);
    await screen.findByText("owner@example.com");
    const scopes = (email: string) => within(screen.getByRole("combobox", { name: `AI tools of ${email}` })).getAllByRole("option").map((option) => option.getAttribute("value"));
    expect(scopes("owner@example.com")).toEqual(["", "off", "read", "write", "admin"]);
    expect(scopes("admin@example.com")).toContain("admin");
    expect(scopes("member@example.com")).not.toContain("admin");
  });
});

describe("LLM", () => {
  it("changes one choice and keeps the other", async () => {
    open(<LlmWidget teamId="t-1" />, { llm: { ...LLM, answers: "local" } });
    const analysis = await screen.findByRole("combobox", { name: "Document analysis" });
    expect(screen.getByRole("option", { name: "Server's model (example · base-analysis)" })).toBeInTheDocument();
    fireEvent.change(analysis, { target: { value: "local" } });

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/llm", "PUT", { analysis: "local", answers: "local" }]]));
  });

  it("says so when the chosen model is no longer offered", async () => {
    open(<LlmWidget teamId="t-1" />, { llm: { ...LLM, analysis: "gone" } });
    expect(await screen.findByRole("option", { name: "gone (no longer available)" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("nothing is sent to a different model");
  });

  it("names the work that never follows the choice", async () => {
    open(<LlmWidget teamId="t-1" />);
    expect(await screen.findByText("Always the server's models")).toBeInTheDocument();
    expect(screen.getByText("example · embed")).toBeInTheDocument();
  });
});

describe("MCP", () => {
  const allowed = async (tool: string) => within((await screen.findByText(tool)).closest("tr") as HTMLElement).getAllByRole("cell")[3].textContent;

  it("shows a member how to connect and what each tool may do, without the team's settings", async () => {
    open(<McpWidget team={MEMBER} />);
    expect(await screen.findByText("claude mcp add --transport http cognee https://brain.example.com/mcp")).toBeInTheDocument();
    expect(await allowed("recall")).toBe("Allowed");
    expect(await allowed("remember")).toBe("Refused");
    expect(screen.queryByText("For the whole team")).not.toBeInTheDocument();
  });

  it("shows managing tools as refused until the scope is admin", async () => {
    open(<McpWidget team={OWNER} />, { mcp: { ...MCP, scope: "write" } });
    expect(await allowed("remember")).toBe("Allowed");
    expect(await allowed("add_team_member")).toBe("Refused");
    // The whole team never gets it by default.
    expect(within(screen.getByRole("combobox", { name: "Default for members" })).queryByRole("option", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("shows managing tools as allowed with the admin scope", async () => {
    open(<McpWidget team={OWNER} />, { mcp: { ...MCP, scope: "admin" } });
    expect(await allowed("add_team_member")).toBe("Allowed");
    expect(await allowed("recall")).toBe("Allowed");
  });

  it("leaves only the way to another team when MCP is off", async () => {
    open(<McpWidget team={MEMBER} />, { mcp: { ...MCP, enabled: false, scope: "off" } });
    expect(await screen.findByText("MCP is switched off for this team.")).toBeInTheDocument();
    expect(await allowed("recall")).toBe("Refused");
    expect(await allowed("select_team")).toBe("Allowed");
  });

  it("names the API key when the server has no browser sign-in", async () => {
    open(<McpWidget team={MEMBER} />, { mcp: { ...MCP, browser_sign_in: false } });
    expect(await screen.findByText(/--header "Authorization: Bearer <your cognee API key>"/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "API Keys" })).toHaveAttribute("href", "/api-keys");
  });

  it("lets a manager switch it off for the team", async () => {
    open(<McpWidget team={ADMIN} />);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Allow AI tools in this team" }));

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/mcp", "PUT", { enabled: false, defaultScope: "read" }]]));
  });
});
