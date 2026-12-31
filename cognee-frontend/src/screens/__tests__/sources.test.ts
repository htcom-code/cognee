import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { returnedFrom, sourcePlace } from "../places";
import { dayBefore, sourcesServer } from "../servers/sources";

jest.mock("@/modules/instances/localFetch");
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

const source = (id: string, provider: string, more = {}) => ({
  id, provider: { id: provider, name: provider }, accountId: `account of ${id}`, account: "me@example.com", connectedAt: "", dataset: null, items: null, hasParts: true, chosen: 1,
  sync: { state: "ok", lastAt: "", reason: null }, schedule: { everyMinutes: null, paused: false, nextAt: null }, ended: null, ...more,
});
const LIST = "GET /v1/integrations/sources";
const all = { services: [{ id: "slack", name: "Slack", on: true, hidden: false, mine: null, askers: [], accounts: null }], administers: false, mayWrite: true, sources: [source("s1", "slack"), source("g1", "github", { hasParts: false, chosen: null })] };
const part = (id: string, more = {}) => ({ id, name: `name of ${id}`, description: null, attributes: {}, opens: false, ...more });
const parts = { resources: [part("c1")], selected: null, allowsAll: true, supportedOptions: [], options: null };

let sent: { key: string; query: Record<string, string>; body: unknown }[] = [];
/** Answers by "METHOD path". A number is a status that fails. */
function server(answers: Record<string, unknown>) {
  const known: Record<string, unknown> = { [LIST]: all, ...answers };
  sent = [];
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (path, { method = "GET", body } = {}) => {
    const url = new URL(String(path), "http://server"), key = `${method} ${url.pathname}`, found = known[key];
    sent.push({ key, query: Object.fromEntries(url.searchParams), body: typeof body === "string" ? JSON.parse(body) : undefined });
    if (found === undefined) throw new Error(`not expected: ${key}`);
    if (found instanceof HttpError) throw found;
    if (typeof found === "number") throw new HttpError(found, "", "");
    return { ok: true, status: 200, json: async () => found } as Response;
  });
}

it("lists the accounts without what only the routes need", async () => {
  server({});
  const answer = await sourcesServer.list();
  expect(answer).toMatchObject({ ok: true, value: { services: all.services, sources: [{ id: "s1" }, { id: "g1" }] } });
  expect(JSON.stringify(answer)).not.toContain("account of");
});

it("says who may only read, and that nothing comes because of it", async () => {
  const held = { state: "partly", lastAt: "2026-12-27T02:10:00Z", reason: "readsOnly" };
  server({ [LIST]: { ...all, mayWrite: false, sources: [source("s1", "slack", { sync: held })] } });
  expect(await sourcesServer.list()).toMatchObject({ ok: true, value: { mayWrite: false, sources: [{ sync: held }] } });
});

it("switches a service on and off, and says why its values were refused", async () => {
  const app = "/v1/integrations/sources/services/slack/app", values = { clientId: "a", secret: "b" };
  server({ [`GET ${app}`]: { fields: [] }, [`PUT ${app}`]: all, [`DELETE ${app}`]: all });
  expect(await sourcesServer.app("slack")).toEqual({ ok: true, value: { fields: [] } });
  expect(await sourcesServer.saveApp("slack", values)).toMatchObject({ ok: true, value: { services: all.services } });
  expect(sent.at(-1)?.body).toEqual(values);
  expect(await sourcesServer.stopApp("slack")).toMatchObject({ ok: true });
  for (const [refused, problem] of [["wrong_client", "wrongClient"], ["cannot_keep", "cannotKeep"], ["incomplete", "unknown"], [403, "notAllowed"]] as const) {
    server({ [`PUT ${app}`]: typeof refused === "number" ? refused : new HttpError(409, "", "", { code: refused }) });
    expect(await sourcesServer.saveApp("slack", values)).toEqual({ ok: false, problem });
  }
});

it("asks for a service, takes it back and rejects", async () => {
  const requests = "/v1/integrations/sources/services/slack/requests", one = "/v1/integrations/sources/requests/r1";
  server({ [`POST ${requests}`]: all, [`DELETE ${one}`]: all, [`POST ${one}/reject`]: all });
  expect(await sourcesServer.ask("slack", "please")).toMatchObject({ ok: true });
  expect(sent.at(-1)?.body).toEqual({ message: "please" });
  expect(await sourcesServer.forget("slack", "r1")).toMatchObject({ ok: true });
  expect(await sourcesServer.reject("slack", "r1", null)).toMatchObject({ ok: true });
  expect(sent.at(-1)?.body).toEqual({ reason: null });
  // Somebody switched it on a moment ago.
  server({ [`POST ${requests}`]: 409 });
  expect(await sourcesServer.ask("slack", null)).toMatchObject({ ok: true, value: { services: all.services } });
});

it("asks for the parts of the right account, and knows a service without any", async () => {
  server({ "GET /v1/integrations/slack/resources": { ...parts, selected: ["c1", "c9"], supportedOptions: ["history_since"], options: { history_since: "2026-10-01" } } });
  expect(await sourcesServer.parts("s1", null)).toEqual({ ok: true, value: {
    parts: [{ id: "c1", name: "name of c1", note: null, opens: false, gone: false }, { id: "c9", name: "c9", note: null, opens: false, gone: true }],
    chosen: ["c1", "c9"], allowsAll: true, since: "2026-10-01",
  } });
  expect(sent.at(-1)?.query).toEqual({ account_id: "account of s1" });
  expect(await sourcesServer.parts("g1", null)).toEqual({ ok: true, value: null });
  expect(await sourcesServer.parts("nobody", null)).toEqual({ ok: false, problem: "gone" });
});

it("calls nothing gone that may be inside another part, and leaves out a choice there is not", async () => {
  server({ "GET /v1/integrations/slack/resources": { ...parts, resources: [part("f1", { opens: true, attributes: { path: "/f1" } })], selected: ["f1/inside"] } });
  const answer = await sourcesServer.parts("s1", null);
  expect(answer).toEqual({ ok: true, value: { parts: [{ id: "f1", name: "name of f1", note: "/f1", opens: true, gone: false }], chosen: ["f1/inside"], allowsAll: true } });
  await sourcesServer.parts("s1", "f1");
  expect(sent.at(-1)?.query).toMatchObject({ parent: "f1" });
});

it("sets the usual schedule, and gives up the one of an account for it", async () => {
  const usual = "/v1/integrations/sources/usual", own = "/v1/integrations/sources/s1/schedule";
  server({ [`PUT ${usual}`]: { ...all, usual: { everyMinutes: 60 } }, [`PUT ${own}`]: all });
  expect(await sourcesServer.setUsual(60)).toMatchObject({ ok: true, value: { usual: { everyMinutes: 60 } } });
  expect(sent.at(-1)?.body).toEqual({ everyMinutes: 60, timezone: expect.any(String) });
  await sourcesServer.schedule("s1", { everyMinutes: null, paused: false, asUsual: true });
  expect(sent.at(-1)?.body).toMatchObject({ asUsual: true, paused: false });
});

it("wishes for a service that is missing, and takes it back", async () => {
  const wishes = "/v1/integrations/sources/wishes";
  server({ [`POST ${wishes}`]: all, [`DELETE ${wishes}/w1`]: all });
  expect(await sourcesServer.wish("Harbor Wiki", null)).toMatchObject({ ok: true });
  expect(sent.at(-1)?.body).toEqual({ name: "Harbor Wiki", message: null });
  expect(await sourcesServer.endWish("w1")).toMatchObject({ ok: true });
});

it("says how it stands with Slack, and ends the link of the person", async () => {
  const state = "/v1/integrations/sources/slack", link = "/v1/integrations/slack_member";
  server({ [`GET ${state}`]: { hears: true, linked: false }, [`DELETE ${link}/connection`]: 404, [`POST ${link}/authorize`]: 503 });
  expect(await sourcesServer.slack()).toEqual({ ok: true, value: { hears: true, linked: false } });
  expect(await sourcesServer.linkSlack()).toEqual({ ok: false, problem: "notReady" });
  // It was ended in another window already.
  expect(await sourcesServer.unlinkSlack()).toEqual({ ok: true, value: { hears: true, linked: false } });
  server({ [`GET ${state}`]: 404 });
  expect(await sourcesServer.slack()).toEqual({ ok: false, problem: "gone" });
});

it("saves a choice, with a day only when it was changed, and shows that it comes", async () => {
  server({ "PUT /v1/integrations/slack/resources": {} });
  const saved = () => sent.filter(({ key }) => key.startsWith("PUT")).at(-1)?.body;
  expect(await sourcesServer.choose("s1", { chosen: null })).toMatchObject({ ok: true, value: { sources: [{ id: "s1", sync: { state: "syncing" } }, { sync: { state: "ok" } }] } });
  expect(saved()).toEqual({ resourceIds: null });
  await sourcesServer.choose("s1", { chosen: ["c1"], days: null });
  expect(saved()).toEqual({ resourceIds: ["c1"], options: { history_since: null } });
  await sourcesServer.choose("s1", { chosen: ["c1"], days: 90 });
  expect(saved()).toEqual({ resourceIds: ["c1"], options: { history_since: dayBefore(90) } });
  expect(dayBefore(90, new Date("2026-12-27T01:00:00Z"))).toBe("2026-09-28");
});

it("does not say that a paused one comes", async () => {
  server({ [LIST]: { ...all, sources: [source("s1", "slack", { schedule: { everyMinutes: 60, paused: true, nextAt: null } })] }, "PUT /v1/integrations/slack/resources": {} });
  expect(await sourcesServer.choose("s1", { chosen: null })).toMatchObject({ value: { sources: [{ sync: { state: "ok" } }] } });
});

it("tells apart why a request was refused", async () => {
  server({ "POST /v1/integrations/slack/sync": 409, "DELETE /v1/integrations/slack/connection": 409, "POST /v1/integrations/slack/authorize": 503 });
  expect(await sourcesServer.sync("s1")).toEqual({ ok: false, problem: "paused" });
  expect(await sourcesServer.end("s1", true)).toEqual({ ok: false, problem: "syncing" });
  expect(await sourcesServer.connect("slack")).toEqual({ ok: false, problem: "notReady" });
  server({ "DELETE /v1/integrations/slack/connection": 502, "GET /v1/integrations/slack/resources": 502 });
  expect(await sourcesServer.end("s1", true)).toEqual({ ok: false, problem: "dataLeft" });
  expect(await sourcesServer.parts("s1", null)).toEqual({ ok: false, problem: "serviceFails" });
});

it("hides a service, and says when one is hidden", async () => {
  server({ "PUT /v1/integrations/sources/services/slack/hidden": all });
  expect(await sourcesServer.hide("slack", true)).toMatchObject({ ok: true, value: { services: all.services } });
  expect(sent).toEqual([{ key: "PUT /v1/integrations/sources/services/slack/hidden", query: {}, body: { hidden: true } }]);
  const hidden = new HttpError(409, "", "", { code: "hidden" });
  server({ "POST /v1/integrations/slack/authorize": hidden, "POST /v1/integrations/sources/services/slack/requests": hidden });
  expect(await sourcesServer.connect("slack")).toEqual({ ok: false, problem: "hidden" });
  expect(await sourcesServer.ask("slack", null)).toEqual({ ok: false, problem: "hidden" });
});

it("ends a connection, and says when the service still lists cognee", async () => {
  server({ "DELETE /v1/integrations/github/connection": { disconnected: true, stillAtProvider: true } });
  expect(await sourcesServer.end("g1", false)).toMatchObject({ ok: true, value: { stillThere: true } });
  expect(sent.find(({ key }) => key.startsWith("DELETE"))?.query).toEqual({ account_id: "account of g1", delete_data: "false" });
});

it("sets how often it comes", async () => {
  server({ "PUT /v1/integrations/sources/s1/schedule": all });
  expect(await sourcesServer.schedule("s1", { everyMinutes: null, paused: true })).toMatchObject({ ok: true });
  expect(sent.at(-1)?.body).toEqual({ everyMinutes: null, paused: true, timezone: expect.any(String) });
});

it("reads the address", () => {
  expect(sourcePlace([])).toEqual({ serviceId: null, sourceId: null });
  expect(sourcePlace(["slack"])).toEqual({ serviceId: "slack", sourceId: null });
  expect(sourcePlace(["slack", "s1"])).toEqual({ serviceId: "slack", sourceId: "s1" });
  expect(sourcePlace(["slack", "s1", "x"])).toBeNull();
  expect(returnedFrom(new URLSearchParams("refused=slack"))).toEqual({ provider: "slack", outcome: "refused" });
  expect(returnedFrom(new URLSearchParams("failed=gmail&reason=error_exchange_failed"))).toEqual({ provider: "gmail", outcome: "failed" });
  expect(returnedFrom(new URLSearchParams("failed=slack&reason=error_already_connected"))).toEqual({ provider: "slack", outcome: "taken" });
  expect(returnedFrom(new URLSearchParams("failed=slack&reason=error_hidden"))).toEqual({ provider: "slack", outcome: "hidden" });
  expect(returnedFrom(new URLSearchParams())).toBeNull();
});
