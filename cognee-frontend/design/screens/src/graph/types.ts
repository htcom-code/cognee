import type { BuildState } from "../datasets/work";

/** "file" (also a module, which is a folder in most languages) and "symbol" (a function, a class, a constant, a heading) stand in a repository, "route" is an address its program answers at, "outside" is a package it takes from elsewhere. */
export const CODE_KINDS = ["file", "symbol", "route", "outside"] as const;
export type CodeKind = (typeof CODE_KINDS)[number];
/** The words for `type` that the screens translate. There can be more, like "enum": those are shown as they come. */
export const CODE_TYPES = ["function", "class", "method", "variable", "constant", "section", "file", "route", "package"] as const;

/** Something the documents tell about: a ship, a person, a place. `links` counts all its connections. */
export interface Thing { id: string; name: string; type: string; links: number; /** In how many of the datasets that were asked for it was found. */ datasetCount: number; /** Only for what comes from the code of a repository. Its `type` is one of `CODE_TYPES` or another word. */ code?: { kind: CodeKind; /** Of a package from elsewhere the file that names it, null when none does. */ file: string | null; line: number | null } }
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
  /** Most first. `count` is of the whole graph. Two can have the same name: "file" that documents tell about, and "file" of code. */
  types: { name: string; count: number; /** Set for those of code. */ code?: CodeKind }[];
  /** How many of all things are code. 0 when no repository is in it. */
  codeCount: number;
  /** How many things are in more than one of the datasets. */
  sharedCount: number;
}

export interface ThingDetails {
  thing: Thing;
  note: string | null;
  connections: ThingLink[];
  hasMore: boolean;
  /** For code: the repository, or the one file of code, that it was read from. */
  documents: { id: string; name: string; dataset: { id: string; name: string } }[];
  /** Those of the datasets that were asked for in which it was found. */
  datasets: { id: string; name: string }[];
}

export type GraphProblem = "notAllowed" | "gone" | "offline" | "unknown";
export type GraphAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: GraphProblem };

/** One thing on a way, and how it is connected with the one before it. The first one is not. */
export interface PathStep { thing: Thing; label: string | null; /** From the one before to this one. */ outward: boolean }

/**
 * Every thing and every connection in one answer.
 * Lists of equal length instead of one object for each thing, so that 20,000 of them stay a small answer. Things are named by their place in the lists.
 */
export interface AllOfGraph {
  /** Most first, as in `GraphView`. */
  types: string[];
  ids: string[];
  names: string[];
  /** Of each type, null for what is no code. */
  codes: (CodeKind | null)[];
  /** Place in `types`. */
  type: number[];
  /** All connections of each thing, as in `Thing`. */
  links: number[];
  /** The datasets that were asked for, in turn. */
  sets: { id: string; name: string }[];
  /** In which of them each thing is, as places in `sets`. */
  datasets: number[][];
  /** From, to, from, to … Once for each direction, and none from a thing to itself, so that `links` can be more. */
  pairs: number[];
}

/** A question of the person, or of a tool of theirs, that was answered from a dataset. `thingIds` are what the answer was made from. */
export interface AskedNow { id: string; question: string; at: string; /** The conversation on the page of the search. Null when it was asked elsewhere. */ talkId: string | null; thingIds: string[] }

/** The most connected things, or all of them: on one map, in groups first, or with what nobody asked for taken away. */
export const GRAPH_LOOKS = ["most", "map", "groups", "filter"] as const;
export type GraphLook = (typeof GRAPH_LOOKS)[number];

/**
 * Things and their connections only. How the server keeps documents, pieces and summaries is not shown.
 * One dataset or several are asked the same way. Things with the same name in several are one thing.
 * When one of the datasets cannot be read any more the answer is "gone", so that nobody takes the rest for all.
 */
export interface GraphServer {
  /** `shared`: only what is in more than one of them. `code`: true for only code, false for only what is no code, null for both, since two types can have the same name. The counts stay those of the whole graph. */
  view(datasetIds: string[], which: { most: number; type: string | null; shared: boolean; code: boolean | null }): Promise<GraphAnswer<GraphView>>;
  find(datasetIds: string[], word: string): Promise<GraphAnswer<Thing[]>>;
  thing(datasetIds: string[], thingId: string, after: string | null): Promise<GraphAnswer<ThingDetails>>;
  /** The shortest ways between two things, whichever way the connections go, at most three. None when they are not connected. */
  path(datasetIds: string[], from: string, to: string): Promise<GraphAnswer<PathStep[][]>>;
  /** What was asked after `after`, the oldest first. With null nothing but the `now` to go on from. Asked every few seconds while the page is looked at. */
  asked(datasetId: string, after: string | null): Promise<GraphAnswer<{ questions: AskedNow[]; now: string }>>;
  /** Asked only when all of it is looked at, and then once. */
  all(datasetIds: string[]): Promise<GraphAnswer<AllOfGraph>>;
}

/** More than these cannot be told apart in a picture. */
export const MOST_SHOWN = 120;
/** How many of the most connected stand in the list. The picture tells their names first. */
export const MOST_LISTED = 12;
