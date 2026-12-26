import type { EntityType, ExtractionServer, GraphModel, MethodsAnswer, MethodsServer, OpenDocument, OwnMethods, PropertyKind } from "@cognee-ui/screens";
import { v4 as uuid } from "uuid";
import { DEFAULT_PIPELINE_SETTINGS, fetchPipelineSettings, savePipelineSettings, type PipelineSettings } from "@/modules/configuration/pipelineSettings";
import {
  datasetsAssignedTo, deleteCustomPrompt, deleteGraphModel, fetchGraphModelsConfig, flagDatasetsUsingOntology, removeOntologyAssignments,
  saveCustomPrompt, saveGraphModel,
} from "@/modules/configuration/userConfiguration";
import mapInferredSchema from "@/modules/graphModels/mapInferredSchema";
import { toGraphModelSchema } from "@/modules/graphModels/toGraphModelSchema";
import { toCleanSchema, type EntitySchema, type FieldSchema, type GraphModel as StoredModel, type GraphSchema, type PrimitiveType } from "@/modules/graphModels/types";
import { localInstance } from "@/modules/tenant/TenantContext";
import { getLocalApiUrl } from "@/modules/users/getLocalApiUrl";
import { ask, asked, problemOf, type Asked } from "./ask";
import { listDatasets, toPage, type PageBody } from "./datasets";

type OntologyBody = Record<string, { filename: string; size_bytes: number; uploaded_at: string; description: string | null }>;
type Failed = Extract<Asked<never>, { ok: false }>;

const PROBLEMS = { 403: "notAllowed", 404: "gone" } as const;
const failed = ({ status }: Failed) => ({ ok: false, problem: problemOf(status, PROBLEMS) }) as const;

/** The language model did not do it, whatever the reason. Only the way to it can fail otherwise. */
const modelFailed = ({ status }: Failed) => ({ ok: false, problem: status === null ? "offline" : status === 403 ? "notAllowed" : "modelFails" }) as const;

const KINDS = { string: "text", number: "number", boolean: "yesNo", date: "date" } as const satisfies Record<PrimitiveType, PropertyKind>;
const PRIMITIVES = { text: "string", number: "number", yesNo: "boolean", date: "date" } as const satisfies Record<Exclude<PropertyKind, "oneOf">, PrimitiveType>;

/** The stored schema names the target of a relation, and the screen knows it by its id. */
function toTypes({ entities }: GraphSchema): EntityType[] {
  return entities.map(({ _id, name, description = "", fields }) => ({
    id: _id, name, note: description,
    // Every entity has a name without being told.
    properties: fields.flatMap((one) => one.kind === "relation" || one.name === "name" ? []
      : [{ id: one._id, name: one.name, kind: one.kind === "enum" ? "oneOf" as const : KINDS[one.primitiveType], values: one.kind === "enum" ? one.enumValues : [] }]),
    relations: fields.flatMap((one) => {
      const target = one.kind === "relation" && entities.find(({ name: known }) => known === one.relation.targetEntityName);
      return target ? [{ id: one._id, name: one.name, to: target._id, many: one.relation.cardinality === "many" }] : [];
    }),
  }));
}

/** What the screen does not show of a stored model, as which fields must be there, stays as it was. */
function toSchema(types: EntityType[], stored: GraphSchema | undefined): GraphSchema {
  const entities = types.map(({ id, name, note, properties, relations }): EntitySchema => {
    const before = stored?.entities.find(({ _id }) => _id === id);
    const kept = (fieldId: string) => {
      const field = before?.fields.find(({ _id }) => _id === fieldId);
      return { ...(field?.required !== undefined && { required: field.required }), ...(field?.description && { description: field.description }) };
    };
    const fields: FieldSchema[] = [
      ...before?.fields.filter((field) => field.name === "name") ?? [],
      ...properties.map((one): FieldSchema => one.kind === "oneOf"
        ? { _id: one.id, name: one.name, kind: "enum", enumValues: one.values, ...kept(one.id) }
        : { _id: one.id, name: one.name, kind: "primitive", primitiveType: PRIMITIVES[one.kind], ...kept(one.id) }),
      ...relations.map((one): FieldSchema => {
        const field = before?.fields.find(({ _id }) => _id === one.id);
        return { _id: one.id, name: one.name, kind: "relation", ...kept(one.id), relation: {
          ...(field?.kind === "relation" && field.relation.inverse && { inverse: field.relation.inverse }),
          targetEntityName: types.find((type) => type.id === one.to)?.name ?? name, cardinality: one.many ? "many" : "one",
        } };
      }),
    ];
    return { ...before, _id: id, name, description: note, fields };
  });
  return { options: stored?.options ?? {}, entities };
}

const config = () => asked(() => fetchGraphModelsConfig(localInstance));

/** The names of the datasets of the team one works in. One of another team is not told. */
async function datasetNames(): Promise<MethodsAnswer<(ids: string[] | undefined) => string[]>> {
  const answer = await listDatasets();
  if (!answer.ok) return { ok: false, problem: answer.problem };
  const names = new Map(answer.value.datasets.map(({ id, name }) => [id, name]));
  return { ok: true, value: (ids = []) => ids.flatMap((id) => names.get(id) ?? []) };
}

async function list(): Promise<MethodsAnswer<OwnMethods>> {
  const [stored, ontologies, named] = await Promise.all([config(), ask<OntologyBody>("GET", "/v1/ontologies"), datasetNames()]);
  if (!stored.ok) return failed(stored);
  if (!ontologies.ok) return failed(ontologies);
  if (!named.ok) return named;
  const { models, customPrompts, promptChangedAt, promptAssignments, ontologyAssignments } = stored.body;
  return { ok: true, value: {
    models: models.map(({ id, name, schema, updatedAt, assignedDatasets }) => ({
      id, name, types: schema.entities.map((one) => one.name), changedAt: updatedAt, datasets: named.value(assignedDatasets),
    })),
    prompts: Object.entries(customPrompts ?? {}).map(([name, text]) => ({
      id: name, name, text, changedAt: promptChangedAt?.[name] ?? null, datasets: named.value(datasetsAssignedTo(promptAssignments, name)),
    })),
    ontologies: Object.entries(ontologies.body).map(([key, one]) => ({
      id: key, name: key, file: one.filename, bytes: one.size_bytes, note: one.description ?? "", changedAt: one.uploaded_at,
      address: `${getLocalApiUrl()}/api/v1/ontologies/${encodeURIComponent(key)}/export`, datasets: named.value(datasetsAssignedTo(ontologyAssignments, key)),
    })),
  } };
}

/** Store something, and answer with all there is after it. */
async function store(change: () => Promise<unknown>): Promise<MethodsAnswer<OwnMethods>> {
  const saved = await asked(change);
  return saved.ok ? list() : failed(saved);
}

async function model(id: string): Promise<MethodsAnswer<GraphModel>> {
  const [stored, named] = await Promise.all([config(), datasetNames()]);
  if (!stored.ok) return failed(stored);
  if (!named.ok) return named;
  const found = stored.body.models.find((one) => one.id === id);
  if (!found) return { ok: false, problem: "gone" };
  return { ok: true, value: { id, name: found.name, types: toTypes(found.schema), datasets: named.value(found.assignedDatasets) } };
}

const isTaken = (all: Pick<StoredModel, "id" | "name">[], id: string | null, name: string) => all.some((one) => one.id !== id && one.name === name);

/** The server takes letters, digits, spaces and `_ . -` in the name of an ontology, and a letter or a digit first. */
const ontologyKey = (name: string) => name.normalize("NFC").replace(/[^\p{L}\p{N}_ .-]/gu, "_").replace(/^[_ .-]+/, "");

export const methodsServer: MethodsServer = {
  list,
  model,
  async saveModel({ id, name, types }) {
    const stored = await config();
    if (!stored.ok) return failed(stored);
    const { models } = stored.body, before = models.find((one) => one.id === id);
    if (id !== null && !before) return { ok: false, problem: "gone" };
    if (isTaken(models, id, name)) return { ok: false, problem: "nameTaken" };
    const own = id ?? uuid();
    const saved = await asked(() => saveGraphModel(localInstance, { id: own, name, schema: toSchema(types, before?.schema) }, new Date().toISOString()));
    return saved.ok ? model(own) : failed(saved);
  },
  async savePrompt({ id, name, text }) {
    const stored = await config();
    if (!stored.ok) return failed(stored);
    if (isTaken(Object.keys(stored.body.customPrompts ?? {}).map((one) => ({ id: one, name: one })), id, name)) return { ok: false, problem: "nameTaken" };
    return store(() => saveCustomPrompt(localInstance, name, text, id ?? undefined));
  },
  async addOntology({ name, note, file }) {
    const key = ontologyKey(name), path = `/v1/ontologies/${encodeURIComponent(key)}`;
    const form = new FormData();
    form.append("ontology_key", key);
    form.append("ontology_file", file);
    if (note) form.append("description", note);
    const added = await ask("POST", "/v1/ontologies", form);
    if (!added.ok) return added.code === "name_taken" ? { ok: false, problem: "nameTaken" } : added.code === "wrong_kind" ? { ok: false, problem: "wrongKind" } : failed(added);
    // The server keeps any file and reads it when a graph is built. One it cannot read would fail there.
    const readable = await asked(() => localInstance.fetch(`${path}/export`));
    if (!readable.ok && readable.status === 422) {
      const removed = await ask("DELETE", path);
      return removed.ok ? { ok: false, problem: "notReadable" } : failed(removed);
    }
    return store(() => flagDatasetsUsingOntology(localInstance, key));
  },
  async remove(kind, id) {
    if (kind === "models") return store(() => deleteGraphModel(localInstance, id));
    if (kind === "prompts") return store(() => deleteCustomPrompt(localInstance, id));
    const removed = await ask("DELETE", `/v1/ontologies/${encodeURIComponent(id)}`);
    return removed.ok ? store(() => removeOntologyAssignments(localInstance, id)) : failed(removed);
  },
  async datasets() {
    const answer = await listDatasets();
    if (!answer.ok) return { ok: false, problem: answer.problem };
    return { ok: true, value: answer.value.datasets.filter(({ documentCount }) => documentCount > 0).map(({ id, name }) => ({ id, name })) };
  },
  async documents(datasetId) {
    const answer = await ask<PageBody>("GET", `/v1/datasets/${datasetId}/documents`);
    return answer.ok ? { ok: true, value: toPage(answer.body) } : failed(answer);
  },
  async proposeTypes(datasetId, documentIds) {
    const read = await Promise.all(documentIds.map((id) => ask<Pick<OpenDocument, "text">>("GET", `/v1/datasets/${datasetId}/documents/${id}`)));
    const texts: string[] = [];
    for (const one of read) {
      if (!one.ok) return failed(one);
      if (one.body.text) texts.push(one.body.text);
    }
    if (texts.length === 0) return { ok: false, problem: "noText" };
    const form = new FormData();
    form.append("text", texts.join("\n\n"));
    const proposed = await ask<{ graphSchema: Record<string, unknown> }>("POST", "/v1/llm/infer-schema", form);
    return proposed.ok ? { ok: true, value: toTypes(mapInferredSchema(proposed.body.graphSchema)) } : modelFailed(proposed);
  },
  async proposePrompt(modelId) {
    const stored = await config();
    if (!stored.ok) return failed(stored);
    const found = stored.body.models.find((one) => one.id === modelId);
    if (!found) return { ok: false, problem: "gone" };
    const written = await ask<{ customPrompt: string }>("POST", "/v1/llm/custom-prompt", { graphModel: toGraphModelSchema(toCleanSchema(found.schema)) });
    return written.ok ? { ok: true, value: written.body.customPrompt } : modelFailed(written);
  },
};

const toExtraction = ({ topK, includeReferences, chunkSize, chunksPerBatch }: PipelineSettings) => ({ chunkSize, chunksPerBatch, results: topK, references: includeReferences });

export const extractionServer: ExtractionServer = {
  async read() {
    const [settings, datasets] = await Promise.all([asked(() => fetchPipelineSettings(localInstance)), listDatasets()]);
    if (!settings.ok) return failed(settings);
    if (!datasets.ok) return { ok: false, problem: datasets.problem };
    const { mayCreate, datasets: all } = datasets.value;
    return { ok: true, value: { values: toExtraction(settings.body ?? DEFAULT_PIPELINE_SETTINGS), mayAdd: mayCreate || all.some(({ level }) => level !== "view") } };
  },
  async save(values) {
    const { results, references, ...cutting } = values;
    const saved = await asked(() => savePipelineSettings(localInstance, { ...cutting, topK: results, includeReferences: references }));
    return saved.ok ? { ok: true, value: values } : failed(saved);
  },
};
