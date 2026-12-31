import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { searchServer } from "../servers/search";

jest.mock("@/modules/instances/localFetch");
let settings: unknown[] | Error = [];
beforeEach(() => { settings = []; });
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

function server(answer: unknown) {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (path) => {
    const said = String(path).startsWith("/configuration/") ? settings : answer;
    if (said instanceof Error) throw said;
    return { ok: true, status: 200, json: async () => said } as Response;
  });
}
const refusal = (status: number, code?: string) => new HttpError(status, "", "", code === undefined ? undefined : { code });
const sent = () => { const [path, init] = fetchMock.mock.lastCall!; return `${init?.method} ${path}`; };

const found = { way: "answer", answer: "In 1904.", passages: [{ document: { id: "f1", name: "ships.pdf" }, text: "The Ida was built in 1904." }], partly: true } as const;
const turn = { id: "t1", question: "When was the Ida built?", at: "2026-12-27T02:10:00Z", found, writes: [] };
const question = { datasetId: "d1", question: turn.question, way: "answer", talkId: null } as const;
const never = new AbortController().signal;

it("asks one dataset, and gives the way to stop waiting on", async () => {
  server({ conversationId: "me:search_1", turn });
  expect(await searchServer.ask(question, never, () => {})).toEqual({ ok: true, value: { talkId: "me:search_1", turn } });
  expect(sent()).toBe("POST /v1/conversations/ask");
  const [, init] = fetchMock.mock.lastCall!;
  expect(JSON.parse(String(init?.body))).toEqual({ datasetId: "d1", question: turn.question, way: "answer", conversationId: null, results: null });
  expect(init?.signal).toBe(never);
});

it("brings back as many results as the settings say", async () => {
  server({ conversationId: "me:search_1", turn });
  settings = [{ name: "pipeline-settings", configuration: { topK: 7 } }];
  await searchServer.ask(question, never, () => {});
  expect(JSON.parse(String(fetchMock.mock.lastCall![1]?.body)).results).toBe(7);
  settings = refusal(500);
  expect(await searchServer.ask(question, never, () => {})).toEqual({ ok: false, problem: "unknown" });
});

it("leaves the sources of an answer out for somebody who switched them off", async () => {
  settings = [{ name: "pipeline-settings", configuration: { includeReferences: false } }];
  const hidden = { ...turn, found: { ...found, sourcesOff: true } };
  server({ conversationId: null, turn });
  expect(await searchServer.ask(question, never, () => {})).toEqual({ ok: true, value: { talkId: null, turn: hidden } });
  server({ dataset: null, hasEarlier: false, entries: [{ ...turn, kind: "asked", answer: "In 1904." }] });
  expect(await searchServer.open("me:search_1")).toMatchObject({ ok: true, value: { turns: [hidden] } });
  const passages = { ...turn, found: { ...found, way: "passages", answer: null } };
  server({ conversationId: null, turn: passages });
  expect(await searchServer.ask({ ...question, way: "passages" }, never, () => {})).toEqual({ ok: true, value: { talkId: null, turn: passages } });
});

it.each([
  [422, "input_too_long", "tooLong"], [502, "no_answer", "noAnswer"], [403, undefined, "notAllowed"],
  [404, undefined, "gone"], [409, "other_dataset", "unknown"], [500, undefined, "unknown"],
])("names the problem of a %d %s", async (status, code, problem) => {
  server(refusal(status, code));
  expect(await searchServer.ask(question, never, () => {})).toEqual({ ok: false, problem });
});

it("lists what is known of a file whose path has any characters in it", async () => {
  const place = { id: "a", kind: "function", name: "run", file: "a b/c.py", line: 1, about: null };
  server([place]);
  expect(await searchServer.codeOf("d1", "a b/c.py")).toEqual({ ok: true, value: [place] });
  expect(sent()).toBe("GET /v1/datasets/d1/code?file=a+b%2Fc.py");
  server(refusal(403));
  expect(await searchServer.codeOf("d1", "c.py")).toEqual({ ok: false, problem: "notAllowed" });
});

it("lists only what was begun on this screen", async () => {
  server({ conversations: [{ id: "me:search_1", title: "Ida", tool: null, dataset: null, lastAt: turn.at, state: "kept" }], hasMore: false, tools: [] });
  expect(await searchServer.talks("me:search_2")).toEqual({ ok: true, value: { talks: [{ id: "me:search_1", title: "Ida", lastAt: turn.at }], hasMore: false } });
  expect(sent()).toBe("GET /v1/conversations?begunIn=search&range=all&after=me%3Asearch_2");
  server(refusal(409));
  expect(await searchServer.talks(null)).toEqual({ ok: false, problem: "off" });
});

it("opens one, also with what was asked in it elsewhere", async () => {
  const dataset = { id: "d1", name: "harbor" };
  const { id, question: asked, at } = turn;
  server({ dataset, hasEarlier: false, entries: [
    { kind: "asked", id, question: asked, at, answer: "In 1904.", found, writes: [] },
    { kind: "noted", id: "n1", at },
    { kind: "asked", id: "t2", question: "And the Bo?", at, answer: "In 1911.", found: null, writes: [] },
  ] });
  expect(await searchServer.open("me:search_1")).toEqual({ ok: true, value: { id: "me:search_1", dataset, hasEarlier: false, turns: [
    turn, { id: "t2", question: "And the Bo?", at, found: { way: "answer", answer: "In 1911.", passages: null, partly: false }, writes: [] },
  ] } });
  expect(sent()).toBe("GET /v1/conversations/me%3Asearch_1");
});

it("knows after a refusal that the person may not approve any more", async () => {
  server(refusal(403));
  expect(await searchServer.decide("w1", true)).toEqual({ ok: false, problem: "notAllowed" });
  const write = { id: "w1", state: "waits", mayApprove: false, source: { id: "s1", name: "Wiki", image: null } };
  const { id, question: asked, at } = turn;
  server({ dataset: null, hasEarlier: false, entries: [{ kind: "asked", id, question: asked, at, answer: "In 1904.", found, writes: [write] }] });
  expect(await searchServer.open("me:search_1")).toMatchObject({ ok: true, value: { turns: [{ writes: [write] }] } });
});

it("approves a write, and shows what waits", async () => {
  const write = { id: "w1", state: "done", source: { id: "s1", name: "Wiki", image: "/api/v1/integrations/mcp/images/i1" } };
  server({ ...turn, writes: [write] });
  expect(await searchServer.decide("w1", true)).toEqual({ ok: true, value: { ...turn, writes: [write] } });
  const [path, init] = fetchMock.mock.calls.find(([, one]) => one?.method === "POST")!;
  expect([path, init?.body]).toEqual(["/v1/conversations/writes/w1/decide", JSON.stringify({ yes: true })]);
  settings = refusal(500);
  expect(await searchServer.decide("w1", true)).toMatchObject({ ok: true });
  server(refusal(502, "no_answer"));
  expect(await searchServer.decide("w1", true)).toEqual({ ok: false, problem: "noAnswer" });
  server({ conversations: [{ id: "me:search_1", title: "Ida", lastAt: turn.at, waits: 2 }], hasMore: false });
  expect(await searchServer.talks(null)).toMatchObject({ ok: true, value: { talks: [{ waits: 2 }] } });
});
