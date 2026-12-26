import type { AccountRow, Accounts, AccountsAnswer, AccountsServer } from "@cognee-ui/screens";
import { ask, problemOf } from "./ask";

type Status = "waiting" | "approved" | "rejected" | "inactive";
interface TeamBody { id: string; name: string }
interface AccountsBody {
  accounts: { id: string; email: string; status: Status; since: string | null; message: string | null; reason: string | null; teams: TeamBody[]; requested_teams: TeamBody[] }[];
  teams: (TeamBody & { may_make_admins: boolean })[];
}

const PROBLEMS = { 403: "notAllowed", 404: "decided", 409: "decided" } as const;
const decide = (id: string, what: string) => `/v1/accounts/${id}/${what}`;

/** What the server said last of each account. A decision is about the state that was on the screen. */
let seen = new Map<string, Status>();

function toAccounts({ accounts, teams }: AccountsBody): Accounts {
  const rows = accounts.map(({ status, requested_teams, since, ...one }): AccountRow => ({
    id: one.id, email: one.email, message: one.message, reason: one.reason, teams: one.teams,
    state: status === "inactive" ? "blocked" : status, since: since ?? "", wantedTeamIds: requested_teams.map(({ id }) => id),
  }));
  const waiting = rows.filter(({ state }) => state === "waiting").sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
  return {
    accounts: [...waiting, ...rows.filter(({ state }) => state !== "waiting")],
    teams: teams.map(({ id, name, may_make_admins }) => ({ id, name, mayMakeAdmins: may_make_admins })),
  };
}

async function list(): Promise<AccountsAnswer> {
  const answer = await ask<AccountsBody>("GET", "/v1/accounts");
  if (!answer.ok) return { ok: false, problem: problemOf(answer.status, PROBLEMS) };
  seen = new Map(answer.body.accounts.map(({ id, status }) => [id, status]));
  return { ok: true, value: toAccounts(answer.body) };
}

async function change(path: string, body: unknown): Promise<AccountsAnswer> {
  const answer = await ask("POST", path, body);
  return answer.ok ? list() : { ok: false, problem: problemOf(answer.status, PROBLEMS) };
}

export const accountsServer: AccountsServer = {
  list,
  approve: (id, teams) => change(decide(id, "approve"), { seen: seen.get(id), teams: teams.map(({ teamId, level }) => ({ teamId, access: level })) }),
  reject: (id, reason) => change(decide(id, "reject"), { reason }),
};
