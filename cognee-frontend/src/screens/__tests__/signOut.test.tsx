/** @jest-environment-options {"url": "https://ui.example.test/sign-out"} */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import en from "@cognee-ui/screens/messages/en.json";
import loadPage from "@/utils/loadPage";
import { SignOutScreen } from "../SignIn";
import ScreensApp from "../ScreensApp";

jest.mock("@/utils/loadPage");
jest.mock("next/navigation", () => ({ usePathname: () => "/sign-out", useRouter: () => ({}) }));

// The refresh cookie is sent to the backend's auth routes only, so signing out
// has to be a request from the browser to the backend. Through the UI server,
// as it used to go, the backend would never see the cookie and the login
// would survive the sign-out.
//
// For the same reason only the backend can end the login: its cookies are not
// readable by the page. A sign-out it did not confirm leaves the user signed in.

const renderPage = () => render(<ScreensApp locale="en" messages={en}><SignOutScreen /></ScreensApp>);

describe("sign-out", () => {
  beforeEach(() => {
    fetchMock.resetMocks();
    // jsdom has none; the header asks it which theme is on.
    window.matchMedia = jest.fn().mockReturnValue({ matches: false });
  });

  it("asks the backend to end the login, with the browser's cookies, then opens the login page", async () => {
    fetchMock.mockResponseOnce("{}");

    renderPage();

    await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/sign-in"));
    expect(fetchMock.mock.calls).toEqual([
      ["https://ui.example.test:8000/api/v1/auth/logout", { method: "POST", credentials: "include" }],
    ]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("opens the login page only after the backend has answered", async () => {
    let answer!: () => void;
    fetchMock.mockResponseOnce(() => new Promise((resolve) => { answer = () => resolve("{}"); }));

    renderPage();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(loadPage).not.toHaveBeenCalled();
    answer();
    await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/sign-in"));
  });

  it.each([
    ["answers with an error", () => fetchMock.mockResponseOnce("Internal Server Error", { status: 500 })],
    ["cannot be reached", () => fetchMock.mockRejectOnce(new TypeError("Failed to fetch"))],
  ])("stays, and says the user is still signed in, when the backend %s", async (_case, backend) => {
    backend();

    renderPage();

    expect(await screen.findByRole("heading", { name: "You are still signed in" })).toBeTruthy();
    expect(loadPage).not.toHaveBeenCalled();
  });

  it("signs out when the user tries again and the backend confirms it", async () => {
    fetchMock.mockResponses(["", { status: 500 }], ["{}", { status: 200 }]);

    renderPage();
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));

    await waitFor(() => expect(loadPage).toHaveBeenCalledWith("/sign-in"));
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
