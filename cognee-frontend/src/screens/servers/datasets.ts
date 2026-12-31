import type { Build, Contents, Dataset, DatasetLevel, DatasetsServer, DatasetWorkServer, DocumentPage, GraphMethods, OpenDocument, StoredDocument, WorkAnswer } from "@cognee-ui/screens";
import { buildCognifyOptionsForDataset } from "@/modules/configuration/buildCognifyOptionsForDataset";
import { DEFAULT_PIPELINE_SETTINGS, fetchPipelineSettings } from "@/modules/configuration/pipelineSettings";
import {
  assignGraphModelToDataset, assignOntologyToDataset, assignPromptToDataset, clearDatasetOutdated, fetchGraphModelsConfig,
  findModelForDataset, findOntologyForDataset, findPromptForDataset,
} from "@/modules/configuration/userConfiguration";
import batchFiles, { totalBytes } from "@/modules/ingestion/batchFiles";
import { localInstance } from "@/modules/instances/localInstance";
import { getLocalApiUrl } from "@/modules/users/getLocalApiUrl";
import { ask, asked, problemOf, type Asked } from "./ask";
import { teamLevelOf } from "./levels";
import type { KeptFile, KeptFiles } from "./kept-files";
import type { OverviewBody } from "./team";

interface ThingBody { id: string; name: string; type: string }
export interface PageBody { documents: (Omit<StoredDocument, "addedAt"> & { addedAt: string | null })[]; hasMore: boolean }
interface ContentsBody extends PageBody { build: Build; topics: ThingBody[]; topicLinks: [string, string][] }
interface OpenBody extends Omit<OpenDocument, "document" | "file"> { document: PageBody["documents"][number]; hasFile: boolean; isPdf: boolean }

const PROBLEMS = { 401: "notAllowed", 403: "notAllowed", 404: "gone", 413: "tooBig", 415: "wrongKind" } as const;

type Failed = Extract<Asked<never>, { ok: false }>;
const failed = ({ status }: Failed) => ({ ok: false, problem: problemOf(status, PROBLEMS) }) as const;

/** The server looks at the names and kinds of a request before it stores any of it. What it finds later can leave a part. */
function notAdded({ status, files }: Failed, before: boolean): Extract<WorkAnswer<never>, { ok: false }> {
  const refusedWhole = files !== undefined || [401, 403, 404, 409, 413].includes(status ?? 0);
  return {
    ok: false, problem: problemOf(status, { ...PROBLEMS, 409: "changed" }),
    ...(files && { files }), ...((before || !refusedWhole) && { partly: true }),
  };
}

/** What somebody may do. More than reading is told by the strongest permission, as sharing is not a level. */
function strongest(permissions: readonly string[]): DatasetLevel {
  if (permissions.includes("delete")) return "editAndDelete";
  return permissions.includes("write") ? "edit" : "view";
}

const toDataset = (one: OverviewBody["datasets"][number]): Dataset => ({
  id: one.id, name: one.name, owner: { email: one.owner, isYou: one.is_yours }, level: strongest(one.permissions), mayShare: one.shared !== null,
  shared: one.shared && { team: teamLevelOf(one.shared.team_permissions), others: one.shared.others },
  documentCount: one.document_count, hasGraph: one.has_graph, hasCode: one.has_code, state: one.state, updatedAt: one.updated_at,
});

type Listed = { ok: true; value: { datasets: Dataset[]; mayCreate: boolean; teamId: string | null } } | { ok: false; problem: "notAllowed" | "offline" | "unknown" };

/** The datasets of the team that this person may read. */
export async function listDatasets(): Promise<Listed> {
  const answer = await ask<OverviewBody>("GET", "/v1/datasets/overview");
  return answer.ok
    ? { ok: true, value: { datasets: answer.body.datasets.map(toDataset), mayCreate: answer.body.may_create, teamId: answer.body.team_id } }
    : { ok: false, problem: problemOf(answer.status, { 403: "notAllowed" }) };
}

export const datasetsServer: DatasetsServer = {
  list: listDatasets,
  async create(name) {
    const made = await ask<{ id: string }>("POST", "/v1/datasets", { name, mustBeNew: true });
    if (!made.ok) return { ok: false, problem: problemOf(made.status, { 403: "notAllowed", 409: "nameTaken" }) };
    const all = await listDatasets();
    if (!all.ok) return all;
    const dataset = all.value.datasets.find(({ id }) => id === made.body.id);
    return dataset ? { ok: true, value: dataset } : { ok: false, problem: "unknown" };
  },
};

/** The list of the page for datasets, which tells their state. It is told by the stored methods too, see `stateOf`. */
export const datasetsPageServer = (teamId: string, kept?: KeptFiles): DatasetsServer => ({
  ...datasetsServer,
  async list() {
    const [listed, stored] = await Promise.all([listDatasets(), asked(() => fetchGraphModelsConfig(localInstance))]);
    if (!listed.ok) return listed;
    if (!stored.ok) return { ok: false, problem: problemOf(stored.status, { 403: "notAllowed" }) };
    const { datasets, mayCreate, teamId: listedTeam } = listed.value;
    // Another window may have changed the team since. Its datasets say nothing about what was kept for this one.
    if (kept && listedTeam === teamId) await kept.dropOthers(datasets.map(({ id }) => id)).catch(() => {});
    const outdated = new Set(stored.body.outdatedDatasets);
    return { ok: true, value: { mayCreate, datasets: datasets.map((one) => (one.state === "ready" && outdated.has(one.id) ? { ...one, state: "outdated" } : one)) } };
  },
});

const toDocument = (one: PageBody["documents"][number]): StoredDocument => ({ ...one, addedAt: one.addedAt ?? "" });
export const toPage = ({ documents, hasMore }: PageBody): DocumentPage => ({ documents: documents.map(toDocument), hasMore });

const pathOf = (datasetId: string, rest = "") => `/v1/datasets/${datasetId}${rest}`;

export function documentsOf(datasetId: string, { find, after }: { find: string; after: string | null }): Promise<Asked<PageBody>> {
  return ask("GET", pathOf(datasetId, `/documents?${new URLSearchParams({ find, ...(after && { after }) })}`));
}

/** A graph is outdated when the way it is made was changed after it was built. Only the stored methods know that. */
export async function stateOf(datasetIds: string[], state: Exclude<Build["state"], "outdated">): Promise<Asked<Build["state"]>> {
  if (state !== "ready") return { ok: true, body: state };
  const stored = await asked(() => fetchGraphModelsConfig(localInstance));
  if (!stored.ok) return stored;
  return { ok: true, body: stored.body.outdatedDatasets?.some((id) => datasetIds.includes(id)) ? "outdated" : state };
}

async function open(datasetId: string): Promise<WorkAnswer<Contents>> {
  const answer = await ask<ContentsBody>("GET", pathOf(datasetId, "/contents"));
  if (!answer.ok) return failed(answer);
  const { build, topics, topicLinks } = answer.body;
  const state = await stateOf([datasetId], build.state as Exclude<Build["state"], "outdated">);
  if (!state.ok) return failed(state);
  return { ok: true, value: { ...toPage(answer.body), build: { ...build, state: state.body }, topics: topics.map(({ id, name }) => ({ id, name })), topicLinks } };
}

/** Build the graph with the methods of the dataset. The answer comes when it has begun. */
/** With `anew` what is there goes first: the graph, and what everybody asked about it. The documents stay. */
async function build(datasetId: string, anew = false): Promise<WorkAnswer<Contents>> {
  const methods = await asked(() => Promise.all([buildCognifyOptionsForDataset(localInstance, datasetId), fetchPipelineSettings(localInstance)]));
  if (!methods.ok) return failed(methods);
  if (anew) {
    const forgotten = await ask("POST", "/v1/forget", { datasetId, memoryOnly: true });
    if (!forgotten.ok) return failed(forgotten);
  }
  const [options, settings] = methods.body;
  const { chunkSize, chunksPerBatch } = settings ?? DEFAULT_PIPELINE_SETTINGS;
  const begun = await ask("POST", "/v1/cognify", { datasetIds: [datasetId], runInBackground: true, chunkSize, chunksPerBatch, ...options });
  if (!begun.ok) return failed(begun);
  const contents = await open(datasetId);
  // The run is accepted before it writes that it runs. The next look tells how far it is.
  return contents.ok ? { ok: true, value: { ...contents.value, build: { ...contents.value.build, state: "building", reason: null } } } : contents;
}

function formOf(datasetId: string, parts: [name: string, value: string | File][]): FormData {
  const form = new FormData();
  form.append("datasetId", datasetId);
  for (const [name, value] of parts) form.append(name, value);
  return form;
}

/** Make a change, and answer with what is in the dataset after it. */
async function change(method: string, path: string, datasetId: string): Promise<WorkAnswer<Contents>> {
  const answer = await ask(method, path);
  return answer.ok ? open(datasetId) : failed(answer);
}

/** What the server refused it would refuse again. Without the names of the files, any of them can be the reason. */
function refusedOf(batch: KeptFile[], { status, files }: Failed): KeptFile[] {
  if (![403, 404, 409, 413, 415].includes(status ?? 0)) return [];
  return files ? batch.filter(({ file }) => files.includes(file.name)) : batch;
}

/** Sends in batches. `settled` is told what has arrived or was refused, so that the rest can be sent later. */
async function sendFiles(datasetId: string, all: KeptFile[], sent: (part: number) => void, settled: (files: KeptFile[]) => Promise<void>): Promise<WorkAnswer<null>> {
  const bytesOfAll = totalBytes(all.map(({ file }) => file));
  let arrived = 0, from = 0;
  for (const { files, bytes } of batchFiles(all.map(({ file }) => file))) {
    const batch = all.slice(from, from += files.length);
    const answer = await ask("POST", "/v1/add", formOf(datasetId, files.map((file) => ["data", file])));
    if (!answer.ok) {
      // There is no dataset to send any of it to.
      await settled([403, 404].includes(answer.status ?? 0) ? all : refusedOf(batch, answer));
      return notAdded(answer, arrived > 0);
    }
    await settled(batch);
    arrived += bytes;
    sent(bytesOfAll ? arrived / bytesOfAll : 1);
  }
  return { ok: true, value: null };
}

const nothingKept = async () => {};

async function addFiles(datasetId: string, files: File[], sent: (part: number) => void, kept?: KeptFiles): Promise<WorkAnswer<Contents>> {
  const plain = () => sendFiles(datasetId, files.map((file, id) => ({ id, file })), sent, nothingKept);
  const answer = await (kept ? kept.whileSending(datasetId, "adding", async () => {
    // Without room for them in the browser they are sent all the same.
    const rows = await kept.put(datasetId, files).catch(() => null);
    return rows ? sendFiles(datasetId, rows, sent, (some) => kept.forget(some)) : plain();
  }) : plain());
  return answer.ok ? build(datasetId) : answer;
}

async function sendKept(datasetId: string, sent: (part: number) => void, kept: KeptFiles): Promise<WorkAnswer<Contents>> {
  const answer = await kept.whileSending(datasetId, "leftOver", async () => sendFiles(datasetId, await kept.of(datasetId), sent, (some) => kept.forget(some)));
  return answer.ok ? build(datasetId) : answer;
}

export const datasetWorkServer = (kept?: KeptFiles): DatasetWorkServer => ({
  open,
  async documents(datasetId, which) {
    const answer = await documentsOf(datasetId, which);
    return answer.ok ? { ok: true, value: toPage(answer.body) } : failed(answer);
  },
  addFiles: (datasetId, files, sent) => addFiles(datasetId, files, sent, kept),
  ...(kept && { kept: { list: kept.list, drop: kept.drop, send: (datasetId, sent) => sendKept(datasetId, sent, kept) } }),
  async addText(datasetId, name, text) {
    const answer = await ask("POST", "/v1/add", formOf(datasetId, [["raw_data", text], ["labels", JSON.stringify([name])]]));
    return answer.ok ? build(datasetId) : notAdded(answer, false);
  },
  async read(datasetId, documentId) {
    const path = pathOf(datasetId, `/documents/${documentId}`);
    const answer = await ask<OpenBody>("GET", path);
    if (!answer.ok) return failed(answer);
    const { document, text, extracted, cut, hasFile, isPdf, things, thingCount } = answer.body;
    const address = `${getLocalApiUrl()}/api${path}/file`;
    return { ok: true, value: {
      document: toDocument(document), text, extracted, cut, things: things.map(({ id, name, type }) => ({ id, name, type })), thingCount,
      file: hasFile ? { address, page: isPdf ? `${address}?show=true` : null } : null,
    } };
  },
  removeDocument: (datasetId, documentId) => change("DELETE", pathOf(datasetId, `/data/${documentId}`), datasetId),
  rebuild: (datasetId) => build(datasetId),
  async buildAnew(datasetId) {
    const begun = await build(datasetId, true);
    if (!begun.ok) return begun;
    const cleared = await asked(() => clearDatasetOutdated(localInstance, datasetId));
    return cleared.ok ? begun : failed(cleared);
  },
  async methods(datasetId) {
    const [stored, ontologies] = await Promise.all([
      asked(() => fetchGraphModelsConfig(localInstance)),
      ask<Record<string, { filename: string }>>("GET", "/v1/ontologies"),
    ]);
    if (!stored.ok) return failed(stored);
    if (!ontologies.ok) return failed(ontologies);
    const { models, customPrompts, promptAssignments, ontologyAssignments } = stored.body;
    const named = (names: string[]) => names.map((name) => ({ id: name, name }));
    const value: GraphMethods = {
      model: { chosen: findModelForDataset(models, datasetId)?.id ?? null, choices: models.map(({ id, name }) => ({ id, name })) },
      prompt: { chosen: findPromptForDataset(promptAssignments ?? {}, datasetId), choices: named(Object.keys(customPrompts ?? {})) },
      ontology: { chosen: findOntologyForDataset(ontologyAssignments ?? {}, datasetId), choices: named(Object.keys(ontologies.body)) },
    };
    return { ok: true, value };
  },
  async setMethods(datasetId, { model, prompt, ontology }) {
    const saved = await asked(async () => {
      const { models, promptAssignments, ontologyAssignments } = await fetchGraphModelsConfig(localInstance);
      if (model !== (findModelForDataset(models, datasetId)?.id ?? null)) await assignGraphModelToDataset(localInstance, datasetId, model);
      if (prompt !== findPromptForDataset(promptAssignments ?? {}, datasetId)) await assignPromptToDataset(localInstance, datasetId, prompt);
      if (ontology !== findOntologyForDataset(ontologyAssignments ?? {}, datasetId)) await assignOntologyToDataset(localInstance, datasetId, ontology);
    });
    if (!saved.ok) return failed(saved);
    const contents = await open(datasetId);
    if (!contents.ok || contents.value.build.state !== "empty") return contents;
    // Without documents there is no graph that could be outdated, and the first one is made this way.
    const cleared = await asked(() => clearDatasetOutdated(localInstance, datasetId));
    return cleared.ok ? contents : failed(cleared);
  },
  async remove(datasetId) {
    const answer = await ask("DELETE", pathOf(datasetId));
    if (!answer.ok) return failed(answer);
    await kept?.drop(datasetId).catch(() => {});
    return { ok: true, value: null };
  },
});
