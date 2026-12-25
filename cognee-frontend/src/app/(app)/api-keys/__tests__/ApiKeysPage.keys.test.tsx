import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import ApiKeysPage from "../ApiKeysPage";

const mockInstance = {}; // One object, as from the provider: the page loads its list again for a new one.
jest.mock("@/modules/tenant/TenantProvider", () => ({
  useCogniInstance: () => ({ cogniInstance: mockInstance, serviceUrl: "https://cognee.example.com", isInitializing: false }),
  useTenant: () => ({ tenant: { tenant_id: "local" }, hasAccess: true, tenantReady: true }),
}));
jest.mock("@/utils", () => ({ isCloudEnvironment: () => false }));
jest.mock("@/modules/analytics", () => ({ TrackPageView: () => null, trackEvent: jest.fn() }));
jest.mock("@/modules/apiKeys/getMyUserId", () => ({ __esModule: true, default: async () => "user-1" }));

const mockGetApiKeys = jest.fn();
jest.mock("@/modules/apiKeys/getApiKeys", () => ({ __esModule: true, default: () => mockGetApiKeys() }));
const mockCreateApiKey = jest.fn();
jest.mock("@/modules/apiKeys/createAPIKey", () => ({ __esModule: true, default: (...a: unknown[]) => mockCreateApiKey(...a) }));
const mockDeleteApiKey = jest.fn();
jest.mock("@/modules/apiKeys/deleteAPIKey", () => ({ __esModule: true, default: (...a: unknown[]) => mockDeleteApiKey(...a) }));
const mockShow = jest.fn();
jest.mock("@mantine/notifications", () => ({ notifications: { show: (...a: unknown[]) => mockShow(...a) } }));

const FULL_KEY = "ab12cd34ef56ab12cd34ef56";
const key = (over = {}) => ({
  id: "k-1", name: "laptop", label: "ab12cd34****", kind: "personal", agentName: null,
  createdAt: "2026-12-25T01:00:00Z", lastUsedAt: null, ...over,
});
const renderPage = () => render(<MantineProvider><ApiKeysPage /></MantineProvider>);

async function openRevoke() {
  fireEvent.click(await screen.findByRole("button", { name: "Revoke" }));
  return screen.findByRole("dialog", { name: "Revoke API key" });
}

async function createKey() {
  await screen.findByText("No API keys yet");
  mockCreateApiKey.mockResolvedValue({ ok: true, key: { id: "k-1", key: FULL_KEY } });
  mockGetApiKeys.mockResolvedValue([key()]);
  fireEvent.click(screen.getAllByTestId("api-key-create-open")[0]);
  fireEvent.change(screen.getByTestId("api-key-name-input"), { target: { value: "laptop" } });
  fireEvent.click(screen.getByTestId("api-key-create-submit"));
  return screen.findByRole("dialog", { name: "API key created" });
}

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, "error").mockImplementation(() => {});
  mockGetApiKeys.mockResolvedValue([]);
  mockDeleteApiKey.mockResolvedValue(undefined);
});
afterEach(() => jest.restoreAllMocks());

it("shows a new key in full once, with a notice, and only its first characters after that", async () => {
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  renderPage();
  const dialog = await createKey();

  expect(within(dialog).getByTestId("api-key-new-value")).toHaveTextContent(FULL_KEY);
  expect(dialog).toHaveTextContent("It will not be shown again.");
  fireEvent.click(within(dialog).getByRole("button", { name: "Copy key" }));
  expect(await within(dialog).findByRole("button", { name: "Copied" })).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledWith(FULL_KEY);

  fireEvent.keyDown(dialog, { key: "Escape" });
  expect(screen.getByTestId("api-key-new-value")).toBeInTheDocument();
  fireEvent.click(within(dialog).getByRole("button", { name: "I have saved it" }));

  await waitFor(() => expect(screen.queryByText(FULL_KEY)).not.toBeInTheDocument());
  expect(screen.getByText("ab12cd34****")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Copy key" })).not.toBeInTheDocument();
});

it("says so when the browser has no clipboard, and leaves the key on the screen", async () => {
  Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  renderPage();
  const dialog = await createKey();

  fireEvent.click(within(dialog).getByRole("button", { name: "Copy key" }));

  await waitFor(() => expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ title: "Copy failed" })));
  expect(within(dialog).getByTestId("api-key-new-value")).toHaveTextContent(FULL_KEY);
});

it("marks the keys of plugins and agents", async () => {
  mockGetApiKeys.mockResolvedValue([
    key(),
    key({ id: "k-2", name: "claude-code", kind: "plugin", agentName: "claude-code" }),
    key({ id: "k-3", name: null, label: null, kind: "agent", agentName: "night-shift", lastUsedAt: "2026-12-25T02:00:00Z" }),
  ]);
  renderPage();

  expect(await screen.findByText("Personal")).toBeInTheDocument();
  expect(screen.getByText("Plugin")).toBeInTheDocument();
  expect(screen.getByText("Agent")).toBeInTheDocument();
  expect(screen.getByText("night-shift")).toBeInTheDocument();
  expect(screen.getByText("Unnamed")).toBeInTheDocument();
  expect(screen.getAllByText("Never")).toHaveLength(2);
});

it("asks before revoking, naming the key, and keeps it on Cancel", async () => {
  mockGetApiKeys.mockResolvedValue([key()]);
  renderPage();

  const dialog = await openRevoke();
  expect(dialog).toHaveTextContent("Revoke laptop (ab12cd34****)? Everything that uses this key stops working at once.");
  expect(mockDeleteApiKey).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(mockDeleteApiKey).not.toHaveBeenCalled();
  expect(screen.getByText("laptop")).toBeInTheDocument();
});

it("removes a revoked key", async () => {
  mockGetApiKeys.mockResolvedValue([key()]);
  renderPage();

  fireEvent.click(within(await openRevoke()).getByRole("button", { name: "Revoke" }));

  await waitFor(() => expect(screen.queryByText("laptop")).not.toBeInTheDocument());
  expect(mockDeleteApiKey).toHaveBeenCalledWith("k-1");
});

it("reads the list again when a key was already gone", async () => {
  mockGetApiKeys.mockResolvedValueOnce([key()]).mockResolvedValue([]);
  mockDeleteApiKey.mockRejectedValue(new Error("API key not found"));
  renderPage();

  fireEvent.click(within(await openRevoke()).getByRole("button", { name: "Revoke" }));

  expect(await screen.findByText("No API keys yet")).toBeInTheDocument();
  expect(mockShow).toHaveBeenCalledWith(expect.objectContaining({ message: "This key no longer exists." }));
});

it("does not call a list that failed to load empty", async () => {
  mockGetApiKeys.mockRejectedValue(new Error("Internal Server Error"));
  renderPage();

  expect(await screen.findByRole("alert")).toHaveTextContent("Could not load the keys");
  expect(screen.queryByText("No API keys yet")).not.toBeInTheDocument();
});

it("shows the user ID, and nothing about Cognee Cloud on a self-hosted server", async () => {
  renderPage();

  expect(await screen.findByText("user-1")).toBeInTheDocument();
  expect(screen.queryByText("API Reference")).not.toBeInTheDocument();
  expect(screen.queryByText(/X-Tenant-Id/)).not.toBeInTheDocument();
  expect(screen.getByText("Not assigned (local mode)")).toBeInTheDocument();
});
