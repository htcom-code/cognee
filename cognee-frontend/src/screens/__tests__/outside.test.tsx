/** @jest-environment-options {"url": "https://ui.example.test/home"} */
import { render, screen, waitFor } from "@testing-library/react";
import en from "@cognee-ui/screens/messages/en.json";
import ScreensApp from "../ScreensApp";
import Welcome from "../Welcome";

const mockRouter = { replace: jest.fn(), push: jest.fn(), refresh: jest.fn() };
let mockPath = "/home";
jest.mock("next/navigation", () => ({ usePathname: () => mockPath, useRouter: () => mockRouter }));

// The backend answers 401 to an account that is not approved, for everything but the
// account itself. Taken for a login that has ended, that sent the person back to the
// sign-in page before they could read why they cannot go in.
const OPEN = ["/health", "/v1/account", "/v1/account/teams", "/v1/account/team-requests"];

const pathOf = (url: string) => new URL(url).pathname.replace(/^\/api(?=\/v1\/)/, "");

function serve(account: object) {
  fetchMock.mockResponse(async (request) => {
    const path = pathOf(request.url);
    if (!OPEN.includes(path)) return { status: 401, body: "{}" };
    return JSON.stringify(path === "/v1/account" ? account : []);
  });
}

const account = { email: "ada@example.com", since: "2026-12-26T10:00:00Z", reason: null, team_id: null, has_asked: false, has_connected: false, is_administrator: false, may_create_team: false };
const waiting = { ...account, status: "waiting" };
const rejected = { ...account, status: "rejected", reason: "Please write from your work address." };

beforeEach(() => {
  fetchMock.resetMocks();
  window.matchMedia = jest.fn().mockReturnValue({ matches: false });
});

afterEach(() => {
  const refused = fetchMock.mock.calls.map(([url]) => pathOf(String(url))).filter((path) => !OPEN.includes(path));
  expect(refused).toEqual([]);
});

it.each([waiting, rejected])("leads an account that is $status to the page that says so", async (one) => {
  mockPath = "/home";
  serve(one);
  render(<ScreensApp locale="en" messages={en}><p>Inside</p></ScreensApp>);
  await waitFor(() => expect(mockRouter.replace).toHaveBeenCalledWith("/welcome"));
  expect(screen.queryByText("Inside")).toBeNull();
});

it.each([
  [waiting, "Your account waits for approval"],
  [rejected, "Please write from your work address."],
])("stays there and tells how it stands", async (one, text) => {
  mockPath = "/welcome";
  serve(one);
  render(<ScreensApp locale="en" messages={en}><Welcome /></ScreensApp>);
  expect(await screen.findByText(text)).toBeTruthy();
});
