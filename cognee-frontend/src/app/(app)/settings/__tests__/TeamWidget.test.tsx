import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import TeamWidget from "../elements/TeamWidget";
import reloadPage from "@/utils/reloadPage";
import { notifyFailure } from "@/utils/memberNotifications";

const mockFetch = jest.fn();
let mockTenantId = "t-1";
jest.mock("@/modules/tenant/TenantProvider", () => ({
  useCogniInstance: () => ({ localInstance: { fetch: mockFetch } }),
  useTenant: () => ({ tenant: { tenant_id: mockTenantId, tenant_name: "local" } }),
}));
jest.mock("@/utils/reloadPage", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("@/utils/memberNotifications", () => ({ notifyFailure: jest.fn(), notifySuccess: jest.fn() }));

const OWNER = ["manage_users", "grant_capabilities", "revoke_capabilities"];
const MEMBERS = [
  { id: "u-1", email: "owner@example.com", is_owner: true, capabilities: [], parent_user_id: null },
  { id: "u-2", email: "admin@example.com", is_owner: false, capabilities: ["manage_users"], parent_user_id: null },
  { id: "u-3", email: "member@example.com", is_owner: false, capabilities: [], parent_user_id: null },
  { id: "u-4", email: "agent@example.com", is_owner: false, capabilities: [], parent_user_id: "u-3" },
];

function open(capabilities: string[], failing?: string): void {
  mockFetch.mockImplementation(async (url: string, options: RequestInit = {}) => {
    if (failing && options.method === failing) throw new Error("Refused by the server");
    const body = url.endsWith("/tenants/me") ? [{ id: "t-1", name: "Example" }]
      : url.endsWith("/capabilities/me") ? { capabilities }
      : url.endsWith("/users") ? MEMBERS : {};
    return { json: async () => body };
  });
  render(
    <MantineProvider>
      <QueryClientProvider client={new QueryClient()}><TeamWidget /></QueryClientProvider>
    </MantineProvider>,
  );
}

function changes(): [string, string | undefined, unknown][] {
  return mockFetch.mock.calls
    .filter(([, options]) => options?.method)
    .map(([url, options]) => [url, options.method, options.body && JSON.parse(options.body)]);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockTenantId = "t-1";
});

it("lists people with their roles and leaves their agents out", async () => {
  open(OWNER);

  const rows = await screen.findAllByRole("listitem");
  expect(rows.map((row) => within(row).getByText(/Owner|Admin|Member/, { selector: "span" }).textContent)).toEqual(["Owner", "Admin", "Member"]);
  expect(screen.queryByText("agent@example.com")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Remove owner@example.com" })).not.toBeInTheDocument();
});

it("adds a person by address", async () => {
  open(OWNER);
  fireEvent.change(await screen.findByLabelText("Email address to add"), { target: { value: "new@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Add member" }));

  await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/users", "POST", { email: "new@example.com" }]]));
});

it("asks before it removes a person", async () => {
  open(OWNER);
  fireEvent.click(await screen.findByRole("button", { name: "Remove member@example.com" }));
  expect(changes()).toEqual([]);
  fireEvent.click(screen.getByRole("button", { name: "Remove from team" }));

  await waitFor(() => expect(changes()).toEqual([["/v1/permissions/tenants/t-1/users/u-3", "DELETE", undefined]]));
});

it("lets the owner make an admin and take it back", async () => {
  open(OWNER);
  fireEvent.click(await screen.findByRole("button", { name: "Make admin member@example.com" }));
  await waitFor(() => expect(changes()).toHaveLength(1));
  await waitFor(() => expect(screen.getByRole("button", { name: "Remove admin from admin@example.com" })).toBeEnabled());
  fireEvent.click(screen.getByRole("button", { name: "Remove admin from admin@example.com" }));

  await waitFor(() => expect(changes().map(([url, method]) => [url.split("?")[0], method])).toEqual([
    ["/v1/permissions/capabilities/u-3", "POST"],
    ["/v1/permissions/capabilities/u-2", "DELETE"],
  ]));
});

it("lets an admin manage people but not admins", async () => {
  open(["manage_users"]);

  expect(await screen.findByRole("button", { name: "Remove member@example.com" })).toBeInTheDocument();
  expect(screen.queryByText("Make admin")).not.toBeInTheDocument();
});

// A refused request signs a self-hosted user out, so it must not be sent at all.
it("does not ask for the members when the user may not see them", async () => {
  open([]);

  expect(await screen.findByText("The owner and admins of the team manage its members.")).toBeInTheDocument();
  await waitFor(() => expect(mockFetch).toHaveBeenCalledTimes(2));
  expect(mockFetch.mock.calls.map(([url]) => url)).not.toContain("/v1/permissions/tenants/t-1/users");
});

it("creates a team and starts over in it", async () => {
  mockTenantId = "local";
  open([]);
  fireEvent.change(screen.getByLabelText("Name of the new team"), { target: { value: "R&D" } });
  fireEvent.click(screen.getByRole("button", { name: "Create team" }));

  await waitFor(() => expect(reloadPage).toHaveBeenCalled());
  expect(changes()).toEqual([["/v1/permissions/tenants?tenant_name=R%26D", "POST", undefined]]);
  expect(screen.queryByText("Members")).not.toBeInTheDocument();
});

it("switches to the user's own space", async () => {
  open([]);
  await screen.findByRole("option", { name: "Example" });
  fireEvent.change(screen.getByLabelText("Working in"), { target: { value: "" } });

  await waitFor(() => expect(reloadPage).toHaveBeenCalled());
  expect(changes()).toEqual([["/v1/permissions/tenants/select", "POST", { tenantId: null }]]);
});

it("shows the server's reason and stays when a change of team is refused", async () => {
  open([], "POST");
  await screen.findByRole("option", { name: "Example" });
  fireEvent.change(screen.getByLabelText("Working in"), { target: { value: "" } });

  await waitFor(() => expect(notifyFailure).toHaveBeenCalledWith("Team not changed", new Error("Refused by the server")));
  expect(reloadPage).not.toHaveBeenCalled();
});
