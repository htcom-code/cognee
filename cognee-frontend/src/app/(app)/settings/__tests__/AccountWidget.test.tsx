import { render, screen } from "@testing-library/react";
import type { Team } from "@/modules/permissions/teams";

let mockTenant = { tenant_id: "team-1", tenant_name: "Example" };
let mockTeams: Team[] = [];
jest.mock("@/modules/tenant/TenantProvider", () => ({ useTenant: () => ({ tenant: mockTenant }) }));
jest.mock("@/modules/users/useLocalUser", () => ({ useLocalUser: () => ({ data: { email: "grace@example.com" } }) }));
jest.mock("@/modules/permissions/useMyTeams", () => ({ useMyTeams: () => ({ data: mockTeams }) }));

import AccountWidget from "../elements/AccountWidget";

const COUNTS = { memberCount: null, waitingRequests: null };

it.each([
  ["Owner", { isOwner: true, access: "admin" }],
  ["Admin", { isOwner: false, access: "admin" }],
  ["Read and write", { isOwner: false, access: "write" }],
  ["Read only", { isOwner: false, access: "read" }],
] as const)("shows the address, the team and what the account may do in it: %s", (level, mine) => {
  mockTenant = { tenant_id: "team-1", tenant_name: "Example" };
  mockTeams = [{ ...COUNTS, id: "team-2", name: "Other", isOwner: true, access: "admin" }, { ...COUNTS, id: "team-1", name: "Example", ...mine }];
  render(<AccountWidget />);
  expect(screen.getByText("grace@example.com")).toBeInTheDocument();
  expect(screen.getByText(`Example · ${level}`)).toBeInTheDocument();
});

it("says so when the account works in no team", () => {
  mockTenant = { tenant_id: "local", tenant_name: "local" };
  mockTeams = [];
  render(<AccountWidget />);
  expect(screen.getByText("Personal (no team)")).toBeInTheDocument();
});
