import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { listSessions } from "@/modules/sessions/getSessions";
import ConnectionsPage from "../page";

const AGENT = { id: "a-1", email: "bot@example.com", agent_type: "helper", agent_short_id: "1", is_agent: true, is_default: false, status: "LIVE", api_key_count: 1, created_at: null, last_active: null };
let mockAgents: object[] = [];
const mockInstance = {
  fetch: jest.fn(async (url: string, options?: { method?: string }) => {
    if (options?.method) throw new Error("Your access is read only.");
    return { ok: true, json: async () => (url === "/v1/activity/agents" ? mockAgents : []) };
  }),
};
const mockDatasets = [{ id: "ds-1", name: "notes" }];
const mockNotify = jest.fn();
jest.mock("@/modules/tenant/TenantProvider", () => ({ useCogniInstance: () => ({ cogniInstance: mockInstance, isInitializing: false }) }));
jest.mock("@/ui/layout/FilterContext", () => ({ useFilter: () => ({ datasets: mockDatasets }) }));
jest.mock("@/modules/sessions/getSessions", () => ({ ...jest.requireActual("@/modules/sessions/getSessions"), listSessions: jest.fn() }));
jest.mock("@/modules/analytics", () => ({ TrackPageView: () => null, trackEvent: jest.fn() }));
jest.mock("@mantine/notifications", () => ({ notifications: { show: (...args: unknown[]) => mockNotify(...args) } }));

async function open(): Promise<void> {
  render(<MantineProvider><ConnectionsPage /></MantineProvider>);
  await screen.findByRole("heading", { name: "Connections" });
}

beforeEach(() => {
  mockNotify.mockClear();
  mockAgents = [AGENT];
  jest.mocked(listSessions).mockResolvedValue({ sessions: [{ session_id: "s-1", user_id: "a-1", effective_status: "completed", error_count: 0 }] } as never);
  jest.spyOn(console, "error").mockImplementation(() => {});
});

it("links the guides to the integrations page", async () => {
  mockAgents = [];
  await open();
  expect(screen.getByRole("link", { name: "Integration Guides" })).toHaveAttribute("href", "/integrations");
});

it("links a session to the sessions page", async () => {
  await open();
  expect(screen.getByRole("link", { name: /s-1/ })).toHaveAttribute("href", "/sessions?session=s-1");
});

it("shows why a dataset was not shared", async () => {
  await open();
  fireEvent.click(screen.getByRole("button", { name: "Share dataset" }));
  await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Share" })); });
  expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ title: "Sharing failed", message: "Your access is read only." }));
});

it("keeps an agent that could not be deleted and shows why", async () => {
  await open();
  fireEvent.click(screen.getByTitle("Delete agent"));
  await act(async () => { fireEvent.click(await screen.findByRole("button", { name: "Delete" })); });
  expect(mockNotify).toHaveBeenCalledWith(expect.objectContaining({ title: "Delete failed", message: "Your access is read only." }));
  expect(screen.getAllByText("helper").length).toBeGreaterThan(0);
});
