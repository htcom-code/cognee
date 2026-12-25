import { fireEvent, render, screen, within } from "@testing-library/react";

jest.mock("../ProfileMenu", () => ({ __esModule: true, default: () => null }));
jest.mock("../HelpMenu", () => ({ __esModule: true, default: () => null }));
jest.mock("next/navigation", () => ({ usePathname: () => mockPathname }));
jest.mock("next/image", () => ({ __esModule: true, default: () => null }));
jest.mock("@/utils/isCloudEnvironment", () => ({ __esModule: true, default: () => false }));
let mockWorkspace: object | null = null;
let mockWorkspaces: object[] = [];
const mockSetWorkspace = jest.fn();
let mockPathname = "/dashboard";
jest.mock("../FilterContext", () => ({ useFilter: () => ({ workspace: mockWorkspace, workspaces: mockWorkspaces, setWorkspace: mockSetWorkspace }) }));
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

it("names the team one works in and offers the others", () => {
  mockPathname = "/settings/teams/t-2/members";
  const [docs, ops] = [["t-1", "Docs"], ["t-2", "Ops"]].map(([id, name]) => ({ id, name, initial: name[0], color: "#2563EB", type: "organization" }));
  mockWorkspace = docs;
  mockWorkspaces = [docs, ops];
  render(<TopBar />);
  const trigger = screen.getByRole("button", { name: /Docs/ });
  expect(within(trigger).getByText("Working in")).toBeInTheDocument();
  // The team that is open is not the one worked in.
  expect(screen.getByText("Teams")).toBeInTheDocument();
  expect(screen.queryByText("Ops")).not.toBeInTheDocument();

  fireEvent.click(trigger);
  expect(screen.getByText("Change the team you work in")).toBeInTheDocument();
  const [, current, other] = screen.getAllByRole("button");
  expect(current).toHaveAttribute("aria-current", "true");
  expect(other).toHaveTextContent("Ops");
  fireEvent.click(other);
  expect(mockSetWorkspace).toHaveBeenCalledWith(ops);
});
