import type { DatasetTab } from "@cognee-ui/screens";

// As DATASET_TABS of the screen, which is a module for the browser and has no values on the server.
const TABS = ["documents", "topics", "method"] as const satisfies readonly DatasetTab[];

export interface DatasetPlace { datasetId: string | null; tab: DatasetTab; documentId: string | null }

/** What an address below /datasets names: `<dataset>/<tab>` or `<dataset>/documents/<document>`. Null when it names nothing. */
export function datasetPlace([datasetId, named = "documents", documentId, ...more]: string[]): DatasetPlace | null {
  const tab = TABS.find((one) => one === named);
  if (!tab || more.length > 0 || (documentId !== undefined && tab !== "documents")) return null;
  return { datasetId: datasetId ?? null, tab, documentId: documentId ?? null };
}

/** What an address below /graph names: `<dataset>/<thing>`. Null when it names nothing. */
export function graphPlace([datasetId, thingId, ...more]: string[]): { datasetId: string | null; thingId: string | null } | null {
  return more.length > 0 ? null : { datasetId: datasetId ?? null, thingId: thingId ?? null };
}

/** What an address below /skills names: `<dataset>/<skill>`. Undefined when it names nothing, and null for the list. */
export function skillPlace([datasetId, skillId, ...more]: string[]): { datasetId: string; skillId: string } | null | undefined {
  if (datasetId === undefined) return null;
  return skillId === undefined || more.length > 0 ? undefined : { datasetId, skillId };
}
