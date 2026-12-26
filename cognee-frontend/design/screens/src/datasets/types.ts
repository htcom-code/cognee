import type { DatasetLevel, TeamLevel } from "../share/types";

export interface Dataset {
  id: string;
  name: string;
  owner: { email: string; isYou: boolean };
  /** What the signed-in person may do with it. */
  level: DatasetLevel;
  mayShare: boolean;
  /**
   * With whom it is shared, or null when the signed-in person may not know it.
   * @pending The list of datasets does not say it; it would take one call for each dataset.
   */
  shared: { team: TeamLevel | null; others: number } | null;
  /** @pending The list of datasets has no number of documents. */
  documentCount: number;
  updatedAt: string;
}

export type DatasetsProblem = "notAllowed" | "nameTaken" | "offline" | "unknown";
export type DatasetsAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: DatasetsProblem };

export interface DatasetsServer {
  /** @pending `mayCreate` and the team: whether the person may create a dataset where they work now. */
  list(): Promise<DatasetsAnswer<{ datasets: Dataset[]; mayCreate: boolean }>>;
  /** Answers with the dataset as it was saved, its name included. */
  /** The name has no spaces and dots any more, see `datasetName`. */
  create(name: string): Promise<DatasetsAnswer<Dataset>>;
}

/** The server takes a name with a space or a dot, and then refuses to build a graph for it. So they never get there. */
export const datasetName = (typed: string) => typed.trim().replace(/[\s.]+/g, "_").replace(/^_+$/, "");
