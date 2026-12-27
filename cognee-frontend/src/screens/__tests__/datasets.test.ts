import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { datasetPlace, graphPlace } from "../places";
import { datasetsServer, datasetWorkServer } from "../servers/datasets";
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
  shared: { team_permissions: ["read"], others: 2 }, document_count: 4, updated_at: "2026-12-01T00:00:00Z",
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
  expect(await graphServer.view("d1", { most: 120, type: null })).toMatchObject({ ok: true, value: { state: "building", links: [{ from: "a", to: "b" }] } });
  expect(await graphServer.view("d1", { most: 120, type: "ship" })).toEqual({ ok: false, problem: "gone" });
  expect(await graphServer.find("d1", "busan")).toEqual({ ok: true, value: [ready.topics[1]] });
  expect(await graphServer.thing("d1", "a/b", "c")).toEqual({ ok: true, value: thing });
});

it("reads the place from the address, and names nothing for others", () => {
  expect(datasetPlace([])).toEqual({ datasetId: null, tab: "documents", documentId: null });
  expect(datasetPlace(["d1", "documents", "f1"])).toEqual({ datasetId: "d1", tab: "documents", documentId: "f1" });
  expect([datasetPlace(["d1", "topics", "f1"]), datasetPlace(["d1", "nothing"]), graphPlace(["d1", "a", "b"])]).toEqual([null, null, null]);
  expect(graphPlace(["d1", "a"])).toEqual({ datasetId: "d1", thingId: "a" });
});
