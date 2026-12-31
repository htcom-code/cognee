import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { sessionPlace } from "../places";
import { conversationServer } from "../servers/sessions";

jest.mock("@/modules/instances/localFetch");
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

/** Every request gets this answer. A number is a status that fails. */
function server(answer: unknown) {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => {
    if (typeof answer === "number") throw new HttpError(answer, "", "");
    return { status: answer === undefined ? 204 : 200, json: async () => answer } as Response;
  });
}
const sent = () => { const [path, init] = fetchMock.mock.lastCall!; return `${init?.method} ${path}`; };
const all = { period: "30d", tool: null, find: "", sign: null, after: null } as const;

it("asks for a page of the list, narrowed as the person wants it", async () => {
  const page = { conversations: [], hasMore: false, tools: [], counts: { all: 0, failed: 0, low: 0 } };
  server(page);
  expect(await conversationServer.list(all)).toEqual({ ok: true, value: page });
  expect(sent()).toBe("GET /v1/conversations?range=30d&find=");
  await conversationServer.list({ period: "all", tool: "Claude Code", find: "a&b", sign: "low", after: "me:1" });
  expect(sent()).toBe("GET /v1/conversations?range=all&find=a%26b&tool=Claude+Code&sign=low&after=me%3A1");
});

it("reads one whose id has any characters in it, and what was before", async () => {
  server({ id: "me:a/b", entries: [{ id: "1" }], hasEarlier: true });
  expect(await conversationServer.read("me:a/b")).toMatchObject({ ok: true, value: { id: "me:a/b" } });
  expect(sent()).toBe("GET /v1/conversations/me%3Aa%2Fb");
  expect(await conversationServer.earlier("me:a/b", "7")).toEqual({ ok: true, value: { entries: [{ id: "1" }], hasEarlier: true } });
  expect(sent()).toBe("GET /v1/conversations/me%3Aa%2Fb?before=7");
});

it("reads what the models were used for, and sets a price where the server has none", async () => {
  const usage = { models: [], maySetPrice: true };
  server(usage);
  expect(await conversationServer.usage("7d")).toEqual({ ok: true, value: usage });
  expect(sent()).toBe("GET /v1/conversations/usage?range=7d");
  expect(await conversationServer.setPrice("local/model", { read: 0, wrote: 0 }, "7d")).toEqual({ ok: true, value: usage });
  expect(sent()).toBe("PUT /v1/conversations/usage/price?range=7d");
  expect(JSON.parse(String(fetchMock.mock.lastCall![1]?.body))).toEqual({ model: "local/model", price: { read: 0, wrote: 0 } });
  fetchMock.mockRejectedValue(new HttpError(409, "", "", { code: "price_known" }));
  expect(await conversationServer.setPrice("m", null, "all")).toEqual({ ok: false, problem: "priceKnown" });
});

it("deletes one", async () => {
  server(undefined);
  expect(await conversationServer.remove("me:1")).toEqual({ ok: true, value: null });
  expect(sent()).toBe("DELETE /v1/conversations/me%3A1");
});

it.each([[403, "notAllowed"], [404, "gone"], [409, "off"], [500, "unknown"]])("names the problem of a %d", async (status, problem) => {
  server(status);
  expect(await conversationServer.list(all)).toEqual({ ok: false, problem });
});

it("finds the conversation in an address", () => {
  expect([sessionPlace([]), sessionPlace(["me:a/b"]), sessionPlace(["a", "b"])]).toEqual([null, "me:a/b", undefined]);
});
