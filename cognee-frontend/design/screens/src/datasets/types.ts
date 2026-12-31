import type { DatasetLevel, TeamLevel } from "../share/types";
import type { BuildState } from "./work";

export interface Dataset {
  id: string;
  name: string;
  owner: { email: string; isYou: boolean };
  /** What the signed-in person may do with it. */
  level: DatasetLevel;
  mayShare: boolean;
  /** With whom it is shared, or null when the signed-in person may not know it. */
  shared: { team: TeamLevel | null; others: number } | null;
  documentCount: number;
  /** At least one of its documents went into the graph. It can still be that nothing was found in them. */
  hasGraph?: boolean;
  /** The code of a repository is in it, so that it can be searched. */
  hasCode?: boolean;
  /** What its graph is doing, the same as when it is open. Without it the list has nothing to sort out by state. */
  state?: BuildState;
  /** When its newest document came, or when it was made. Sharing does not change it. */
  updatedAt: string;
}

export type DatasetsProblem = "notAllowed" | "nameTaken" | "offline" | "unknown";
export type DatasetsAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: DatasetsProblem };

export interface DatasetsServer {
  /** `mayCreate`: whether the person may create a dataset where they work now. */
  list(): Promise<DatasetsAnswer<{ datasets: Dataset[]; mayCreate: boolean }>>;
  /** Answers with the dataset as it was saved, its name included. */
  /** The name has no spaces and dots any more, see `datasetName`. */
  create(name: string): Promise<DatasetsAnswer<Dataset>>;
}

/** The server takes a name with a space or a dot, and then refuses to build a graph for it. So they never get there. */
export const datasetName = (typed: string) => typed.trim().replace(/[\s.]+/g, "_").replace(/^_+$/, "");
