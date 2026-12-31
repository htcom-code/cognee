import { AppProvider, McpSourcesPage, type AppContext, type Checked, type LinkProps } from "@cognee-ui/screens";
import en from "@cognee-ui/screens/messages/en.json";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { IntlProvider } from "use-intl";
import localFetch from "@/modules/instances/localFetch";
import { mcpAdminServer } from "../servers/mcp";

jest.mock("@/modules/instances/localFetch");
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

const TEAM = "7d3c1f0e-0000-4000-8000-000000000001";
const app = {
  Link: ({ href, ...rest }: LinkProps) => <a href={href} {...rest} />, path: "/settings/sources/new", go: () => {}, theme: "light", setTheme: () => {}, language: "en", setLanguage: () => {},
  graphLook: "most", setGraphLook: () => {}, account: { email: "a@example.com" }, teams: [{ id: TEAM, name: "Harbor" }], teamId: TEAM, selectTeam: () => {}, signOut: () => {},
} as unknown as AppContext;
const checked = { account: "a@example.com", tools: [], suggest: null, known: null } as unknown as Checked;

// The backend refuses a wish with a team for accounts of their own, and one without a team for the account of a team
// (`_require_usable` in cognee/modules/integrations/mcp/sources.py). So this looks at what leaves the browser.
it.each([
  ["each", /^Everybody their own/, null],
  ["team", /^One account for a team/, TEAM],
])("sends the team only with the account of a team: %s", async (whose, choice, teamId) => {
  const sent: { wish: unknown }[] = [];
  fetchMock.mockImplementation(async (path, { body } = {}) => {
    const checks = String(path).endsWith("/sources/check");
    if (checks) sent.push(JSON.parse(String(body)));
    return { ok: true, status: 200, json: async () => checks ? { id: "s1", leave: null, image: null, checked } : { sources: [], teams: app.teams } } as Response;
  });
  render(<IntlProvider locale="en" messages={en} timeZone="UTC"><AppProvider value={app}><McpSourcesPage server={mcpAdminServer} openId="new" returned={null} /></AppProvider></IntlProvider>);
  fireEvent.change(await screen.findByLabelText("Name"), { target: { value: "Wiki" } });
  fireEvent.change(screen.getByLabelText("Address of the MCP server"), { target: { value: "https://wiki.example/mcp" } });
  fireEvent.click(screen.getByRole("radio", { name: choice }));
  fireEvent.click(screen.getByRole("button", { name: "Sign in and check" }));
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0].wish).toEqual({
    name: "Wiki", image: null, address: "https://wiki.example/mcp", signIn: "browser", whose, teamId, reach: "read", asks: true, tools: [], saidReads: [], bring: null,
  });
});
