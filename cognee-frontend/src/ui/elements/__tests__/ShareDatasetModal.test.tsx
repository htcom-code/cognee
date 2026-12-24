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

it("offers no team to someone who works in none", () => {
  mockTenantId = "local";
  open();

  expect(screen.queryByRole("button", { name: "Share" })).not.toBeInTheDocument();
});
