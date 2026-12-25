import { MantineProvider } from "@mantine/core";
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

function open(): void {
  render(<MantineProvider><ShareDatasetModal datasetId="ds-1" datasetName="notes" onClose={jest.fn()} /></MantineProvider>);
}

it("shares with the team the user works in", async () => {
  mockTenantId = "t-1";
  open();
  fireEvent.click(screen.getByRole("button", { name: "Share" }));

  await waitFor(() => expect(mockInstance.fetch.mock.calls.map(([url]) => url)).toEqual([
    "/v1/permissions/datasets/t-1?permission_name=read",
    "/v1/permissions/datasets/t-1?permission_name=write",
  ]));
});

it("takes back what an earlier share gave when the team may only view", async () => {
  mockTenantId = "t-1";
  open();
  fireEvent.change(screen.getByRole("combobox"), { target: { value: "read" } });
  fireEvent.click(screen.getByRole("button", { name: "Share" }));

  await waitFor(() => expect(mockInstance.fetch.mock.calls.map(([url, { method }]) => [method, url.split("=")[1]])).toEqual([
    ["DELETE", "share"], ["DELETE", "delete"], ["DELETE", "write"], ["POST", "read"],
  ]));
});

it("offers no team to someone who works in none", () => {
  mockTenantId = "local";
  open();

  expect(screen.queryByRole("button", { name: "Share" })).not.toBeInTheDocument();
});

it("shows why a dataset was not shared", async () => {
  mockTenantId = "t-1";
  jest.spyOn(console, "error").mockImplementation(() => {});
  mockInstance.fetch.mockRejectedValueOnce(new Error("Your access is read only."));
  open();
  fireEvent.click(screen.getByRole("button", { name: "Share" }));

  await waitFor(() => expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ title: "Sharing failed", message: "Your access is read only." })));
});
