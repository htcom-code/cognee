import localFetch from "@/modules/instances/localFetch";
import { HttpError } from "@/services/http/errors";
import { extractionServer, methodsServer } from "../servers/methods";

jest.mock("@/modules/instances/localFetch");
const fetchMock = localFetch as jest.MockedFunction<typeof localFetch>;

/** The stored methods, and answers for the other requests by "METHOD path". A number is a status that fails. */
function server(methods: object, answers: Record<string, unknown> = {}) {
  const stored: Record<string, object> = { "graph-models": methods };
  const all: Record<string, unknown> = {
    "GET /v1/ontologies": {},
    "GET /v1/datasets/overview": { may_create: false, datasets: [
      { id: "d1", name: "harbor", owner: "", is_yours: true, permissions: ["read", "write"], shared: null, document_count: 2, updated_at: "" },
      { id: "d2", name: "empty", owner: "", is_yours: true, permissions: ["read"], shared: null, document_count: 0, updated_at: "" },
    ] },
    ...answers,
  };
  fetchMock.mockReset();
  fetchMock.mockImplementation(async (path, { method = "GET", body } = {}) => {
    const asked = `${method} ${String(path)}`;
    if (asked.includes("store_user_configuration")) {
      const { name, config } = JSON.parse(String(body));
      stored[name] = config;
      return { ok: true, status: 200, json: async () => ({}) } as Response;
    }
    const found = asked.includes("get_user_configuration") ? Object.entries(stored).map(([name, configuration]) => ({ name, configuration })) : all[asked];
    if (found === undefined) throw new Error(`not expected: ${asked}`);
    if (typeof found === "number") throw new HttpError(found, "", "");
    if (found instanceof HttpError) throw found;
    return { ok: true, status: 200, json: async () => found } as Response;
  });
  return stored;
}
const calls = () => fetchMock.mock.calls.map(([path, options]) => `${options?.method ?? "GET"} ${String(path)}`);
const bodyOf = (call: string) => fetchMock.mock.calls[calls().indexOf(call)][1]?.body;

const ships = {
  id: "m1", name: "Ships", createdAt: "2026-12-01", updatedAt: "2026-12-02", status: "draft", assignedDatasets: ["d1", "elsewhere"],
  schema: { options: { autoTypeNodes: true }, entities: [
    { _id: "e1", name: "Ship", description: "A vessel", indexFields: ["callSign"], fields: [
      { _id: "f1", name: "callSign", kind: "primitive", primitiveType: "string", required: true, description: "On the radio" },
      { _id: "f2", name: "state", kind: "enum", enumValues: ["in", "out"] },
      { _id: "f3", name: "owned_by", kind: "relation", relation: { targetEntityName: "Company", cardinality: "many" } },
    ] },
    { _id: "e2", name: "Company", fields: [] },
  ] },
};

it("lists what the person made, and the names of the datasets that use it", async () => {
  server({ models: [ships], customPrompts: { find: "Find ships." }, promptAssignments: { d1: "find" }, ontologyAssignments: {} }, {
    "GET /v1/ontologies": { "항만": { filename: "p.owl", size_bytes: 9, uploaded_at: "2026-12-03", description: null } },
  });
  expect(await methodsServer.list()).toMatchObject({ ok: true, value: {
    models: [{ id: "m1", types: ["Ship", "Company"], datasets: ["harbor"], changedAt: "2026-12-02" }],
    prompts: [{ id: "find", text: "Find ships.", datasets: ["harbor"], changedAt: null }],
    ontologies: [{ id: "항만", file: "p.owl", bytes: 9, note: "", datasets: [], address: "http://localhost:8000/api/v1/ontologies/%ED%95%AD%EB%A7%8C/export" }],
  } });
});

it("changes a model without losing what the screen does not show", async () => {
  const stored = server({ models: [ships] });
  const read = await methodsServer.model("m1");
  if (!read.ok) throw new Error(read.problem);
  const [ship, company] = read.value.types;
  expect(ship).toMatchObject({ properties: [{ name: "callSign", kind: "text" }, { kind: "oneOf", values: ["in", "out"] }], relations: [{ to: "e2", many: true }] });
  // The target of a relation gets another name, and the relation still leads to it.
  await methodsServer.saveModel({ id: "m1", name: "Ships", types: [ship, { ...company, name: "Firm" }] });
  const { models: [saved], outdatedDatasets } = stored["graph-models"] as { models: (typeof ships)[]; outdatedDatasets: string[] };
  expect(saved.schema.options).toEqual({ autoTypeNodes: true });
  expect(saved.schema.entities[0]).toEqual({ ...ships.schema.entities[0], fields: [
    ...ships.schema.entities[0].fields.slice(0, 2),
    { _id: "f3", name: "owned_by", kind: "relation", relation: { targetEntityName: "Firm", cardinality: "many" } },
  ] });
  expect(outdatedDatasets).toEqual(["d1", "elsewhere"]);
});

it("refuses a name that another model or prompt has, and one that is gone", async () => {
  server({ models: [ships], customPrompts: { find: "x" } });
  expect(await methodsServer.saveModel({ id: null, name: "Ships", types: [] })).toEqual({ ok: false, problem: "nameTaken" });
  expect(await methodsServer.saveModel({ id: "m9", name: "Other", types: [] })).toEqual({ ok: false, problem: "gone" });
  expect(await methodsServer.savePrompt({ id: null, name: "find", text: "y" })).toEqual({ ok: false, problem: "nameTaken" });
});

it("gives a prompt another name, and its datasets go on with it", async () => {
  const stored = server({ customPrompts: { find: "x", other: "z" }, promptAssignments: { d1: "find", d2: "other" } });
  await methodsServer.savePrompt({ id: "find", name: "ships", text: "x" });
  // The words are the same, so no graph is outdated.
  expect(stored["graph-models"]).toMatchObject({ customPrompts: { ships: "x", other: "z" }, promptAssignments: { d1: "ships", d2: "other" }, outdatedDatasets: [] });
  expect(await methodsServer.list()).toMatchObject({ ok: true, value: { prompts: [{ changedAt: null }, { id: "ships", changedAt: expect.any(String), datasets: ["harbor"] }] } });
});

it("keeps no ontology that cannot be read", async () => {
  const file = new File(["?"], "terms.owl");
  const path = "/v1/ontologies/port_terms";
  server({}, { "POST /v1/ontologies": {}, [`GET ${path}/export`]: 422, [`DELETE ${path}`]: {} });
  expect(await methodsServer.addOntology({ name: "port/terms", note: "", file })).toEqual({ ok: false, problem: "notReadable" });
  expect(calls()).toContain(`DELETE ${path}`);
  server({}, { "POST /v1/ontologies": new HttpError(400, "", "", { code: "name_taken" }) });
  expect(await methodsServer.addOntology({ name: "terms", note: "", file })).toEqual({ ok: false, problem: "nameTaken" });
});

it("proposes types from the text of the documents, and says when there is none", async () => {
  const text = (id: string, found: string | null) => ({ [`GET /v1/datasets/d1/documents/${id}`]: { text: found } });
  const graphSchema = { $defs: { Ship: { properties: { name: { type: "string" }, tons: { type: "number" }, port: { $ref: "#/$defs/Port" } } }, Port: {}, ShipType: {} } };
  server({}, { ...text("f1", "One."), ...text("f2", null), "POST /v1/llm/infer-schema": { graphSchema } });
  const proposed = await methodsServer.proposeTypes("d1", ["f1", "f2"]);
  if (!proposed.ok) throw new Error(proposed.problem);
  const [ship, port] = proposed.value;
  expect(ship).toMatchObject({ name: "Ship", properties: [{ name: "tons", kind: "number" }], relations: [{ name: "port", to: port.id, many: false }] });
  expect((bodyOf("POST /v1/llm/infer-schema") as FormData).get("text")).toBe("One.");
  expect(await methodsServer.proposeTypes("d1", ["f2"])).toEqual({ ok: false, problem: "noText" });
  server({}, { ...text("f1", "One."), "POST /v1/llm/infer-schema": 422 });
  expect(await methodsServer.proposeTypes("d1", ["f1"])).toEqual({ ok: false, problem: "modelFails" });
});

it("finds the documents to propose from by name, page after page", async () => {
  server({}, { "GET /v1/datasets/d1/documents?find=harbor+plan&after=7": { documents: [], hasMore: false } });
  expect(await methodsServer.documents("d1", { find: "harbor plan", after: "7" })).toEqual({ ok: true, value: { documents: [], hasMore: false } });
});

it("offers only datasets with documents", async () => {
  server({});
  expect(await methodsServer.datasets()).toEqual({ ok: true, value: [{ id: "d1", name: "harbor" }] });
});

it("reads and saves how documents are cut and how much a search gives", async () => {
  const stored = server({});
  expect(await extractionServer.read()).toEqual({ ok: true, value: { mayAdd: true, values: { chunkSize: 4096, chunksPerBatch: 5000, results: 30, references: true } } });
  await extractionServer.save({ chunkSize: 512, chunksPerBatch: 10, results: 5, references: false });
  expect(stored["pipeline-settings"]).toEqual({ chunkSize: 512, chunksPerBatch: 10, topK: 5, includeReferences: false });
});
