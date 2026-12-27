import type { BuildState } from "../datasets/work";

/** Something the documents tell about: a ship, a person, a place. `links` counts all its connections. */
export interface Thing { id: string; name: string; type: string; links: number }
export interface ThingLink { thing: Thing; label: string; /** From the open thing to this one. */ outward: boolean }

export interface GraphView {
  state: BuildState;
  documentCount: number;
  /** The most connected ones, most first. At most as many as were asked for. */
  things: Thing[];
  links: { from: string; to: string }[];
  /** How many there are in all of the graph. */
  thingCount: number;
  linkCount: number;
  /** Most first. `count` is of the whole graph. */
  types: { name: string; count: number }[];
}

export interface ThingDetails {
  thing: Thing;
  note: string | null;
  connections: ThingLink[];
  hasMore: boolean;
  documents: { id: string; name: string }[];
}

export type GraphProblem = "notAllowed" | "gone" | "offline" | "unknown";
export type GraphAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: GraphProblem };

/** Things and their connections only. How the server keeps documents, pieces and summaries is not shown. */
export interface GraphServer {
  view(datasetId: string, which: { most: number; type: string | null }): Promise<GraphAnswer<GraphView>>;
  find(datasetId: string, word: string): Promise<GraphAnswer<Thing[]>>;
  thing(datasetId: string, thingId: string, after: string | null): Promise<GraphAnswer<ThingDetails>>;
}

/** More than these cannot be told apart in a picture. */
export const MOST_SHOWN = 120;
/** How many of the most connected stand in the list. The picture tells their names first. */
export const MOST_LISTED = 12;
