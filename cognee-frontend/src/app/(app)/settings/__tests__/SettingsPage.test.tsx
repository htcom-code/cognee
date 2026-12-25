import { render, screen } from "@testing-library/react";
import SettingsPage from "../SettingsPage";
import ProfileDialog from "../elements/ProfileDialog";
import { MantineProvider } from "@mantine/core";

let mockCloud = false;
jest.mock("@/utils/isCloudEnvironment", () => ({ __esModule: true, default: () => mockCloud }));
jest.mock("@/modules/accounts/useAccount", () => ({ useAccount: () => ({ data: undefined }) }));
jest.mock("@/modules/analytics", () => ({ TrackPageView: () => null, trackPageEvent: jest.fn() }));
jest.mock("../elements/ProfileWidget", () => ({ __esModule: true, default: () => <div>Editable profile</div> }));
jest.mock("../elements/AccountWidget", () => ({ __esModule: true, default: () => <h2>Account</h2> }));

it("keeps the settings page of the Cloud, with its sign-out route", () => {
  mockCloud = true;
  render(<SettingsPage />);
  expect(screen.getByText("Editable profile")).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Log out" })).toHaveAttribute("href", "/api/signout");
});

it("shows the account, sign-in and language of a self-hosted server in a popup", async () => {
  mockCloud = false;
  render(<MantineProvider><ProfileDialog onClose={jest.fn()} /></MantineProvider>);
  expect(await screen.findByRole("dialog", { name: "Profile" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { name: "Account" })).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "Language" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Log out" })).toHaveAttribute("href", "/local-signout");
});
