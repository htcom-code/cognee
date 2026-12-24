import { render, screen } from "@testing-library/react";
import type { WorkspaceCapabilities } from "@/modules/permissions/workspaceCapabilities";

let mockTenant = { tenant_id: "team-1", tenant_name: "Example" };
let mockCan: WorkspaceCapabilities | undefined;
jest.mock("@/modules/tenant/TenantProvider", () => ({ useTenant: () => ({ tenant: mockTenant }) }));
jest.mock("@/modules/users/useLocalUser", () => ({ useLocalUser: () => ({ data: { email: "grace@example.com" } }) }));
jest.mock("../elements/useTeamCapabilities", () => ({ useTeamCapabilities: () => ({ data: mockCan }) }));

import AccountWidget from "../elements/AccountWidget";

it.each([
  ["Owner", { canManageUsers: true, canManageAdmins: true }],
  ["Admin", { canManageUsers: true, canManageAdmins: false }],
  ["Member", { canManageUsers: false, canManageAdmins: false }],
])("shows the address, the team and the role: %s", (role, can) => {
  mockTenant = { tenant_id: "team-1", tenant_name: "Example" };
  mockCan = can;
  render(<AccountWidget />);
  expect(screen.getByText("grace@example.com")).toBeInTheDocument();
  expect(screen.getByText(`Example · ${role}`)).toBeInTheDocument();
});

it("says so when the account works in no team", () => {
  mockTenant = { tenant_id: "local", tenant_name: "local" };
  mockCan = undefined;
  render(<AccountWidget />);
  expect(screen.getByText("Personal (no team)")).toBeInTheDocument();
});
