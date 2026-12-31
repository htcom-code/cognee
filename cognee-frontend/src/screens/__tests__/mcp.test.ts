import type { McpWish } from "@cognee-ui/screens";
import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { mcpSourcePlace } from "../places";
import { mcpAdminServer, mcpServer } from "../servers/mcp";

jest.mock("@/modules/instances/localFetch");
jest.mock("@/utils/withBasePath", () => ({ BASE_PATH: "/cognee", withBasePath: (url: string) => url.startsWith("/") ? `/cognee${url}` : url }));
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

const PICTURE = "/api/v1/integrations/mcp/images/i1";
const wish: McpWish = {
  name: "Wiki", image: PICTURE, address: "https://wiki.example/mcp", signIn: "key", whose: "each", teamId: null, reach: "read", asks: true, tools: ["fetch"], saidReads: [], bring: null,
};
let sent: { key: string; body: unknown }[] = [];
/** Answers every request with this. Null is a 204. */
function server(answer: unknown) {
  sent = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (path, { method = "GET", body } = {}) => {
    sent.push({ key: `${method} ${path}`, body: typeof body === "string" ? JSON.parse(body) : undefined });
    if (answer instanceof Error) throw answer;
    return { ok: true, status: answer === null ? 204 : 200, json: async () => answer } as Response;
  });
}
const refusal = (status: number, code?: string) => new HttpError(status, "", "", code === undefined ? undefined : { code });

it("shows the pictures under the path of the pages, and sends them back without it", async () => {
  server({ sources: [{ ...wish, id: "s1", pending: { ...wish, image: "data:image/png;base64,AA" } }], teams: [] });
  const list = await mcpAdminServer.list();
  expect(list).toMatchObject({ ok: true, value: { sources: [{ image: `/cognee${PICTURE}`, pending: { image: "data:image/png;base64,AA" } }] } });
  server(null);
  expect(await mcpAdminServer.save("s1", { ...wish, image: `/cognee${PICTURE}` })).toEqual({ ok: true, value: null });
  expect(sent).toEqual([{ key: "PUT /v1/integrations/mcp/sources/s1", body: wish }]);
  server({ cards: [{ id: "s1", image: PICTURE }, { id: "s2", image: null }], administers: false, mayWrite: false });
  expect(await mcpServer.cards()).toEqual({ ok: true, value: { cards: [{ id: "s1", image: `/cognee${PICTURE}` }, { id: "s2", image: null }], administers: false, mayWrite: false } });
});

it("checks an address without leaving when no browser is needed", async () => {
  const checked = { tools: [], known: null, suggest: null, account: null };
  server({ id: "s1", leave: null, image: PICTURE, checked });
  expect(await mcpAdminServer.check(null, { ...wish, image: `/cognee${PICTURE}` }, "secret", false)).toEqual({ ok: true, value: { id: "s1", image: `/cognee${PICTURE}`, checked } });
  expect(sent).toEqual([{ key: "POST /v1/integrations/mcp/sources/check", body: { id: null, wish, key: "secret", imageRemoved: false } }]);
  server({ id: "s1", leave: null, image: null, checked });
  expect(await mcpAdminServer.check("s1", { ...wish, image: null }, "", true)).toEqual({ ok: true, value: { id: "s1", image: null, checked } });
});

it.each([
  [409, "no_answer", "noAnswer"], [409, "not_mcp", "notMcp"], [409, "refused", "refused"], [409, "wrong_key", "wrongKey"], [409, "no_tools", "noTools"],
  [409, "tool_fails", "toolFails"], [409, "cannot_keep", "cannotKeep"], [403, undefined, "notAllowed"], [404, undefined, "gone"], [500, undefined, "unknown"],
])("names the problem of a %d %s", async (status, code, problem) => {
  server(refusal(status, code));
  expect(await mcpAdminServer.check(null, wish, "", false)).toEqual({ ok: false, problem });
  expect(await mcpServer.connect("s1", "read", "")).toEqual({ ok: false, problem });
});

it("asks for what each button means", async () => {
  server(null);
  await mcpAdminServer.turn("s1", false);
  await mcpAdminServer.drop("s1");
  await mcpAdminServer.remove("s1");
  await mcpServer.change("s1", "write");
  await mcpServer.end("s1");
  expect(sent).toEqual([
    { key: "PUT /v1/integrations/mcp/sources/s1/on", body: { on: false } },
    { key: "DELETE /v1/integrations/mcp/sources/s1/pending", body: undefined },
    { key: "DELETE /v1/integrations/mcp/sources/s1", body: undefined },
    { key: "PUT /v1/integrations/mcp/cards/s1/account", body: { reach: "write" } },
    { key: "DELETE /v1/integrations/mcp/cards/s1/account", body: undefined },
  ]);
});

it("reads a source from the address", () => {
  expect([mcpSourcePlace([]), mcpSourcePlace(["new"]), mcpSourcePlace(["s1", "more"])]).toEqual([null, "new", undefined]);
});
