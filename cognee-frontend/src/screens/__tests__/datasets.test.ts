import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { datasetPlace, graphPlace } from "../places";
import { datasetsPageServer, datasetsServer, datasetWorkServer as workServer } from "../servers/datasets";
import type { KeptFile, KeptFiles } from "../servers/kept-files";
import { graphServer } from "../servers/graph";

jest.mock("@/modules/instances/localFetch");
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

/** Answer the requests by "METHOD path". A number is a status that fails, an error is thrown. */
function answer(answers: Record<string, unknown>) {
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (path, { method = "GET" } = {}) => {
    const found = answers[`${method} ${String(path)}`];
    if (found === undefined) throw new Error(`not expected: ${method} ${String(path)}`);
    if (found instanceof Error) throw found;
    if (typeof found === "number") throw new HttpError(found, "", "");
    return { ok: true, status: 200, json: async () => found } as Response;
  });
}
const datasetWorkServer = workServer();
const calls = () => fetchMock.mock.calls.map(([path, options]) => `${options?.method ?? "GET"} ${String(path)}`);
const bodyOf = (call: string) => fetchMock.mock.calls[calls().indexOf(call)][1]?.body;

const CONFIG = "GET /configuration/get_user_configuration/";
const STORE = "POST /configuration/store_user_configuration";
const CONTENTS = "GET /v1/datasets/d1/contents";
const ready = {
  documents: [{ id: "f1", name: "log.md", kind: "file", bytes: 12, addedAt: "2026-12-01T00:00:00Z", ready: true }], hasMore: false,
  build: { state: "ready", done: 1, total: 1, answers: "all", reason: null },
  topics: [{ id: "a", name: "Aurora", type: "ship", links: 3 }, { id: "b", name: "Busan", type: "port", links: 1 }], topicLinks: [["a", "b"]],
};
const empty = { ...ready, documents: [], build: { state: "empty", done: 0, total: 0, answers: "nothing", reason: null }, topics: [], topicLinks: [] };
const stored = (config: object) => [{ name: "graph-models", configuration: config }];
const row = {
  id: "d1", name: "harbor", owner: "mina@example.com", is_yours: false, permissions: ["read", "write", "share"],
  shared: { team_permissions: ["read"], others: 2 }, document_count: 4, has_graph: true, has_code: true, state: "ready", updated_at: "2026-12-01T00:00:00Z",
};

it("lists the datasets with what the person may do in each", async () => {
  answer({ "GET /v1/datasets/overview": { may_create: false, datasets: [row, { ...row, id: "d2", permissions: ["read"], shared: null }] } });
  expect(await datasetsServer.list()).toMatchObject({ ok: true, value: { mayCreate: false, datasets: [
    { level: "edit", mayShare: true, shared: { team: "view", others: 2 }, documentCount: 4, owner: { email: "mina@example.com", isYou: false } },
    { level: "view", mayShare: false, shared: null },
  ] } });
});

it("creates a dataset only under a name that is free", async () => {
  answer({ "POST /v1/datasets": { id: "d1" }, "GET /v1/datasets/overview": { may_create: true, datasets: [row] } });
  expect(await datasetsServer.create("harbor")).toMatchObject({ ok: true, value: { id: "d1" } });
  expect(JSON.parse(String(bodyOf("POST /v1/datasets")))).toEqual({ name: "harbor", mustBeNew: true });
  answer({ "POST /v1/datasets": 409 });
  expect(await datasetsServer.create("harbor")).toEqual({ ok: false, problem: "nameTaken" });
});

it("tells that a graph is outdated from the stored methods", async () => {
  answer({ [CONTENTS]: ready, [CONFIG]: stored({ outdatedDatasets: ["d1"] }) });
  expect(await datasetWorkServer.open("d1")).toMatchObject({ ok: true, value: {
    build: { state: "outdated" }, topics: [{ id: "a", name: "Aurora" }, { id: "b", name: "Busan" }], topicLinks: [["a", "b"]],
  } });
  answer({ [CONTENTS]: ready, [CONFIG]: 500 });
  expect(await datasetWorkServer.open("d1")).toEqual({ ok: false, problem: "unknown" });
});

it("sends files in batches, tells how much arrived, and then builds with the methods of the dataset", async () => {
  answer({ "POST /v1/add": {}, "POST /v1/cognify": {}, [CONTENTS]: ready, [CONFIG]: stored({ customPrompts: { ships: "Find ships." }, promptAssignments: { d1: "ships" } }) });
  const parts: number[] = [];
  const files = Array.from({ length: 11 }, (_, index) => new File(["0123456789"], `${index}.txt`));
  expect(await datasetWorkServer.addFiles("d1", files, (part) => parts.push(part))).toMatchObject({ ok: true, value: { build: { state: "building" } } });
  expect(parts).toEqual([10 / 11, 1]);
  expect((bodyOf("POST /v1/add") as FormData).getAll("data")).toHaveLength(10);
  expect(JSON.parse(String(bodyOf("POST /v1/cognify")))).toMatchObject({ datasetIds: ["d1"], runInBackground: true, customPrompt: "Find ships." });
});

const oneFile = [new File(["a"], "a.txt")];
const refused = (status: number, files: string[]) => new HttpError(status, "", "", { files });

it.each([
  ["names the files of a kind nobody reads", refused(415, ["a.exe"]), { problem: "wrongKind", files: ["a.exe"] }],
  ["names the files that are there with other contents", refused(409, ["a.txt"]), { problem: "changed", files: ["a.txt"] }],
  ["says that a part may be in when a file turned out to be broken", 415, { problem: "wrongKind", partly: true }],
  ["says that a part may be in when the connection broke", new TypeError("Failed to fetch"), { problem: "offline", partly: true }],
  ["says that nothing is in when it is too big", 413, { problem: "tooBig" }],
])("builds nothing after a refusal and %s", async (_, answered, expected) => {
  answer({ "POST /v1/add": answered });
  expect(await datasetWorkServer.addFiles("d1", oneFile, () => {})).toEqual({ ok: false, ...expected });
  expect(calls()).toEqual(["POST /v1/add"]);
});

it("says that a part is in when a later request is refused", async () => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) } as Response).mockRejectedValueOnce(refused(415, ["10.exe"]));
  const files = Array.from({ length: 11 }, (_, index) => new File(["a"], `${index}.txt`));
  expect(await datasetWorkServer.addFiles("d1", files, () => {})).toEqual({ ok: false, problem: "wrongKind", files: ["10.exe"], partly: true });
});

/** The store of the browser, which jsdom has not got. */
function memory(room = true) {
  let rows: (KeptFile & { datasetId: string })[] = [], next = 1;
  const kept: KeptFiles = {
    put: async (datasetId, files) => {
      if (!room) throw new Error("QuotaExceededError");
      const added = files.map((file) => ({ id: next++, file, datasetId }));
      rows.push(...added);
      return added;
    },
    of: async (datasetId) => rows.filter((row) => row.datasetId === datasetId),
    list: async () => [],
    forget: async (files) => { rows = rows.filter(({ id }) => !files.some((one) => one.id === id)); },
    drop: async (datasetId) => { rows = rows.filter((row) => row.datasetId !== datasetId); },
    dropOthers: async (ids) => { rows = rows.filter((row) => ids.includes(row.datasetId)); },
    whileSending: (_datasetId, _how, work) => work(),
  };
  return { kept, names: () => rows.map(({ file }) => file.name) };
}
const eleven = () => Array.from({ length: 11 }, (_, index) => new File(["a"], `${index}.txt`));
const inBatches = (...second: [unknown]) => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({}) } as Response).mockRejectedValueOnce(second[0]);
};

it.each([
  ["the connection broke", new TypeError("Failed to fetch"), ["10.txt"]],
  ["the server failed", new HttpError(500, "", ""), ["10.txt"]],
  ["the login ran out", new HttpError(401, "", ""), ["10.txt"]],
  ["a file was refused", refused(415, ["10.txt"]), []],
  ["the dataset is gone", new HttpError(404, "", ""), []],
])("keeps what has not arrived and can be sent again, when %s", async (_, second, left) => {
  const { kept, names } = memory();
  inBatches(second);
  expect(await workServer(kept).addFiles("d1", eleven(), () => {})).toMatchObject({ ok: false });
  expect(names()).toEqual(left);
});

it("keeps the files that were refused only because of another one", async () => {
  const { kept, names } = memory();
  answer({ "POST /v1/add": refused(409, ["3.txt"]) });
  await workServer(kept).addFiles("d1", eleven(), () => {});
  expect(names()).toEqual(eleven().map(({ name }) => name).filter((name) => name !== "3.txt"));
});

it("sends what is left, builds, and has nothing left", async () => {
  const { kept, names } = memory(), work = workServer(kept);
  await kept.put("d1", oneFile);
  answer({ "POST /v1/add": {}, "POST /v1/cognify": {}, [CONTENTS]: ready, [CONFIG]: [] });
  expect(await work.kept!.send("d1", () => {})).toMatchObject({ ok: true, value: { build: { state: "building" } } });
  expect((bodyOf("POST /v1/add") as FormData).getAll("data")).toHaveLength(1);
  expect(names()).toEqual([]);
});

it("sends the files also when the browser has no room for them", async () => {
  answer({ "POST /v1/add": {}, "POST /v1/cognify": {}, [CONTENTS]: ready, [CONFIG]: [] });
  expect(await workServer(memory(false).kept).addFiles("d1", oneFile, () => {})).toMatchObject({ ok: true });
});

it("lists the state, and forgets the files of a dataset that is gone from this team alone", async () => {
  const { kept, names } = memory();
  await kept.put("d9", oneFile);
  const listed = (team_id: string) => ({ "GET /v1/datasets/overview": { team_id, may_create: true, datasets: [row, { ...row, id: "d2", state: "behind" }] }, [CONFIG]: stored({ outdatedDatasets: ["d1", "d2"] }) });
  answer(listed("t2"));
  await datasetsPageServer("t1", kept).list();
  expect(names()).toEqual(["a.txt"]);
  answer(listed("t1"));
  expect(await datasetsPageServer("t1", kept).list()).toMatchObject({ ok: true, value: { datasets: [{ state: "outdated" }, { state: "behind" }] } });
  expect(names()).toEqual([]);
});

it("adds a text under its name, also one with a comma", async () => {
  answer({ "POST /v1/add": {}, "POST /v1/cognify": {}, [CONTENTS]: ready, [CONFIG]: [] });
  await datasetWorkServer.addText("d1", "Tide, spring", "High at six.");
  const form = bodyOf("POST /v1/add") as FormData;
  expect([form.get("datasetId"), form.get("raw_data"), form.get("labels")]).toEqual(["d1", "High at six.", '["Tide, spring"]']);
});

it("gives the address of the original file, and shows only a PDF in the page", async () => {
  const open = { document: ready.documents[0], text: "x", extracted: false, cut: false, hasFile: true, isPdf: true, things: ready.topics, thingCount: 2 };
  const path = "GET /v1/datasets/d1/documents/f1";
  const address = "http://localhost:8000/api/v1/datasets/d1/documents/f1/file";
  answer({ [path]: open });
  expect(await datasetWorkServer.read("d1", "f1")).toMatchObject({ ok: true, value: { file: { address, page: `${address}?show=true` } } });
  answer({ [path]: { ...open, isPdf: false } });
  expect(await datasetWorkServer.read("d1", "f1")).toMatchObject({ ok: true, value: { file: { address, page: null } } });
  answer({ [path]: { ...open, hasFile: false } });
  expect(await datasetWorkServer.read("d1", "f1")).toMatchObject({ ok: true, value: { file: null } });
});

it("offers the stored methods, and saves only the one that changed", async () => {
  const config = stored({ models: [{ id: "m1", name: "Ships", schema: {}, assignedDatasets: ["d1"] }], customPrompts: { ships: "Find ships." } });
  answer({ [CONFIG]: config, "GET /v1/ontologies": { ports: { filename: "ports.owl" } }, [CONTENTS]: ready, [STORE]: {} });
  expect(await datasetWorkServer.methods("d1")).toEqual({ ok: true, value: {
    model: { chosen: "m1", choices: [{ id: "m1", name: "Ships" }] },
    prompt: { chosen: null, choices: [{ id: "ships", name: "ships" }] },
    ontology: { chosen: null, choices: [{ id: "ports", name: "ports" }] },
  } });
  await datasetWorkServer.setMethods("d1", { model: "m1", prompt: "ships", ontology: null });
  expect(calls().filter((one) => one === STORE)).toHaveLength(1);
  expect(JSON.parse(String(bodyOf(STORE))).config).toMatchObject({ promptAssignments: { d1: "ships" }, outdatedDatasets: ["d1"] });
});

it("builds anew: forgets what there is, but only once it knows how to build", async () => {
  const [FORGET, BUILD] = ["POST /v1/forget", "POST /v1/cognify"];
  answer({ [CONFIG]: stored({ outdatedDatasets: ["d1"] }), [FORGET]: {}, [BUILD]: {}, [CONTENTS]: ready, [STORE]: {} });
  expect(await datasetWorkServer.buildAnew("d1")).toMatchObject({ ok: true, value: { build: { state: "building" } } });
  expect(JSON.parse(String(bodyOf(FORGET)))).toEqual({ datasetId: "d1", memoryOnly: true });
  expect(calls().indexOf(FORGET)).toBeLessThan(calls().indexOf(BUILD));
  expect(JSON.parse(String(bodyOf(STORE))).config.outdatedDatasets).toEqual([]);

  answer({ [CONFIG]: 500 });
  expect(await datasetWorkServer.buildAnew("d1")).toMatchObject({ ok: false });
  expect(calls()).not.toContain(FORGET);
  answer({ [CONFIG]: stored({}), [FORGET]: 403 });
  expect(await datasetWorkServer.buildAnew("d1")).toEqual({ ok: false, problem: "notAllowed" });
  expect(calls()).not.toContain(BUILD);
});

it("does not call a dataset without documents outdated", async () => {
  answer({ [CONFIG]: stored({ customPrompts: { ships: "x" }, outdatedDatasets: ["d1"] }), [CONTENTS]: empty, [STORE]: {} });
  await datasetWorkServer.setMethods("d1", { model: null, prompt: "ships", ontology: null });
  const last = fetchMock.mock.calls.filter((_, index) => calls()[index] === STORE).at(-1);
  expect(JSON.parse(String(last?.[1]?.body)).config.outdatedDatasets).toEqual([]);
});

it("reads the graph of a dataset, a word in it, and one thing with a sign in its id", async () => {
  const view = { state: "building", documentCount: 1, things: ready.topics, links: [["a", "b"]], thingCount: 2, linkCount: 1, types: [] };
  const thing = { thing: ready.topics[0], note: null, connections: [], hasMore: false, documents: [] };
  answer({
    "GET /v1/datasets/d1/things?most=120": view, "GET /v1/datasets/d1/things?most=120&type=ship": 404,
    "GET /v1/datasets/d1/things/find?word=busan": [ready.topics[1]], "GET /v1/datasets/d1/things/a%2Fb?after=c": thing,
  });
  expect(await graphServer.view(["d1"], { most: 120, type: null, shared: false, code: null })).toMatchObject({ ok: true, value: { state: "building", links: [{ from: "a", to: "b" }] } });
  expect(await graphServer.view(["d1"], { most: 120, type: "ship", shared: false, code: null })).toEqual({ ok: false, problem: "gone" });
  expect(await graphServer.find(["d1"], "busan")).toEqual({ ok: true, value: [ready.topics[1]] });
  expect(await graphServer.thing(["d1"], "a/b", "c")).toEqual({ ok: true, value: thing });
});

it("asks for only the code, for all but the code, and for what was asked just now", async () => {
  const view = { state: "ready", things: [], links: [] }, now = "2026-12-31T00:00:00+00:00";
  const asked = { questions: [{ id: "q1", question: "Who sails?", at: now, talkId: null, thingIds: ["a"] }], now };
  answer({
    "GET /v1/datasets/d1/things?most=9&code=true": view, "GET /v1/datasets/d1/things?most=9&type=file&code=false": view, [CONFIG]: [],
    "GET /v1/datasets/d1/questions": { questions: [], now }, "GET /v1/datasets/d1/questions?after=2026-12-31T00%3A00%3A00%2B00%3A00": asked, "GET /v1/datasets/d2/questions": 403,
  });
  expect(await graphServer.view(["d1"], { most: 9, type: null, shared: false, code: true })).toMatchObject({ ok: true });
  expect(await graphServer.view(["d1"], { most: 9, type: "file", shared: false, code: false })).toMatchObject({ ok: true });
  expect(await graphServer.asked("d1", null)).toEqual({ ok: true, value: { questions: [], now } });
  expect(await graphServer.asked("d1", now)).toEqual({ ok: true, value: asked });
  expect(await graphServer.asked("d2", null)).toEqual({ ok: false, problem: "notAllowed" });
});

it("asks for everything in the graph of several datasets", async () => {
  const all = { types: ["ship"], ids: ["a", "b"], names: ["A", "B"], type: [0, 0], links: [1, 1], sets: [{ id: "d1", name: "one" }], datasets: [[0], [0]], pairs: [0, 1] };
  answer({ "GET /v1/datasets/d1/things/all?with=d2": all, "GET /v1/datasets/d1/things/all?with=d3": 403 });
  expect(await graphServer.all(["d1", "d2"])).toEqual({ ok: true, value: all });
  expect(await graphServer.all(["d1", "d3"])).toEqual({ ok: false, problem: "gone" });
});

it("asks for several datasets as one graph, and for the ways between two things", async () => {
  const both = ["d1", "d2"], view = { state: "ready", things: [], links: [] };
  const step = { thing: ready.topics[0], label: null, outward: true };
  answer({
    "GET /v1/datasets/d1/things?most=120&shared=true&with=d2": view, [CONFIG]: stored({ outdatedDatasets: ["d2"] }),
    "GET /v1/datasets/d1/things/a%2Fb/paths?to=c&with=d2": [[step]], "GET /v1/datasets/d1/things/find?word=x&with=d2": 403,
    "GET /v1/datasets/d1/things/find?word=x": 403,
  });
  expect(await graphServer.view(both, { most: 120, type: null, shared: true, code: null })).toMatchObject({ ok: true, value: { state: "outdated" } });
  expect(await graphServer.path(both, "a/b", "c")).toEqual({ ok: true, value: [[step]] });
  expect(await graphServer.find(both, "x")).toEqual({ ok: false, problem: "gone" });
  expect(await graphServer.find(["d1"], "x")).toEqual({ ok: false, problem: "notAllowed" });
});

it("reads the place from the address, and names nothing for others", () => {
  expect(datasetPlace([])).toEqual({ datasetId: null, tab: "documents", documentId: null });
  expect(datasetPlace(["d1", "documents", "f1"])).toEqual({ datasetId: "d1", tab: "documents", documentId: "f1" });
  expect([datasetPlace(["d1", "topics", "f1"]), datasetPlace(["d1", "nothing"]), graphPlace(["d1", "a", "b"])]).toEqual([null, null, null]);
  expect(graphPlace(["d1", "a"])).toEqual({ datasetId: "d1", thingId: "a", toId: null });
  expect(graphPlace(["d1~d2", "a", "to", "b"])).toEqual({ datasetId: "d1~d2", thingId: "a", toId: "b" });
  expect([graphPlace(["d1", "a", "to"]), graphPlace(["d1", "a", "to", "b", "c"])]).toEqual([null, null]);
});
