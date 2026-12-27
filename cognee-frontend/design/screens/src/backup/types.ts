/** Copies of what the server holds, in two parts: a database file, which never leaves the server, and a git repository with documents and graphs. For its administrators. */
export interface Push { state: "done" | "failed"; at: string; /** Only when it failed. "rejected": the repository has something else in it, or refuses what is sent. */ problem: "wrongToken" | "notFound" | "rejected" | "noAnswer" | "failed" | null }
export interface Backup {
  /** The database file is called `<id>.zip`. */
  id: string;
  startedAt: string;
  finishedAt: string | null;
  /** The address of who began it. */
  by: string;
  state: "running" | "done" | "failed";
  problem: "interrupted" | "noSpace" | "failed" | null;
  /** Of the database file. */
  sizeBytes: number | null;
  documents: number | null;
  /** Documents whose file could not be read. They are not in it. */
  missingDocuments: number | null;
  /** Of all graphs together, with the documents and their parts. */
  things: number | null;
  relations: number | null;
  /** Where documents and graphs are in the repository on the server. */
  commit: string | null;
  /** Null when there was nowhere to send it, or it was not sent yet. */
  push: Push | null;
}
export interface Backups {
  /** The newest first, all of them. */
  backups: Backup[];
  /** Another git repository that gets the documents and graphs of every new one, and not the database file. Null when they stay on the server alone. The token is never given out. */
  remote: { address: string; tokenSet: boolean } | null;
  /** The newest of any backup. */
  lastPush: Push | null;
  /** False when the server has no key to encrypt a token with. */
  canKeepToken: boolean;
}

/** "busy": a dataset is being built or changed. "notSupported": this server keeps its data in a way that cannot be backed up from here. */
export type BackupProblem = "notAllowed" | "running" | "busy" | "notSupported" | "addressRefused" | "noKey" | "offline" | "unknown";
export type BackupAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: BackupProblem };
export interface BackupServer {
  load(): Promise<BackupAnswer<Backups>>;
  /** Comes back as soon as it has begun. The page asks again until it is done. */
  start(): Promise<BackupAnswer<Backup>>;
  /** Null ends the sending and forgets the token. A token that is left out stays, but only for the same address. */
  saveRemote(address: string | null, token?: string): Promise<BackupAnswer<Backups>>;
}
