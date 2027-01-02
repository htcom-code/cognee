/** @jest-environment-options {"url": "https://ui.example.test/datasets"} */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import en from "@cognee-ui/screens/messages/en.json";
import ScreensApp from "../ScreensApp";

const mockRouter = {};
jest.mock("next/navigation", () => ({ usePathname: () => "/datasets", useRouter: () => mockRouter }));

const texts = en.shell.help;
const account = { email: "ada@example.com", since: "2026-12-26T10:00:00Z", status: "approved", reason: null, team_id: "t1", has_asked: false, has_connected: false, may_create_team: false };
const pathOf = (url: string) => new URL(url).pathname.replace(/^\/api(?=\/v1\/)/, "");

interface Contact { status: number; address?: string | null }

async function openHelp(isAdministrator: boolean, contact: Contact) {
  fetchMock.mockResponse(async (request) => {
    const path = pathOf(request.url);
    if (path === "/v1/contact") return { status: contact.status, body: JSON.stringify({ address: contact.address }) };
    const answers: Record<string, unknown> = {
      "/v1/account": { ...account, is_administrator: isAdministrator },
      "/v1/permissions/tenants/me": [{ id: "t1", name: "Team" }],
    };
    return path in answers ? JSON.stringify(answers[path]) : { status: 404, body: "{}" };
  });
  render(<ScreensApp locale="en" messages={en}><p>Inside</p></ScreensApp>);
  const button = await screen.findByRole("button", { name: texts.title });
  await waitFor(() => expect(fetchMock.mock.calls.some(([url]) => pathOf(String(url)) === "/v1/contact")).toBe(true));
  fireEvent.click(button);
  await screen.findByText(texts.links.docs);
}

beforeEach(() => {
  fetchMock.resetMocks();
  window.matchMedia = jest.fn().mockReturnValue({ matches: false });
});

it("leads an administrator of the server to the setting", async () => {
  await openHelp(true, { status: 200, address: null });
  expect((await screen.findByText(texts.noContact.set)).closest("a")?.getAttribute("href")).toBe("/settings/contact");
});

it("tells everybody else that nobody is set", async () => {
  await openHelp(false, { status: 200, address: null });
  expect(await screen.findByText(texts.noContact.note, { exact: false })).toBeTruthy();
  expect(screen.queryByText(texts.noContact.set)).toBeNull();
});

it.each<[string, Contact]>([
  ["somebody is set", { status: 200, address: "help@example.com" }],
  ["the server cannot say", { status: 500 }],
])("says nothing of it when %s", async (_case, contact) => {
  await openHelp(true, contact);
  if (contact.address) await screen.findByText(texts.links.contact);
  expect(screen.queryByText(texts.noContact.set)).toBeNull();
});
