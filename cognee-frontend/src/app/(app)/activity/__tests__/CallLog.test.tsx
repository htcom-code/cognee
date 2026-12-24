import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import CallLog from "../CallLog";

const mockFetch = jest.fn();
jest.mock("@/modules/tenant/TenantProvider", () => ({
  useCogniInstance: () => ({ localInstance: { fetch: mockFetch } }),
  useTenant: () => ({ tenant: { tenant_id: "t-1", tenant_name: "Example" } }),
}));

const CALLS = [
  {
    id: "c-1", createdAt: "2026-12-25T08:00:00Z", userEmail: "member@example.com", team: "Example", source: "mcp",
    action: "share_dataset", tool: "share_dataset", target: "Example", success: true, durationMs: 1200,
    datasets: [{ state: "readable", name: "notes" }, { state: "private", name: null }],
  },
  {
    id: "c-2", createdAt: "2026-12-25T07:00:00Z", userEmail: null, team: null, source: "web",
    action: "delete_dataset", tool: null, target: null, success: false, durationMs: 40,
    datasets: [{ state: "deleted", name: null }],
  },
];

function open({ seesTeam = false, total = CALLS.length } = {}): void {
  mockFetch.mockImplementation(async (url: string) => ({
    json: async () => url.endsWith("/users")
      ? [{ id: "u-3", email: "member@example.com" }]
      : { seesTeam, total, calls: CALLS },
  }));
  render(<QueryClientProvider client={new QueryClient()}><CallLog /></QueryClientProvider>);
}

function lastQuery(): URLSearchParams {
  const urls = mockFetch.mock.calls.map(([url]) => String(url)).filter((url) => url.startsWith("/v1/activity/calls"));
  return new URLSearchParams(urls[urls.length - 1].split("?")[1]);
}

beforeEach(() => jest.clearAllMocks());

it("shows what was done, and a dataset without a name as private or deleted", async () => {
  open();

  const [, shared, deleted] = await screen.findAllByRole("row");
  for (const text of ["member@example.com", "MCP", "Share dataset", "notes", "Private dataset", "Success"]) {
    expect(within(shared).getByText(text)).toBeInTheDocument();
  }
  for (const text of ["Deleted account", "Personal", "Web", "Deleted dataset", "Failed"]) {
    expect(within(deleted).getByText(text)).toBeInTheDocument();
  }
});

it("asks the server for the chosen calls", async () => {
  open();
  await screen.findAllByRole("row");
  expect(lastQuery().get("since")).not.toBeNull();

  fireEvent.change(screen.getByLabelText("Source"), { target: { value: "mcp" } });
  fireEvent.change(screen.getByLabelText("Result"), { target: { value: "false" } });
  fireEvent.change(screen.getByLabelText("Period"), { target: { value: "null" } });
  await waitFor(() => expect(lastQuery().toString()).toBe("limit=50&offset=0&source=mcp&success=false"));
});

it("offers the people of the team only to who sees their calls", async () => {
  open();
  await screen.findAllByRole("row");
  expect(screen.queryByLabelText("Person")).not.toBeInTheDocument();
  expect(mockFetch.mock.calls.some(([url]) => url.endsWith("/users"))).toBe(false);
});

it("lets an admin choose one person", async () => {
  open({ seesTeam: true });
  await screen.findByRole("option", { name: "member@example.com" });
  fireEvent.change(screen.getByLabelText("Person"), { target: { value: "u-3" } });
  await waitFor(() => expect(lastQuery().get("user_id")).toBe("u-3"));
});

it("pages through older calls and starts over with a new filter", async () => {
  open({ total: 120 });
  await screen.findByText("1–50 of 120");
  fireEvent.click(screen.getByRole("button", { name: "Older" }));
  await screen.findByText("51–100 of 120");
  expect(lastQuery().get("offset")).toBe("50");
  fireEvent.change(screen.getByLabelText("Source"), { target: { value: "api" } });
  await waitFor(() => expect(lastQuery().get("offset")).toBe("0"));
});

it("says so when the log cannot be loaded", async () => {
  mockFetch.mockRejectedValue(new Error("down"));
  render(<QueryClientProvider client={new QueryClient()}><CallLog /></QueryClientProvider>);
  expect(await screen.findByRole("alert")).toBeInTheDocument();
});
