import type { Changed } from "../login-settings/types";

/** Somebody who does not run the server has asked for a service it does not use yet. */
export interface UseRequest { id: string; state: "waiting" | "rejected"; askedAt: string; reason: string | null }
export interface UseAsker { id: string; email: string; message: string | null; askedAt: string }

/** `on`: the server has an app there, so that everybody can connect. The page shows all services but the hidden ones. */
export interface SourceService {
  id: string;
  name: string;
  on: boolean;
  /** An administrator took it off the page. Nobody connects a new account or asks for it. Accounts that are connected go on, and their people keep its card. */
  hidden: boolean;
  /** The own request, for who does not run the server. */
  mine: UseRequest | null;
  /** Those who wait for it. Empty for who does not run the server. */
  askers: UseAsker[];
  /** How many accounts of everybody are connected now. Null for who does not run the server. */
  accounts: number | null;
}

export type AppValue = "clientId" | "secret" | "appNumber" | "appName" | "privateKey";
/** `value` is null for a secret one: of that only `isSet` is told. */
export interface AppField { id: AppValue; value: string | null; isSet: boolean }

/** The app of cognee at a service. One for the whole server, and everybody connects through it. */
export interface SourceApp {
  /** All of them go into the settings of the app there, one for each service that uses it, and for Slack one more for people who link their own account. Empty when the server does not know its own address, and then nothing can be saved. */
  returnAddresses: string[];
  /** The page of the service on which an app is made. */
  consoleHref: string;
  /** Other services that use this same app, as those of Google do. They start and stop together with this one. */
  sharedWith: { id: string; name: string }[];
  /** Those this service needs, in the order they are asked for. */
  fields: AppField[];
  changed: Changed | null;
}

/** Why the last time did not bring everything. The first that fits, in this order. "readsOnly": for as long as whose account it is may only read in the team. Nothing is brought then, and `lastAt` stays as it was. */
export const SYNC_REASONS = ["readsOnly", "reconnect", "accessBlocked", "selectionGone", "limitReached", "itemUnreadable", "providerUnavailable", "rateLimited", "catchingUp", "internal"] as const;
export type SyncReason = (typeof SYNC_REASONS)[number];

/** An account whose files and messages come into a dataset by themselves. It belongs to the person who connected it. */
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
  /** It is over. `by` is null when nobody knows, and "server" when the server stopped using the service. */
  ended: { at: string; by: "person" | "service" | "server" | null; /** The service demands that what it gave is deleted then. */ dataDeletedAfter: string | null; dataDeletedAt: string | null } | null;
}

export interface Sources { /** All the server knows, also those it does not use. */ services: SourceService[]; sources: DataSource[]; /** The person runs the server. */ administers: boolean; /** False for who may only read in the team they work in, also when they run the server. Then nothing is connected, changed or brought, and all they can do is end an account of their own. */ mayWrite: boolean }

export interface SourcePart { id: string; name: string; note: string | null; /** Has others in it, which `parts` gives. */ opens: boolean; /** Chosen before, and not at the service any more. */ gone: boolean }
export interface SourceParts {
  parts: SourcePart[];
  /** Null for everything. */
  chosen: string[] | null;
  allowsAll: boolean;
  /** The oldest day that is kept, null for all. Left out for a service without that choice. */
  since?: string | null;
}

export type SourceProblem = "notAllowed" | "gone" | "notReady" | "hidden" | "syncing" | "paused" | "rateLimited" | "serviceFails" | "dataLeft" | "offline" | "unknown";
export type SourceAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: SourceProblem };

/**
 * What comes of the values of an app, and of them alone. `wrongValues`: the service does not say which.
 * `wrongKey`: number, name and key are not of one app. `wrongAddress`: a return address is missing there, where the service tells.
 * `noAddress`: the server does not know its own address. `cannotKeep`: it has no way to store a secret safely.
 */
export const APP_PROBLEMS = ["wrongClient", "wrongSecret", "wrongValues", "wrongKey", "wrongAddress", "noAnswer", "noAddress", "cannotKeep"] as const;
export type AppProblem = (typeof APP_PROBLEMS)[number] | SourceProblem;
export type AppAnswer<Value> = { ok: true; value: Value } | { ok: false; problem: AppProblem };

export interface SourcesServer {
  list(): Promise<SourceAnswer<Sources>>;
  /** Leaves for the service, and comes back with `returned` in the address. Answers only when it cannot leave. "notReady" when the server does not use it any more, and "hidden" when it was hidden and the person has no account there. */
  connect(serviceId: string): Promise<SourceAnswer<null>>;
  /** Null for a service that has none to choose from. `inside` is the part that was opened. */
  parts(sourceId: string, inside: string | null): Promise<SourceAnswer<SourceParts | null>>;
  /** Starts to bring what is new. What was left out goes from the dataset. `days` counts back from today, null for all, and left out it stays. */
  choose(sourceId: string, choice: { chosen: string[] | null; days?: number | null }): Promise<SourceAnswer<Sources>>;
  sync(sourceId: string): Promise<SourceAnswer<Sources>>;
  schedule(sourceId: string, wish: { everyMinutes: number | null; paused: boolean }): Promise<SourceAnswer<Sources>>;
  /** `stillThere`: the service could not be told, and lists cognee until the person removes it there. "dataLeft" is ended too, but the data could not be deleted. Whoever may only read in the team can end an account of their own, without `deleteData`. */
  end(sourceId: string, deleteData: boolean): Promise<SourceAnswer<{ sources: Sources; stillThere: boolean }>>;

  /** For who runs the server, as the four after it. */
  app(serviceId: string): Promise<SourceAnswer<SourceApp>>;
  /** Asks the service first, and saves only what works. What is left out stays. It says yes to everybody who waits for the service, or for one that shares the app. */
  saveApp(serviceId: string, values: Partial<Record<AppValue, string>>): Promise<AppAnswer<Sources>>;
  /** Forgets the values. Accounts that are connected through the app end, and what they brought stays. */
  stopApp(serviceId: string): Promise<SourceAnswer<Sources>>;
  /** Of a request that is gone already it just answers what there is now. */
  reject(serviceId: string, requestId: string, reason: string | null): Promise<SourceAnswer<Sources>>;

  /** Takes a service off the page, or puts it back. Those who wait for it stay, and are answered once it is on and shown. */
  hide(serviceId: string, hidden: boolean): Promise<SourceAnswer<Sources>>;

  /** For everybody else: asks for a service the server does not use. */
  ask(serviceId: string, message: string | null): Promise<SourceAnswer<Sources>>;
  /** Takes back a request that waits, and puts away one that was rejected. */
  forget(serviceId: string, requestId: string): Promise<SourceAnswer<Sources>>;
}

export const SYNC_EVERY = [15, 30, 60, 120, 240, 480, 1440];
/** `refused`: the person said no there. `taken`: somebody else has connected this account here, so that trying again does not help. `hidden`: an administrator has hidden the service while the person was there. */
export interface Returned { provider: string; outcome: "refused" | "taken" | "hidden" | "failed" }
