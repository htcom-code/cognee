import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ShareDatasetModal from "../ShareDatasetModal";

const mockInstance = { fetch: jest.fn() };
let mockTenantId = "t-1";
jest.mock("@/modules/tenant/TenantProvider", () => ({
  useCogniInstance: () => ({ cogniInstance: mockInstance }),
  useTenant: () => ({ tenant: { tenant_id: mockTenantId } }),
}));
let mockAgents: object[] = [];
let mockAgentsError = false;
jest.mock("@/ui/layout/FilterContext", () => ({ useFilter: () => ({ agents: mockAgents, agentsError: mockAgentsError }) }));
jest.mock("@/modules/accounts/useAccount", () => ({ useAccount: () => ({ data: { id: "u-me" } }) }));
jest.mock("@/modules/analytics", () => ({ trackEvent: jest.fn() }));

const mockNotify = jest.fn();
jest.mock("@mantine/notifications", () => ({ notifications: { show: (...args: unknown[]) => mockNotify(...args) } }));

const EDIT = ["read", "write"];
const grant = (id: string, name: string, permissions: string[], more: object = {}) => ({ id, name, kind: "person", is_owner: false, permissions, still_through: [], ...more });
const OWNER = grant("u-1", "owner@example.com", ["read", "write", "delete", "share"], { is_owner: true });
const mockClose = jest.fn();

/** Open the modal for someone who manages the team or not, with the permissions the team has already. */
function open({ manages = true, shared = [], failing = false, system = [], grants = [OWNER] }: { system?: object[]; grants?: object[] | null; manages?: boolean; shared?: string[]; failing?: boolean } = {}): void {
  mockInstance.fetch.mockImplementation(async (url: string, options: RequestInit = {}) => {
    if (options.method && failing) throw new Error("Your access is read only.");
    if (url.endsWith("/grants") && !grants) throw new Error("You cannot share this dataset.");
    const body = url.endsWith("/grants") ? grants
      : url.endsWith("/system-accounts") ? system
      : url.endsWith("/capabilities/me") ? { capabilities: manages ? ["manage_users"] : [] }
      : shared.includes(new URL(url, "http://x").searchParams.get("permission_name") ?? "") ? [{ id: "ds-1", name: "notes", ownerId: "u-1" }] : [];
    return { json: async () => body };
  });
  render(
    <MantineProvider><QueryClientProvider client={new QueryClient()}>
      <ShareDatasetModal datasetId="ds-1" datasetName="notes" onClose={mockClose} />
    </QueryClientProvider></MantineProvider>,
  );
}

function changes(): [string, string][] {
  return mockInstance.fetch.mock.calls.filter(([, options]) => options?.method).map(([url, { method }]) => [method, url]);
}
const team = (method: string, permission: string) => [method, `/v1/permissions/datasets/t-1?permission_name=${permission}`];

beforeEach(() => { jest.clearAllMocks(); mockTenantId = "t-1"; mockAgents = []; mockAgentsError = false; });

it("shares with the team the user works in", async () => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Share" }));

  await waitFor(() => expect(changes()).toEqual([team("POST", "read"), team("POST", "write"), team("DELETE", "delete"), team("DELETE", "share")]));
});

it("takes back what an earlier share gave when the team may only view", async () => {
  open({ shared: EDIT });
  expect(await screen.findByText("Shared with everyone: Can edit")).toBeInTheDocument();
  fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "read" } });
  fireEvent.click(screen.getByRole("button", { name: "Share" }));

  await waitFor(() => expect(changes()).toEqual([team("POST", "read"), team("DELETE", "write"), team("DELETE", "delete"), team("DELETE", "share")]));
});

it("does not offer everyone to a member who does not manage the team", async () => {
  open({ manages: false });
  expect(await screen.findByText("Only the owner and admins can share with everyone")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Share" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Stop sharing" })).not.toBeInTheDocument();
});

it("lets a member stop sharing with everyone", async () => {
  open({ manages: false, shared: ["read"] });
  expect(await screen.findByText("Shared with everyone: Can view")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Stop sharing" }));

  await waitFor(() => expect(changes()).toEqual(["read", "write", "delete", "share"].map((permission) => team("DELETE", permission))));
});

describe("single people, agents and system accounts", () => {
  const to = (id: string) => (method: string, permission: string) => [method, `/v1/permissions/datasets/${id}?permission_name=${permission}`];
  const ALL = ["read", "write", "delete", "share"];

  it("are in one list with their level, and the owner is fixed", async () => {
    mockAgents = [{ id: "a-1", email: "x", agent_type: "claude code", agent_short_id: "3333", is_agent: true }, { id: "a-2", email: "y", agent_type: "codex", agent_short_id: "4444", is_agent: true }];
    open({
      manages: false,
      system: [{ id: "s-1", name: "Jira", permissions: ["read"] }, { id: "s-2", name: "Wiki", permissions: [] }],
      grants: [OWNER, grant("u-2", "in@example.com", EDIT), grant("u-3", "odd@example.com", ["read", "share"]), grant("a-1", "claude-code", ["read"], { kind: "agent" }), grant("s-1", "Jira", ["read"], { kind: "system" })],
    });
    await screen.findByText("owner@example.com");
    expect(screen.getAllByRole("group").map((row) => [row.getAttribute("aria-label"), (within(row).queryByRole("combobox") as HTMLSelectElement | null)?.selectedOptions[0].textContent ?? "fixed"])).toEqual([
      ["owner@example.com", "fixed"], ["in@example.com", "Can edit"], ["odd@example.com", "read, share"], ["Claude Code", "Can view"], ["Jira", "Can view"], ["Wiki", "Not shared"], ["Codex", "Not shared"],
    ]);
    expect(within(screen.getByRole("group", { name: "Claude Code" })).getByText("Agent · 3333")).toBeInTheDocument();
  });

  it("get another level at once", async () => {
    open({ manages: false, system: [{ id: "s-1", name: "Jira", permissions: [] }] });
    fireEvent.change(await screen.findByRole("combobox", { name: "Access of Jira" }), { target: { value: "editAndDelete" } });
    const jira = to("s-1");
    await waitFor(() => expect(changes()).toEqual([jira("POST", "read"), jira("POST", "write"), jira("POST", "delete"), jira("DELETE", "share")]));
  });

  it("lose every right after one question, which names what is left", async () => {
    open({ manages: false, grants: [OWNER, grant("u-2", "in@example.com", ["read"], { still_through: ["team", "agent"] })] });
    expect(await screen.findByText("Also has access through: everyone in the workspace, an agent of theirs")).toBeInTheDocument();
    const level = screen.getByRole("combobox", { name: "Access of in@example.com" });
    fireEvent.change(level, { target: { value: "none" } });

    const question = await screen.findByRole("dialog", { name: "Stop sharing with in@example.com?" });
    expect(within(question).getByText(/An automation that works with this account may stop\. The dataset stays open to them through: everyone in the workspace/)).toBeInTheDocument();
    expect(changes()).toEqual([]);
    fireEvent.click(within(question).getByRole("button", { name: "Cancel" }));
    expect(changes()).toEqual([]);
    expect(level).toHaveValue("view");

    fireEvent.change(level, { target: { value: "none" } });
    fireEvent.click(within(await screen.findByRole("dialog", { name: /Stop sharing with/ })).getByRole("button", { name: "Stop sharing" }));
    await waitFor(() => expect(changes()).toEqual(ALL.map((permission) => to("u-2")("DELETE", permission))));
    expect(mockClose).not.toHaveBeenCalled();
  });

  it("close the dialog when it was one's own share", async () => {
    open({ manages: false, grants: [OWNER, grant("u-me", "me@example.com", ALL)] });
    fireEvent.change(await screen.findByRole("combobox", { name: "Access of me@example.com" }), { target: { value: "none" } });
    fireEvent.click(within(await screen.findByRole("dialog", { name: /Stop sharing with/ })).getByRole("button", { name: "Stop sharing" }));
    await waitFor(() => expect(mockClose).toHaveBeenCalled());
  });

  it("are not shown to somebody who may not share the dataset", async () => {
    open({ manages: false, grants: null });
    expect(await screen.findByText(/Only somebody who may share it sees the list/)).toBeInTheDocument();
    expect(screen.queryByRole("group")).not.toBeInTheDocument();
  });

  it("say so when the agents could not be loaded", async () => {
    mockAgentsError = true;
    open({ manages: false });
    expect(await screen.findByText(/Your agents could not be loaded/)).toBeInTheDocument();
    expect(screen.getByText("owner@example.com")).toBeInTheDocument();
  });
});

it("offers no team to someone who works in none", async () => {
  mockTenantId = "local";
  open();
  expect(await screen.findByText("owner@example.com")).toBeInTheDocument();
  expect(screen.queryByText("Everyone in workspace")).not.toBeInTheDocument();
});

it("shows why a dataset was not shared", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  open({ failing: true });
  fireEvent.click(await screen.findByRole("button", { name: "Share" }));

  await waitFor(() => expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ title: "Sharing failed", message: "Your access is read only." })));
});
