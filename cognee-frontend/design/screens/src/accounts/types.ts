import type { MemberLevel } from "../members/types";
import type { NamedTeam } from "../shell/team-names";

/** What an administrator of the server needs to let accounts in. */

export interface AccountRow {
  id: string;
  email: string;
  /** "rejected" is refused or blocked by an administrator. "blocked" was switched off in another way, and cannot be approved. */
  state: "waiting" | "approved" | "rejected" | "blocked";
  /** When it came to this state. */
  since: string;
  /** What the person wrote when they asked. */
  message: string | null;
  /** What was written with a refusal. */
  reason: string | null;
  /** Of the server, not of a team. */
  isAdministrator: boolean;
  /** The teams the account is in. */
  teams: { id: string; name: string }[];
  /** Those the person asked to join while they wait. */
  wantedTeamIds: string[];
}

export interface Accounts {
  /** Those that wait first, the oldest at the top, then the others by address. */
  accounts: AccountRow[];
  /** All teams of the server, by name. Only the owner of a team may make somebody its administrator. */
  teams: (NamedTeam & { mayMakeAdmins: boolean })[];
  /** Nobody reaches these while accounts need an approval. */
  datasetsWithoutTeam: number;
}

/** What the server writes down. One that is not in the texts yet is shown by its name. */
export interface AccountEvent {
  id: string; at: string; action: string;
  userEmail: string | null;
  /** Null is the server itself. */
  actorEmail: string | null;
  team: string | null; 
  /** For a tool also "off", and "default" when it follows the team. */
  level: MemberLevel | "off" | "default" | null;
  reason: string | null;
  via: "mcp" | "api" | "server";
}

export type AccountsProblem = "notAllowed" | "decided" | "lastAdministrator" | "offline" | "unknown";
export type AccountsAnswer = { ok: true; value: Accounts } | { ok: false; problem: AccountsProblem };

export interface AccountsServer {
  list(): Promise<AccountsAnswer>;
  /** The account is let in and added to all of them, or nothing happens. */
  approve(accountId: string, teams: { teamId: string; level: MemberLevel }[]): Promise<AccountsAnswer>;
  reject(accountId: string, reason: string | null): Promise<AccountsAnswer>;
  /** Ends the access at once, also of connected tools. Data and places in teams stay. */
  block(accountId: string, reason: string | null): Promise<AccountsAnswer>;
  setAdministrator(accountId: string, on: boolean): Promise<AccountsAnswer>;
  /** All requests and decisions, the newest first. */
  history(offset: number): Promise<{ ok: true; value: { total: number; events: AccountEvent[] } } | { ok: false; problem: AccountsProblem }>;
}
