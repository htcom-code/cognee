import { render, screen } from "@testing-library/react";

jest.mock("../ProfileMenu", () => ({ __esModule: true, default: () => null }));
jest.mock("../HelpMenu", () => ({ __esModule: true, default: () => null }));
jest.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));
jest.mock("next/image", () => ({ __esModule: true, default: () => null }));
let mockWorkspace: object | null = null;
jest.mock("../FilterContext", () => ({ useFilter: () => ({ workspace: mockWorkspace, workspaces: [], setWorkspace: jest.fn() }) }));
jest.mock("@/modules/tenant/TenantContext", () => ({
  useTenant: () => ({ requestCreateWorkspace: jest.fn(), availableTenants: [], wakeState: "idle", tenant: null }),
}));
jest.mock("@/modules/users/useLocalUser", () => ({ useLocalUser: () => ({ data: undefined }) }));
jest.mock("@/modules/users/useCurrentUser", () => ({ useCurrentUser: () => ({ data: undefined }) }));
jest.mock("@/modules/users/UserContext", () => ({ useUser: () => ({ userMe: null }) }));

import TopBar from "../TopBar";

it("shows a placeholder instead of a name until the workspace is known", () => {
  mockWorkspace = null;
  const { rerender } = render(<TopBar />);
  expect(screen.getByRole("status", { name: "Loading workspace" })).toBeInTheDocument();
  expect(screen.queryByText("Personal workspace")).not.toBeInTheDocument();

  mockWorkspace = { id: "personal", name: "Personal workspace", initial: "P", color: "#6510F4", type: "personal" };
  rerender(<TopBar />);
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  expect(screen.getByText("Personal workspace")).toBeInTheDocument();
});
