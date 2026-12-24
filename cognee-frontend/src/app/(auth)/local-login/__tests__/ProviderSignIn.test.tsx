/** @jest-environment-options {"url": "https://ui.example.test/local-login"} */
import { render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import LocalSignInForm from "../partials/LocalSignInForm";

const renderForm = () => render(<MantineProvider><LocalSignInForm /></MantineProvider>);

describe("provider sign-in", () => {
  beforeEach(() => {
    fetchMock.resetMocks();
    window.history.replaceState(null, "", "/local-login");
  });

  it("links to the backend's login route of each configured provider", async () => {
    fetchMock.mockResponseOnce(JSON.stringify([{ key: "google", name: "Google" }, { key: "github", name: "GitHub" }]));

    renderForm();

    const google = await screen.findByRole("link", { name: "Sign in with Google" });
    const github = screen.getByRole("link", { name: "Sign in with GitHub" });
    expect(google.getAttribute("href")).toBe("https://ui.example.test:8000/api/v1/auth/provider-login?provider=google");
    expect(github.getAttribute("href")).toBe("https://ui.example.test:8000/api/v1/auth/provider-login?provider=github");
    expect(fetchMock.mock.calls[0][0]).toBe("https://ui.example.test:8000/api/v1/auth/providers");
  });

  it("carries the MCP login that sent the browser here", async () => {
    const mcpLogin = "client_id=cognee-mcp&state=a%26b";
    window.history.replaceState(null, "", `/local-login?${new URLSearchParams({ mcp_login: mcpLogin })}`);
    fetchMock.mockResponseOnce(JSON.stringify([{ key: "google", name: "Google" }]));

    renderForm();

    const google = await screen.findByRole("link", { name: "Sign in with Google" });
    const query = new URL(google.getAttribute("href")!).searchParams;
    expect(Object.fromEntries(query)).toEqual({ provider: "google", mcp_login: mcpLogin });
  });

  it.each([
    ["has no provider", () => fetchMock.mockResponseOnce("[]")],
    ["is older and has no such route", () => fetchMock.mockResponseOnce("{}", { status: 404 })],
  ])("shows only the password form when the backend %s", async (_case, backend) => {
    backend();

    renderForm();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it.each([
    ["account_exists", "An account with a password already uses your email"],
    ["provider_error", "Sign-in failed (provider_error)"],
  ])("says why the sign-in failed: %s", async (code, message) => {
    window.history.replaceState(null, "", `/local-login?login_error=${code}`);
    fetchMock.mockResponseOnce(JSON.stringify([{ key: "google", name: "Google" }]));

    renderForm();

    expect((await screen.findByRole("alert")).textContent).toContain(message);
    await screen.findByRole("link");
  });
});
