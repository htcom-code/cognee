import type { NamedTeam } from "../shell/team-names";

/** Accounts for tools, not for people. Nobody signs in as one: a tool connects with a key. For administrators of the server. */

export interface SystemKey {
  id: string;
  name: string | null;
  /** The first characters, to tell keys apart. The key itself is never given again. */
  label: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export interface SystemAccount {
  id: string;
  name: string;
  isBlocked: boolean;
  /** Null after it was removed from its team. Then its keys open nothing. */
  team: { id: string; name: string } | null;
  access: "read" | "write";
  /** Its keys also work on the API itself, not only through the MCP server. */
  apiAccess: boolean;
  /** It may issue and end its own keys. */
  renewsKeys: boolean;
  keys: SystemKey[];
}

export interface SystemAccounts {
  /** By name. */
  accounts: SystemAccount[];
  /** All teams of the server, by name. */
  teams: NamedTeam[];
  /** Without the shared secret, keys of accounts without `apiAccess` are refused. */
  mcpReady: boolean;
}

export type SystemProblem = "notAllowed" | "badName" | "nameTaken" | "ownsDatasets" | "tooManyKeys" | "changed" | "gone" | "offline" | "unknown";
export type SystemAnswer<Value = SystemAccounts> = { ok: true; value: Value } | { ok: false; problem: SystemProblem };
export interface NewSystemAccount { name: string; teamId: string; access: "read" | "write" }
/** What is left out stays. A team can be given only to an account without one. */
export interface SystemChange { access?: "read" | "write"; apiAccess?: boolean; renewsKeys?: boolean; teamId?: string }

export interface SystemAccountsServer {
  list(): Promise<SystemAnswer>;
  /** It has no key yet. */
  create(account: NewSystemAccount): Promise<SystemAnswer<{ id: string; all: SystemAccounts }>>;
  change(id: string, change: SystemChange): Promise<SystemAnswer>;
  /** All keys stop at once, until it is allowed again. */
  setBlocked(id: string, blocked: boolean): Promise<SystemAnswer>;
  /** Refused with "ownsDatasets" while it owns some. What it wrote stays. */
  remove(id: string): Promise<SystemAnswer>;
  issueKey(id: string, name: string | null): Promise<SystemAnswer<{ key: string; all: SystemAccounts }>>;
  endKey(id: string, keyId: string): Promise<SystemAnswer>;
}
