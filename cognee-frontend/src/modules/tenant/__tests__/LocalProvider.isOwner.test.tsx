import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render as renderBare, screen, waitFor, fireEvent } from "@testing-library/react";
import type { ReactElement } from "react";
import { LocalProvider } from "../LocalProvider";
import { useCogniInstance, useTenant } from "../TenantContext";
import { useUser } from "@/modules/users/UserContext";
import loadPage from "@/utils/loadPage";
import { notifyError } from "@/utils/notifyError";

let mockPathname = "/dashboard";
jest.mock("next/navigation", () => ({ usePathname: () => mockPathname }));
jest.mock("@/utils/loadPage", () => ({ __esModule: true, default: jest.fn() }));
jest.mock("@/utils/notifyError", () => ({ notifyError: jest.fn() }));

// As in QueryProvider: the list read at the start is not asked for again at once.
const queries = () => new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } });
const render = (page: ReactElement) => renderBare(<QueryClientProvider client={queries()}>{page}</QueryClientProvider>);

// Regression guard for a sync revert that shipped twice.
//
// `useTenant()` derives isOwner by looking the active tenant up in
// UserContext's availableTenants. In cloud mode UserProvider fills that list;
// in local mode nothing does, so LocalProvider has to supply it. When the SaaS
// sync dropped that (it deleted LocalProvider's `isOwner: true`), isOwner went
// permanently false and every owner-gated control rendered inert — most
// visibly the Connect buttons on the Data Sources cards, which
// DataSourceCard's `ctaFor` returns null for when !isOwner.
//
// The failure was invisible: it type-checks, it builds, and the only frontend
// CI job renders /local-login, which reads none of this.

function Probe() {
  const { isOwner, tenant, switchTenant } = useTenant();
  const { availableTenants } = useUser();
  const { cogniInstance } = useCogniInstance();
  return (
    <>
      <span data-testid="is-owner">{String(isOwner)}</span>
      <span data-testid="tenant-id">{tenant?.tenant_id ?? "none"}</span>
      {availableTenants.map(({ id }) => <button key={id} onClick={() => switchTenant(id)}>{id}</button>)}
      <span data-testid="instance-id">{cogniInstance?.instanceId ?? "none"}</span>
      <span data-testid="tenant-count">{availableTenants.length}</span>
      <span data-testid="owned-count">
        {availableTenants.filter((t) => t.isOwner).length}
      </span>
    </>
  );
}

describe("LocalProvider ownership", () => {
  beforeEach(() => {
    // LocalProvider skips its auth probe on the login page, which would leave
    // tenant null; pretend we are anywhere else.
    window.history.replaceState({}, "", "/dashboard");
    fetchMock.resetMocks();
  });

  it("treats the single local user as owner of the local workspace", async () => {
    // The /api/v1/account probe LocalProvider runs before it sets the tenant.
    fetchMock.mockResponses(JSON.stringify({ id: "local" }), "[]");

    render(
      <LocalProvider>
        <Probe />
      </LocalProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("tenant-id")).toHaveTextContent("local");
    });
    expect(screen.getByTestId("is-owner")).toHaveTextContent("true");
  });

  it("exposes the local workspace as an owned tenant, so owner-gated lists are not empty", async () => {
    fetchMock.mockResponses(JSON.stringify({ id: "local" }), "[]");

    render(
      <LocalProvider>
        <Probe />
      </LocalProvider>,
    );

    // DataSourceSection filters availableTenants by isOwner to decide which
    // workspaces a connector can be routed to; an empty list disables the UI.
    await waitFor(() => {
      expect(screen.getByTestId("owned-count")).toHaveTextContent("1");
    });
    expect(screen.getByTestId("tenant-count")).toHaveTextContent("1");
  });

  it.each([true, false])("takes the ownership of a team from the server (%s)", async (owned) => {
    fetchMock.mockResponses(
      JSON.stringify({ id: "u-1", team_id: "t-1" }),
      JSON.stringify([
        { id: "t-0", name: "Other", is_owner: !owned },
        { id: "t-1", name: "Example", is_owner: owned },
      ]),
    );

    render(
      <LocalProvider>
        <Probe />
      </LocalProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("tenant-id")).toHaveTextContent("t-1");
    });
    expect(screen.getByTestId("is-owner")).toHaveTextContent(String(owned));
  });

  it("keeps what the browser remembers apart by team", async () => {
    fetchMock.mockResponses(JSON.stringify({ id: "u-1", team_id: "t-1" }), JSON.stringify([{ id: "t-1", name: "Example" }]));
    render(<LocalProvider><Probe /></LocalProvider>);
    // Nothing is read or stored before the team is known.
    expect(screen.getByTestId("instance-id")).toHaveTextContent("none");
    await waitFor(() => expect(screen.getByTestId("instance-id")).toHaveTextContent("t-1"));
  });

  describe("choosing the team to work in", () => {
    const TEAMS = JSON.stringify([{ id: "t-0", name: "Other" }, { id: "t-1", name: "Example" }]);
    const names = () => screen.getAllByRole("button").map((button) => button.textContent);
    beforeEach(() => { jest.clearAllMocks(); mockPathname = "/dashboard"; });

    it.each([[false, ["t-0", "t-1", "local"]], [true, ["t-0", "t-1"]]])("offers all teams, and one's own space only where there is one (approval: %s)", async (approval, offered) => {
      fetchMock.mockResponses(JSON.stringify({ id: "u-1", team_id: "t-1", approval_required: approval }), TEAMS);
      render(<LocalProvider><Probe /></LocalProvider>);
      await screen.findByRole("button", { name: "t-0" });
      expect(names()).toEqual(offered);
    });

    it.each([
      ["/dashboard", "/dashboard", "t-0", "t-0"], ["/datasets/d-1", "/datasets", "t-0", "t-0"],
      ["/settings/teams/t-1/llm", "/settings/teams/t-1/llm", "t-0", "t-0"], ["/", "/", "local", null],
    ])("starts over from %s at %s", async (from, to, chosen, sent) => {
      mockPathname = from;
      fetchMock.mockResponses(JSON.stringify({ id: "u-1", team_id: "t-1" }), TEAMS, "{}");
      render(<LocalProvider><Probe /></LocalProvider>);
      fireEvent.click(await screen.findByRole("button", { name: chosen }));

      await waitFor(() => expect(loadPage).toHaveBeenCalledWith(to));
      const [url, options] = fetchMock.mock.calls[2];
      expect(String(url)).toMatch(/\/v1\/permissions\/tenants\/select$/);
      expect(JSON.parse(String(options?.body))).toEqual({ tenantId: sent });
    });

    it("stays and shows the reason when the server refuses", async () => {
      fetchMock.mockResponses(JSON.stringify({ id: "u-1", team_id: "t-1" }), TEAMS, ["{}", { status: 404 }]);
      render(<LocalProvider><Probe /></LocalProvider>);
      fireEvent.click(await screen.findByRole("button", { name: "t-0" }));

      await waitFor(() => expect(notifyError).toHaveBeenCalledWith("Team not changed", expect.any(Error), expect.any(Function)));
      expect(loadPage).not.toHaveBeenCalled();
    });
  });

  it("does not claim ownership before the tenant is resolved", () => {
    // Probe never resolves, so tenant stays null. isOwner must stay false
    // rather than defaulting to true, matching the cloud behaviour.
    fetchMock.mockResponseOnce(() => new Promise(() => {}));

    render(
      <LocalProvider>
        <Probe />
      </LocalProvider>,
    );

    expect(screen.getByTestId("tenant-id")).toHaveTextContent("none");
    expect(screen.getByTestId("is-owner")).toHaveTextContent("false");
  });
});
