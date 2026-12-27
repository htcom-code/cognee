/** Services whose files and messages come into a dataset by themselves. Each account belongs to the person who connected it. */
export interface SourceProvider { id: string; name: string; /** Whoever runs the server has registered it there. Without that nobody can connect it. */ ready: boolean; /** The names of the environment variables that are still empty, never a value. Only for who may set the server up. */ needs?: string[] }

/** Why the last time did not bring everything. The first that fits, in this order. */
export const SYNC_REASONS = ["reconnect", "accessBlocked", "selectionGone", "limitReached", "itemUnreadable", "providerUnavailable", "rateLimited", "catchingUp", "internal"] as const;
export type SyncReason = (typeof SYNC_REASONS)[number];

export interface DataSource {
  id: string;
  provider: { id: string; name: string };
  /** An address or the name of a workspace, as the service calls it. */
  account: string | null;
  connectedAt: string;
  /** Null until something has arrived, and for a service that fills none. */
  dataset: { id: string; name: string } | null;
  items: number | null;
  sync: { state: "never" | "syncing" | "ok" | "partly"; lastAt: string | null; reason: SyncReason | null };
  /** How many parts are chosen. Null for everything, and for a service that has no parts. */
  chosen: number | null;
  /** Null in `everyMinutes` when it comes only by pressing. While paused nothing comes at all. */
  schedule: { everyMinutes: number | null; paused: boolean; nextAt: string | null };
  /** It is over. `by` is null when nobody knows. */
  ended: { at: string; by: "person" | "service" | null; /** The service demands that what it gave is deleted then. */ dataDeletedAfter: string | null; dataDeletedAt: string | null } | null;
}

export interface Sources { providers: SourceProvider[]; sources: DataSource[]; /** The person may set the server up. */ administers: boolean }

export interface SourcePart { id: string; name: string; note: string | null; /** Has others in it, which `parts` gives. */ opens: boolean; /** Chosen before, and not at the service any more. */ gone: boolean }
export interface SourceParts {
  parts: SourcePart[];
  /** Null for everything. */
  chosen: string[] | null;
  allowsAll: boolean;
  /** The oldest day that is kept, null for all. Left out for a service without that choice. */
  since?: string | null;
}

export type SourceProblem = "notAllowed" | "gone" | "notReady" | "syncing" | "paused" | "rateLimited" | "serviceFails" | "dataLeft" | "offline" | "unknown";
export type SourceAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: SourceProblem };

export interface SourcesServer {
  list(): Promise<SourceAnswer<Sources>>;
  /** Leaves for the service, and comes back with `returned` in the address. Answers only when it cannot leave. */
  connect(providerId: string): Promise<SourceAnswer<null>>;
  /** Null for a service that has none to choose from. `inside` is the part that was opened. */
  parts(sourceId: string, inside: string | null): Promise<SourceAnswer<SourceParts | null>>;
  /** Starts to bring what is new. What was left out goes from the dataset. `days` counts back from today, null for all, and left out it stays. */
  choose(sourceId: string, choice: { chosen: string[] | null; days?: number | null }): Promise<SourceAnswer<Sources>>;
  sync(sourceId: string): Promise<SourceAnswer<Sources>>;
  schedule(sourceId: string, wish: { everyMinutes: number | null; paused: boolean }): Promise<SourceAnswer<Sources>>;
  /** `stillThere`: the service could not be told, and lists cognee until the person removes it there. "dataLeft" is ended too, but the data could not be deleted. */
  end(sourceId: string, deleteData: boolean): Promise<SourceAnswer<{ sources: Sources; stillThere: boolean }>>;
}

export const SYNC_EVERY = [15, 30, 60, 120, 240, 480, 1440];
/** `refused`: the person said no there. `taken`: somebody else has connected this account here, so that trying again does not help. */
export interface Returned { provider: string; outcome: "refused" | "taken" | "failed" }
