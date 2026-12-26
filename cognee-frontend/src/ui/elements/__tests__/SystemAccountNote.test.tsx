import { render, screen } from "@testing-library/react";
import { automationCards } from "@/modules/integrations/automationCards";
import { SystemAccountNote } from "../SystemAccountNote";

let mockAccount: object | undefined;
jest.mock("@/modules/accounts/useAccount", () => ({ useAccount: () => ({ data: mockAccount }) }));

it("names a system account to an administrator who can make one", () => {
  mockAccount = { isAdministrator: true, approvalRequired: true };
  render(<SystemAccountNote />);
  expect(screen.getByRole("link", { name: "Accounts" })).toHaveAttribute("href", "/settings/system-accounts");
});

it.each([
  ["somebody else", { isAdministrator: false, approvalRequired: true }],
  ["an administrator without the page for it", { isAdministrator: true, approvalRequired: false }],
  ["a cloud account", undefined],
])("says nothing to %s", (_, account) => {
  mockAccount = account;
  const { container } = render(<SystemAccountNote />);
  expect(container).toBeEmptyDOMElement();
});

it("belongs to every automation", () => {
  expect(automationCards(((key: string) => key) as never).map(({ key, forAutomation }) => [key, forAutomation])).toEqual([["n8n", true], ["dify", true]]);
});
