import type { Build, GraphServer, GraphView, Thing, ThingDetails } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";
import { stateOf } from "./datasets";

interface ViewBody extends Omit<GraphView, "state" | "links"> { state: Exclude<Build["state"], "outdated">; links: [string, string][] }

const PROBLEMS = { 401: "notAllowed", 403: "notAllowed", 404: "gone" } as const;
const failed = ({ status }: Extract<Asked<never>, { ok: false }>) => ({ ok: false, problem: problemOf(status, PROBLEMS) }) as const;

const pathOf = (datasetId: string, rest: string, which: Record<string, string | null>) => {
  const given = Object.entries(which).filter((one): one is [string, string] => one[1] !== null);
  return `/v1/datasets/${datasetId}/things${rest}?${new URLSearchParams(given)}`;
};

export const graphServer: GraphServer = {
  async view(datasetId, { most, type }) {
    const answer = await ask<ViewBody>("GET", pathOf(datasetId, "", { most: String(most), type }));
    if (!answer.ok) return failed(answer);
    const state = await stateOf(datasetId, answer.body.state);
    if (!state.ok) return failed(state);
    return { ok: true, value: { ...answer.body, state: state.body, links: answer.body.links.map(([from, to]) => ({ from, to })) } };
  },
  async find(datasetId, word) {
    const answer = await ask<Thing[]>("GET", pathOf(datasetId, "/find", { word }));
    return answer.ok ? { ok: true, value: answer.body } : failed(answer);
  },
  async thing(datasetId, thingId, after) {
    const answer = await ask<ThingDetails>("GET", pathOf(datasetId, `/${encodeURIComponent(thingId)}`, { after }));
    return answer.ok ? { ok: true, value: answer.body } : failed(answer);
  },
};
