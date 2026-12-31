import type { AllOfGraph, AskedNow, Build, GraphServer, GraphView, PathStep, Thing, ThingDetails } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";
import { stateOf } from "./datasets";

interface ViewBody extends Omit<GraphView, "state" | "links"> { state: Exclude<Build["state"], "outdated">; links: [string, string][] }

const PROBLEMS = { 401: "notAllowed", 403: "notAllowed", 404: "gone" } as const;
/** Of several datasets the page asks which to leave out, whether one was deleted or is no longer shared. */
const failed = ({ status }: Extract<Asked<never>, { ok: false }>, datasetIds: string[]) =>
  ({ ok: false, problem: status === 403 && datasetIds.length > 1 ? "gone" : problemOf(status, PROBLEMS) }) as const;

const pathOf = ([datasetId, ...others]: string[], rest: string, which: Record<string, string | null>) => {
  const given = Object.entries(which).filter((one): one is [string, string] => one[1] !== null);
  return `/v1/datasets/${datasetId}/things${rest}?${new URLSearchParams([...given, ...others.map((id): [string, string] => ["with", id])])}`;
};

export const graphServer: GraphServer = {
  async view(datasetIds, { most, type, shared, code }) {
    const answer = await ask<ViewBody>("GET", pathOf(datasetIds, "", { most: String(most), type, shared: shared ? "true" : null, code: code === null ? null : String(code) }));
    if (!answer.ok) return failed(answer, datasetIds);
    const state = await stateOf(datasetIds, answer.body.state);
    if (!state.ok) return failed(state, datasetIds);
    return { ok: true, value: { ...answer.body, state: state.body, links: answer.body.links.map(([from, to]) => ({ from, to })) } };
  },
  async all(datasetIds) {
    const answer = await ask<AllOfGraph>("GET", pathOf(datasetIds, "/all", {}));
    return answer.ok ? { ok: true, value: answer.body } : failed(answer, datasetIds);
  },
  async find(datasetIds, word) {
    const answer = await ask<Thing[]>("GET", pathOf(datasetIds, "/find", { word }));
    return answer.ok ? { ok: true, value: answer.body } : failed(answer, datasetIds);
  },
  async thing(datasetIds, thingId, after) {
    const answer = await ask<ThingDetails>("GET", pathOf(datasetIds, `/${encodeURIComponent(thingId)}`, { after }));
    return answer.ok ? { ok: true, value: answer.body } : failed(answer, datasetIds);
  },
  async asked(datasetId, after) {
    const answer = await ask<{ questions: AskedNow[]; now: string }>("GET", `/v1/datasets/${datasetId}/questions${after === null ? "" : `?${new URLSearchParams({ after })}`}`);
    return answer.ok ? { ok: true, value: answer.body } : failed(answer, [datasetId]);
  },
  async path(datasetIds, from, to) {
    const answer = await ask<PathStep[][]>("GET", pathOf(datasetIds, `/${encodeURIComponent(from)}/paths`, { to }));
    return answer.ok ? { ok: true, value: answer.body } : failed(answer, datasetIds);
  },
};
