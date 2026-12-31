import type { DatasetTab, Returned } from "@cognee-ui/screens";

// As DATASET_TABS of the screen, which is a module for the browser and has no values on the server.
const TABS = ["documents", "topics", "method"] as const satisfies readonly DatasetTab[];

export interface DatasetPlace { datasetId: string | null; tab: DatasetTab; documentId: string | null }

/** What an address below /datasets names: `<dataset>/<tab>` or `<dataset>/documents/<document>`. Null when it names nothing. */
export function datasetPlace([datasetId, named = "documents", documentId, ...more]: string[]): DatasetPlace | null {
  const tab = TABS.find((one) => one === named);
  if (!tab || more.length > 0 || (documentId !== undefined && tab !== "documents")) return null;
  return { datasetId: datasetId ?? null, tab, documentId: documentId ?? null };
}

export interface GraphPlace { datasetId: string | null; thingId: string | null; toId: string | null }

/** What an address below /graph names: `<dataset>/<thing>`, or `<dataset>/<thing>/to/<thing>` for the ways between two. Null when it names nothing. */
export function graphPlace([datasetId, thingId, to, toId, ...more]: string[]): GraphPlace | null {
  if (more.length > 0 || (to !== undefined && (to !== "to" || toId === undefined))) return null;
  return { datasetId: datasetId ?? null, thingId: thingId ?? null, toId: toId ?? null };
}

/** What an address below /skills names: `<dataset>/<skill>`. Undefined when it names nothing, and null for the list. */
export function skillPlace([datasetId, skillId, ...more]: string[]): { datasetId: string; skillId: string } | null | undefined {
  if (datasetId === undefined) return null;
  return skillId === undefined || more.length > 0 ? undefined : { datasetId, skillId };
}

/** The MCP server an address below /settings/sources names, or "new". Undefined when it names nothing, and null for the list. */
export function mcpSourcePlace([sourceId, ...more]: string[]): string | null | undefined {
  return more.length > 0 ? undefined : sourceId ?? null;
}

export interface SourcePlace { serviceId: string | null; sourceId: string | null }

/** What an address below /sources names: `<service>` to connect it for the first time, or `<service>/<account>`. Null when it names nothing. */
export function sourcePlace([serviceId, sourceId, ...more]: string[]): SourcePlace | null {
  return more.length > 0 ? null : { serviceId: serviceId ?? null, sourceId: sourceId ?? null };
}

/** Why a service failed, where the server names a reason that trying again does not change. */
const FAILURES: Record<string, Returned["outcome"]> = { error_already_connected: "taken", error_hidden: "hidden" };

/** What the server put into the address after a service did not connect: `?refused=<provider>`, or `?failed=<provider>&reason=<why>`. */
export function returnedFrom(said: Pick<URLSearchParams, "get">): Returned | null {
  const refused = said.get("refused"), failed = said.get("failed");
  if (refused) return { provider: refused, outcome: "refused" };
  return failed ? { provider: failed, outcome: FAILURES[said.get("reason") ?? ""] ?? "failed" } : null;
}

/** The conversation an address below /sessions or /search names. Undefined when it names nothing, and null for the list. */
export function sessionPlace([sessionId, ...more]: string[]): string | null | undefined {
  return more.length > 0 ? undefined : sessionId ?? null;
}

/** Where one goes on after choosing another team at an address. What an address names belongs to its team, but the tabs of a team and the settings are the same in all. */
export function placeInOtherTeam(path: string): string {
  const [section, named] = path.split("/").slice(1);
  if (section === "settings") return path;
  return section === "team" && named ? `/team/${named}` : `/${section}`;
}
