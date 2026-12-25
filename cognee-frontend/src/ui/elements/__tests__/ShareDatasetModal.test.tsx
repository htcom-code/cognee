import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import ShareDatasetModal from "../ShareDatasetModal";

const mockInstance = { fetch: jest.fn() };
let mockTenantId = "t-1";
jest.mock("@/modules/tenant/TenantProvider", () => ({
  useCogniInstance: () => ({ cogniInstance: mockInstance }),
  useTenant: () => ({ tenant: { tenant_id: mockTenantId } }),
}));
jest.mock("@/ui/layout/FilterContext", () => ({ useFilter: () => ({ agents: [], agentsLoading: false, agentsError: null }) }));
jest.mock("@/modules/analytics", () => ({ trackEvent: jest.fn() }));

const mockNotify = jest.fn();
jest.mock("@mantine/notifications", () => ({ notifications: { show: (...args: unknown[]) => mockNotify(...args) } }));

const EDIT = ["read", "write"];

/** Open the modal for someone who manages the team or not, with the permissions the team has already. */
function open({ manages = true, shared = [], failing = false }: { manages?: boolean; shared?: string[]; failing?: boolean } = {}): void {
  mockInstance.fetch.mockImplementation(async (url: string, options: RequestInit = {}) => {
    if (options.method && failing) throw new Error("Your access is read only.");
    const body = url.endsWith("/capabilities/me") ? { capabilities: manages ? ["manage_users"] : [] }
      : shared.includes(url.split("=")[1]) ? [{ id: "ds-1", name: "notes", ownerId: "u-1" }] : [];
    return { json: async () => body };
  });
  render(
    <MantineProvider><QueryClientProvider client={new QueryClient()}>
      <ShareDatasetModal datasetId="ds-1" datasetName="notes" onClose={jest.fn()} />
    </QueryClientProvider></MantineProvider>,
  );
}

function changes(): [string, string][] {
  return mockInstance.fetch.mock.calls.filter(([, options]) => options?.method).map(([url, { method }]) => [method, url]);
}
const team = (method: string, permission: string) => [method, `/v1/permissions/datasets/t-1?permission_name=${permission}`];

beforeEach(() => { mockTenantId = "t-1"; });

it("shares with the team the user works in", async () => {
  open();
  fireEvent.click(await screen.findByRole("button", { name: "Share" }));

  await waitFor(() => expect(changes()).toEqual([team("DELETE", "delete"), team("DELETE", "share"), team("POST", "read"), team("POST", "write")]));
});

it("takes back what an earlier share gave when the team may only view", async () => {
  open({ shared: EDIT });
  expect(await screen.findByText("Shared with everyone: Can edit")).toBeInTheDocument();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "read" } });
  fireEvent.click(screen.getByRole("button", { name: "Share" }));

  await waitFor(() => expect(changes()).toEqual([team("DELETE", "write"), team("DELETE", "delete"), team("DELETE", "share"), team("POST", "read")]));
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

it("offers no team to someone who works in none", () => {
  mockTenantId = "local";
  open();

  expect(screen.queryByText("Everyone in workspace")).not.toBeInTheDocument();
  expect(mockInstance.fetch).not.toHaveBeenCalled();
});

it("shows why a dataset was not shared", async () => {
  jest.spyOn(console, "error").mockImplementation(() => {});
  open({ failing: true });
  fireEvent.click(await screen.findByRole("button", { name: "Share" }));

  await waitFor(() => expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ title: "Sharing failed", message: "Your access is read only." })));
});
