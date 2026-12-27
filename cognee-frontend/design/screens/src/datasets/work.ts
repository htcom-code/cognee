import type { DatasetsProblem } from "./types";

/** What is in one dataset and what is done with it: documents, the graph made of them, and how it is made. */

/** `behind`: documents came that nobody has built a graph from yet, for example from an AI tool. Nothing failed. */
export type BuildState = "empty" | "building" | "ready" | "failed" | "outdated" | "behind";
export interface Build {
  state: BuildState;
  /** Documents that are in the graph, of all there are. */
  done: number;
  total: number;
  /** What a search answers from right now: nothing, the text of the documents, or the graph too. */
  answers: "nothing" | "text" | "all";
  /** Why the last build failed, in the words of the server. */
  reason: string | null;
}

export interface StoredDocument {
  id: string;
  name: string;
  kind: "file" | "text" | "repository";
  bytes: number | null;
  addedAt: string;
  /** It is in the graph. Of one that is not, the server does not know why: the build says that. */
  ready: boolean;
}

/** A document that somebody reads. */
export interface OpenDocument {
  document: StoredDocument;
  /** What cognee read in it. Null when it has not read it yet, or found no text. */
  text: string | null;
  /** The text was taken out of a file of another kind, and does not look like it. */
  extracted: boolean;
  /** `text` is only the beginning. */
  cut: boolean;
  /** As it was added. Null for a pasted text. `page` is an address that a frame of the browser can show, for a PDF alone: the server never answers with anything else there. */
  file: { address: string; page: string | null } | null;
  /** What was found in it, the most connected first, and how many there are in all. */
  things: { id: string; name: string; type: string }[];
  thingCount: number;
}

/** `changed`: there is a document with this name already, and what is in it is not the same. */
export type WorkProblem = DatasetsProblem | "gone" | "tooBig" | "wrongKind" | "changed";
export type WorkAnswer<Value> = { ok: true; value: Value } | {
  ok: false;
  problem: WorkProblem;
  /** The names of the files that were refused, as far as the server says it. */
  files?: string[];
  /** Some of the others may have been added before. Left out, nothing was added. */
  partly?: true;
};
export interface DocumentPage { documents: StoredDocument[]; hasMore: boolean }

export interface Contents extends DocumentPage {
  build: Build;
  /** The entities with the most connections, most first, and which of them are connected. */
  topics: { id: string; name: string }[];
  topicLinks: [from: string, to: string][];
}

/** How documents are turned into a graph. Null is the way cognee does it by itself. */
export type GraphMethod = "model" | "prompt" | "ontology";
export type GraphMethods = Record<GraphMethod, { chosen: string | null; choices: { id: string; name: string }[] }>;

/** Files that were chosen for a dataset and have not arrived: the window was closed on the way, or the server was out of reach. */
export interface KeptFiles {
  datasetId: string;
  names: string[];
  /** They are on their way right now, from this window or another one. */
  sending: boolean;
}

/** What `addFiles` could not send, kept in this browser for this person alone. It has no end of its own: they send it or drop it. */
export interface FileKeeper {
  /** All that this person has kept for the team they work in. */
  list(): Promise<KeptFiles[]>;
  /** Sends what is left and builds the graph, like `addFiles`. */
  send(datasetId: string, sent: (part: number) => void): Promise<WorkAnswer<Contents>>;
  drop(datasetId: string): Promise<void>;
}

export interface DatasetWorkServer {
  open(datasetId: string): Promise<WorkAnswer<Contents>>;
  documents(datasetId: string, which: { find: string; after: string | null }): Promise<WorkAnswer<DocumentPage>>;
  /** `sent` is told how much of all of it has arrived, from 0 to 1. Then the graph is built. */
  addFiles(datasetId: string, files: File[], sent: (part: number) => void): Promise<WorkAnswer<Contents>>;
  /** Left out where files cannot be kept. */
  kept?: FileKeeper;
  addText(datasetId: string, name: string, text: string): Promise<WorkAnswer<Contents>>;
  read(datasetId: string, documentId: string): Promise<WorkAnswer<OpenDocument>>;
  removeDocument(datasetId: string, documentId: string): Promise<WorkAnswer<Contents>>;
  /** Goes on with the documents that are not in the graph yet. What is in it stays. */
  rebuild(datasetId: string): Promise<WorkAnswer<Contents>>;
  /** Deletes the graph and everybody's conversations about the dataset, and builds it anew from all documents. Only for those who may delete the dataset. */
  buildAnew(datasetId: string): Promise<WorkAnswer<Contents>>;
  methods(datasetId: string): Promise<WorkAnswer<GraphMethods>>;
  /** The graph stays as it is, and is outdated until the next build. */
  setMethods(datasetId: string, chosen: Record<GraphMethod, string | null>): Promise<WorkAnswer<Contents>>;
  /** With its documents, its graph and all shares. */
  remove(datasetId: string): Promise<WorkAnswer<null>>;
}

export const MOST_FILES = 200;
export const FILE_KINDS = [".pdf", ".docx", ".md", ".txt", ".csv", ".json"];
