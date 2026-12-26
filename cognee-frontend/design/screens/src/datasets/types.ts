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

export interface DatasetDocument {
  id: string;
  name: string;
  addedAt: string;
  state: "ready" | "working" | "failed";
}

export interface DatasetDetails {
  documents: DatasetDocument[];
  /** The entities with the most connections, most first, and which of them are connected. */
  topics: { id: string; name: string }[];
  topicLinks: [from: string, to: string][];
}

export type DatasetsProblem = "notAllowed" | "nameTaken" | "offline" | "unknown";
export type DatasetsAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: DatasetsProblem };

export interface DatasetsServer {
  /** @pending `mayCreate` and the team: whether the person may create a dataset where they work now. */
  list(): Promise<DatasetsAnswer<{ datasets: Dataset[]; mayCreate: boolean }>>;
  details(datasetId: string): Promise<DatasetsAnswer<DatasetDetails>>;
  /** Answers with the dataset as it was saved, its name included. */
  create(name: string): Promise<DatasetsAnswer<Dataset>>;
}
