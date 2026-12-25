import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactElement } from "react";
import LlmWidget from "../elements/LlmWidget";
import McpWidget from "../elements/McpWidget";
import MembersWidget from "../elements/MembersWidget";
import TeamWidget from "../elements/TeamWidget";
import SettingsNavItem from "@/ui/layout/Navbar/SettingsNavItem";
import reloadPage from "@/utils/reloadPage";
import { notifyError } from "@/utils/notifyError";

const mockFetch = jest.fn();
let mockTenantId = "t-1";
let mockIsOwner = false;
let mockIsSuperuser = false;
jest.mock("@/modules/tenant/TenantProvider", () => ({
  useCogniInstance: () => ({ localInstance: { fetch: mockFetch } }),
  useTenant: () => ({ tenant: { tenant_id: mockTenantId, tenant_name: "local" }, isOwner: mockIsOwner }),
}));
jest.mock("@/modules/users/useLocalUser", () => ({ useLocalUser: () => ({ data: { email: "me@example.com", is_superuser: mockIsSuperuser } }) }));
jest.mock("@/utils/reloadPage", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("@/utils/memberNotifications", () => ({ notifySuccess: jest.fn() }));
jest.mock("@/utils/notifyError", () => ({ notifyError: jest.fn() }));

const OWNER = ["manage_users", "grant_capabilities", "revoke_capabilities"];
const ADMIN = ["manage_users"];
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

function open(page: ReactElement, capabilities: string[], { failing, mcp = MCP, llm = LLM }: { failing?: string; mcp?: object; llm?: object } = {}): void {
  mockIsOwner = capabilities === OWNER;
  mockFetch.mockImplementation(async (url: string, options: RequestInit = {}) => {
    if (failing && options.method === failing) throw new Error("Refused by the server");
    const body = url.endsWith("/tenants/me") ? [{ id: "t-1", name: "Example", is_owner: capabilities === OWNER, access: capabilities.length ? "admin" : "write" }]
      : url.includes("/principals/t-1/datasets") ? (SHARES[url.split("=")[1]] ?? [])
      : url.endsWith("/capabilities/me") ? { capabilities }
      : url.endsWith("/permissions/mcp") ? mcp
      : url.endsWith("/llm") ? llm
      : url.endsWith("/users") ? MEMBERS : {};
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

beforeEach(() => { mockTenantId = "t-1"; mockIsSuperuser = false; });

describe("the settings menu", () => {
  const links = () => screen.getAllByRole("link").map((link) => link.textContent);
  const menu = <SettingsNavItem pathname="/settings/team" railed={false} />;

  it("has every page for the owner and admins", async () => {
    open(menu, ADMIN);
    await screen.findByRole("link", { name: "Members" });
    expect(links()).toEqual(["Settings", "Team", "Members", "LLM", "MCP"]);
  });

  it("leaves out what a member may not use", async () => {
    open(menu, []);
    await waitFor(() => expect(mockFetch).toHaveBeenCalled());
    expect(links()).toEqual(["Settings", "Team", "MCP"]);
  });
});

describe("team", () => {
  it("creates a team and starts over in it", async () => {
    mockTenantId = "local";
    open(<TeamWidget />, ADMIN);
    fireEvent.change(await screen.findByLabelText("Name of the new team"), { target: { value: "R&D" } });
    fireEvent.click(screen.getByRole("button", { name: "Create team" }));

    await waitFor(() => expect(reloadPage).toHaveBeenCalled());
    expect(changes()).toEqual([["/v1/permissions/tenants?tenant_name=R%26D", "POST", undefined]]);
  });

  it("offers no new team to a member, and says who creates them", async () => {
    open(<TeamWidget />, []);
    expect(await screen.findByText(/can create teams\./)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create team" })).not.toBeInTheDocument();
    expect(screen.queryByText("Shared with the whole team")).not.toBeInTheDocument();
  });

  it("lets the server's administrator create a team without being in one", async () => {
    mockTenantId = "local";
    mockIsSuperuser = true;
    open(<TeamWidget />, []);
    expect(await screen.findByRole("button", { name: "Create team" })).toBeInTheDocument();
  });

  it("lists what the whole team shares, by whom, and stops sharing it", async () => {
    open(<TeamWidget />, ADMIN);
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

  it("switches to the user's own space", async () => {
    open(<TeamWidget />, []);
    await screen.findByRole("option", { name: "Example" });
    fireEvent.change(screen.getByLabelText("Working in"), { target: { value: "" } });

    await waitFor(() => expect(reloadPage).toHaveBeenCalled());
    expect(changes()).toEqual([["/v1/permissions/tenants/select", "POST", { tenantId: null }]]);
  });

  it("shows the server's reason and stays when a change of team is refused", async () => {
    open(<TeamWidget />, [], { failing: "POST" });
    await screen.findByRole("option", { name: "Example" });
    fireEvent.change(screen.getByLabelText("Working in"), { target: { value: "" } });

    await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Team not changed", new Error("Refused by the server"), expect.any(Function)));
    expect(reloadPage).not.toHaveBeenCalled();
  });
});

describe("members", () => {
  it("lists people with what they may do and leaves their agents out", async () => {
    open(<MembersWidget />, OWNER);
    await screen.findByText("owner@example.com");
    const rows = screen.getAllByRole("row").slice(1);
    expect(within(rows[0]).getAllByRole("cell")[1]).toHaveTextContent(/^Owner$/);
    expect(screen.getByRole("combobox", { name: "Access of admin@example.com" })).toHaveValue("admin");
    expect(screen.getByRole("combobox", { name: "Access of member@example.com" })).toHaveValue("read");
    expect(screen.queryByText("agent@example.com")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove owner@example.com" })).not.toBeInTheDocument();
  });

  it("changes what a plain member may do", async () => {
    open(<MembersWidget />, ADMIN);
    const access = await screen.findByRole("combobox", { name: "Access of member@example.com" });
    expect(within(access).getAllByRole("option").map((option) => option.textContent)).toEqual(["Read only", "Read and write"]);
    fireEvent.change(access, { target: { value: "write" } });

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/users/u-3/access", "PATCH", { access: "write" }]]));
  });

  it("gives a person's AI tools the default of the team again", async () => {
    open(<MembersWidget />, OWNER);
    const scope = await screen.findByRole("combobox", { name: "AI tools of member@example.com" });
    expect(scope).toHaveValue("off");
    expect((await screen.findAllByRole("option", { name: "Team default (Read only)" }))).toHaveLength(3);
    fireEvent.change(scope, { target: { value: "" } });

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/users/u-3/access", "PATCH", { mcpScope: null }]]));
  });

  it("lets an admin manage plain members but no admins", async () => {
    open(<MembersWidget />, ADMIN);
    expect(await screen.findByRole("button", { name: "Remove member@example.com" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Access of admin@example.com" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove admin@example.com" })).not.toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "AI tools of member@example.com" })).toBeEnabled();
    expect(screen.queryByRole("combobox", { name: "AI tools of owner@example.com" })).not.toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "AI tools of admin@example.com" })).not.toBeInTheDocument();
  });

  it("adds a person by address", async () => {
    open(<MembersWidget />, OWNER);
    fireEvent.change(await screen.findByLabelText("Email address to add"), { target: { value: "new@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Add member" }));

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/users", "POST", { email: "new@example.com" }]]));
  });

  it("asks before it removes a person", async () => {
    open(<MembersWidget />, OWNER);
    fireEvent.click(await screen.findByRole("button", { name: "Remove member@example.com" }));
    expect(changes()).toEqual([]);
    fireEvent.click(await screen.findByRole("button", { name: "Remove from team" }));

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/users/u-3", "DELETE", undefined]]));
  });

  it("lets the owner make an admin and take it back", async () => {
    open(<MembersWidget />, OWNER);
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
    open(<MembersWidget />, OWNER);
    await screen.findByText("owner@example.com");
    const scopes = (email: string) => within(screen.getByRole("combobox", { name: `AI tools of ${email}` })).getAllByRole("option").map((option) => option.getAttribute("value"));
    expect(scopes("owner@example.com")).toEqual(["", "off", "read", "write", "admin"]);
    expect(scopes("admin@example.com")).toContain("admin");
    expect(scopes("member@example.com")).not.toContain("admin");
  });
});

it.each([["members", <MembersWidget key="m" />], ["models", <LlmWidget key="l" />]])("tells a member who manages the %s and asks the server for nothing", async (_, page) => {
  open(page, []);
  expect(await screen.findByText("The owner and admins of the team manage this.")).toBeInTheDocument();
  expect(requested()).toEqual(["/v1/permissions/tenants/t-1/capabilities/me"]);
});

describe("LLM", () => {
  it("changes one choice and keeps the other", async () => {
    open(<LlmWidget />, ADMIN, { llm: { ...LLM, answers: "local" } });
    const analysis = await screen.findByRole("combobox", { name: "Document analysis" });
    expect(screen.getByRole("option", { name: "Server's model (example · base-analysis)" })).toBeInTheDocument();
    fireEvent.change(analysis, { target: { value: "local" } });

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/llm", "PUT", { analysis: "local", answers: "local" }]]));
  });

  it("says so when the chosen model is no longer offered", async () => {
    open(<LlmWidget />, ADMIN, { llm: { ...LLM, analysis: "gone" } });
    expect(await screen.findByRole("option", { name: "gone (no longer available)" })).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("nothing is sent to a different model");
  });

  it("names the work that never follows the choice", async () => {
    open(<LlmWidget />, ADMIN);
    expect(await screen.findByText("Always the server's models")).toBeInTheDocument();
    expect(screen.getByText("example · embed")).toBeInTheDocument();
  });
});

describe("MCP", () => {
  const allowed = async (tool: string) => within((await screen.findByText(tool)).closest("tr") as HTMLElement).getAllByRole("cell")[3].textContent;

  it("shows a member how to connect and what each tool may do, without the team's settings", async () => {
    open(<McpWidget />, []);
    expect(await screen.findByText("claude mcp add --transport http cognee https://brain.example.com/mcp")).toBeInTheDocument();
    expect(await allowed("recall")).toBe("Allowed");
    expect(await allowed("remember")).toBe("Refused");
    expect(screen.queryByText("For the whole team")).not.toBeInTheDocument();
  });

  it("shows managing tools as refused until the scope is admin", async () => {
    open(<McpWidget />, OWNER, { mcp: { ...MCP, scope: "write" } });
    expect(await allowed("remember")).toBe("Allowed");
    expect(await allowed("add_team_member")).toBe("Refused");
    // The whole team never gets it by default.
    expect(within(screen.getByRole("combobox", { name: "Default for members" })).queryByRole("option", { name: "Admin" })).not.toBeInTheDocument();
  });

  it("shows managing tools as allowed with the admin scope", async () => {
    open(<McpWidget />, OWNER, { mcp: { ...MCP, scope: "admin" } });
    expect(await allowed("add_team_member")).toBe("Allowed");
    expect(await allowed("recall")).toBe("Allowed");
  });

  it("leaves only the way to another team when MCP is off", async () => {
    open(<McpWidget />, [], { mcp: { ...MCP, enabled: false, scope: "off" } });
    expect(await screen.findByText("MCP is switched off for this team.")).toBeInTheDocument();
    expect(await allowed("recall")).toBe("Refused");
    expect(await allowed("select_team")).toBe("Allowed");
  });

  it("names the API key when the server has no browser sign-in", async () => {
    open(<McpWidget />, [], { mcp: { ...MCP, browser_sign_in: false } });
    expect(await screen.findByText(/--header "Authorization: Bearer <your cognee API key>"/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "API Keys" })).toHaveAttribute("href", "/api-keys");
  });

  it("lets a manager switch it off for the team", async () => {
    open(<McpWidget />, ADMIN);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Allow AI tools in this team" }));

    await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/mcp", "PUT", { enabled: false, defaultScope: "read" }]]));
  });
});
