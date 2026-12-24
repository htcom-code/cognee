/** @jest-environment-options {"url": "https://ui.example.test/local-login"} */
import { render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import LocalSignInForm from "../partials/LocalSignInForm";

const renderForm = () => render(<MantineProvider><LocalSignInForm /></MantineProvider>);

describe("OIDC sign-in", () => {
  beforeEach(() => {
    fetchMock.resetMocks();
    window.history.replaceState(null, "", "/local-login");
  });

  it("links to the backend's login route when a provider is configured", async () => {
    fetchMock.mockResponseOnce(JSON.stringify({ enabled: true, provider_name: "Example SSO" }));

    renderForm();

    const link = await screen.findByRole("link", { name: "Sign in with Example SSO" });
    expect(link.getAttribute("href")).toBe("https://ui.example.test:8000/api/v1/auth/oidc-login");
    expect(fetchMock.mock.calls[0][0]).toBe("https://ui.example.test:8000/api/v1/auth/oidc-config");
  });

  it.each([
    ["has no provider", () => fetchMock.mockResponseOnce(JSON.stringify({ enabled: false, provider_name: null }))],
    ["is older and has no such route", () => fetchMock.mockResponseOnce("{}", { status: 404 })],
  ])("shows only the password form when the backend %s", async (_case, backend) => {
    backend();

    renderForm();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByRole("button", { name: "Sign in" })).toBeTruthy();
  });

  it.each([
    ["account_exists", "Another account already uses your email"],
    ["invalid_id_token", "Sign-in failed (invalid_id_token)"],
  ])("says why the sign-in failed: %s", async (code, message) => {
    window.history.replaceState(null, "", `/local-login?oidc_error=${code}`);
    fetchMock.mockResponseOnce(JSON.stringify({ enabled: true, provider_name: "SSO" }));

    renderForm();

    expect((await screen.findByRole("alert")).textContent).toContain(message);
    await screen.findByRole("link");
  });
});
