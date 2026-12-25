import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render as renderBare, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import { LocalProvider } from "../LocalProvider";
import { useTenant } from "../TenantContext";

// As in QueryProvider: the list read at the start is not asked for again at once.
const queries = () => new QueryClient({ defaultOptions: { queries: { staleTime: 60_000 } } });
const render = (page: ReactElement) => renderBare(<QueryClientProvider client={queries()}>{page}</QueryClientProvider>);

// The backend's access token lasts an hour, so a tab opened later than that
// starts with a 401 from the auth probe. The refresh cookie renews the login;
// only when that fails does the user have to sign in again.

jest.mock("@/ui/layout/AccountGate", () => ({ __esModule: true, default: ({ account }: { account: { status: string } }) => <p>gate: {account.status}</p> }));

function Probe() {
  const { tenant } = useTenant();
  return <span data-testid="tenant-id">{tenant?.tenant_id ?? "none"}</span>;
}

const requested = () => fetchMock.mock.calls.map(([url]) => String(url).replace(/^.*\/api\/v1/, ""));

describe("LocalProvider login renewal", () => {
  beforeEach(() => {
    // LocalProvider skips its auth probe on the login page.
    window.history.replaceState({}, "", "/dashboard");
    fetchMock.resetMocks();
    jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it("renews an expired login instead of sending the user to sign in", async () => {
    fetchMock.mockResponses(
      ["", { status: 401 }],
      ["", { status: 200 }],
      [JSON.stringify({ id: "local" }), { status: 200 }],
      ["[]", { status: 200 }],
    );

    render(<LocalProvider><Probe /></LocalProvider>);

    await waitFor(() => {
      expect(screen.getByTestId("tenant-id")).toHaveTextContent("local");
    });
    expect(requested()).toEqual(["/account", "/auth/refresh", "/account", "/permissions/tenants/me"]);
  });

  it("sets up the workspace with the team the account works in", async () => {
    fetchMock.mockResponses(
      JSON.stringify({ id: "u-1", team_id: "t-1" }),
      JSON.stringify([{ id: "t-0", name: "Other" }, { id: "t-1", name: "Example" }]),
    );

    render(<LocalProvider><Probe /></LocalProvider>);

    await waitFor(() => {
      expect(screen.getByTestId("tenant-id")).toHaveTextContent("t-1");
    });
  });

  it("shows a backend error during the renewal instead of sending the user to sign in", async () => {
    fetchMock.mockResponses(["", { status: 401 }], [JSON.stringify({ detail: "Database is busy" }), { status: 503 }]);

    render(<LocalProvider><Probe /></LocalProvider>);

    expect(await screen.findByText("Connection Error")).toBeInTheDocument();
    expect(screen.getByText("Database is busy")).toBeInTheDocument();
    expect(requested()).toEqual(["/account", "/auth/refresh"]);
  });

  it("shows a refusal as an error: a 403 is not a missing login", async () => {
    fetchMock.mockResponses(["", { status: 403, statusText: "Forbidden" }]);

    render(<LocalProvider><Probe /></LocalProvider>);

    expect(await screen.findByText("Connection Error")).toBeInTheDocument();
    expect(requested()).toEqual(["/account"]);
  });

  it("does not set up the workspace when the login cannot be renewed", async () => {
    fetchMock.mockResponses(["", { status: 401 }], ["", { status: 401 }]);

    render(<LocalProvider><Probe /></LocalProvider>);

    await waitFor(() => {
      expect(requested()).toEqual(["/account", "/auth/refresh"]);
    });
    expect(screen.getByTestId("tenant-id")).toHaveTextContent("none");
  });

  it.each([
    ["waiting", { status: "waiting", approval_required: true, team_id: null }],
    ["rejected", { status: "rejected", approval_required: true, team_id: null }],
    ["approved", { status: "approved", approval_required: true, team_id: null }],
  ])("opens nothing of the app for an account that is %s and in no team", async (status, account) => {
    fetchMock.mockResponses(JSON.stringify(account));

    render(<LocalProvider><Probe /></LocalProvider>);

    expect(await screen.findByText(`gate: ${status}`)).toBeInTheDocument();
    expect(screen.queryByTestId("tenant-id")).not.toBeInTheDocument();
    expect(requested()).toEqual(["/account"]);
  });
});
