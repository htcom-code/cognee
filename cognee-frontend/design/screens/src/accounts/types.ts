import type { MemberLevel } from "../members/types";

/** What an administrator of the server needs to let accounts in. */

export interface AccountRow {
  id: string;
  email: string;
  state: "waiting" | "approved" | "rejected" | "blocked";
  /** When it came to this state. */
  since: string;
  /** What the person wrote when they asked. */
  message: string | null;
  /** What was written with a refusal. */
  reason: string | null;
  /** @pending The teams the account is in. */
  teams: { id: string; name: string }[];
  /** Those the person asked to join while they wait. */
  wantedTeamIds: string[];
}

export interface Accounts {
  /** Those that wait first, the oldest at the top, then the others by address. */
  accounts: AccountRow[];
  /** All teams of the server, by name. Only the owner of a team may make somebody its administrator. */
  teams: { id: string; name: string; mayMakeAdmins: boolean }[];
}

export type AccountsProblem = "notAllowed" | "decided" | "offline" | "unknown";
export type AccountsAnswer = { ok: true; value: Accounts } | { ok: false; problem: AccountsProblem };

export interface AccountsServer {
  list(): Promise<AccountsAnswer>;
  /** @pending The teams. The account is let in and added to all of them, or nothing happens. */
  approve(accountId: string, teams: { teamId: string; level: MemberLevel }[]): Promise<AccountsAnswer>;
  reject(accountId: string, reason: string | null): Promise<AccountsAnswer>;
}
