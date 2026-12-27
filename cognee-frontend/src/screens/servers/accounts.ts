import type { AccountEvent, AccountRow, Accounts, AccountsAnswer, AccountsProblem, AccountsServer } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";
import { toNamedTeam, type NamedTeamBody } from "./named-team";

type Status = "waiting" | "approved" | "rejected" | "inactive";
interface AccountsBody {
  accounts: { id: string; email: string; status: Status; is_administrator: boolean; since: string | null; message: string | null; reason: string | null; teams: NamedTeamBody[]; requested_teams: NamedTeamBody[] }[];
  teams: (NamedTeamBody & { may_make_admins: boolean })[];
  datasets_without_team: number;
}
interface HistoryBody {
  total: number;
  events: {
    id: number; created_at: string; action: string; user_email: string | null; actor_email: string | null;
    team: string | null; access: string | null; reason: string | null; via: AccountEvent["via"];
  }[];
}

const PROBLEMS = { 403: "notAllowed", 404: "decided", 409: "decided" } as const;
const PAGE = 50;
const LEVELS = ["off", "default", "read", "write", "admin"] as const;
const about = (id: string, what: string) => `/v1/accounts/${id}/${what}`;

function failed({ status, code }: Extract<Asked<unknown>, { ok: false }>): { ok: false; problem: AccountsProblem } {
  return { ok: false, problem: code === "last_administrator" ? "lastAdministrator" : problemOf(status, PROBLEMS) };
}

/** What the server said last of each account. A decision is about the state that was on the screen. */
let seen = new Map<string, Status>();

function toAccounts({ accounts, teams, datasets_without_team }: AccountsBody): Accounts {
  const rows = accounts.map(({ status, requested_teams, since, is_administrator, ...one }): AccountRow => ({
    id: one.id, email: one.email, message: one.message, reason: one.reason, teams: one.teams.map(toNamedTeam), isAdministrator: is_administrator,
    state: status === "inactive" ? "blocked" : status, since: since ?? "", wantedTeamIds: requested_teams.map(({ id }) => id),
  }));
  const waiting = rows.filter(({ state }) => state === "waiting").sort((a, b) => Date.parse(a.since) - Date.parse(b.since));
  return {
    accounts: [...waiting, ...rows.filter(({ state }) => state !== "waiting")],
    teams: teams.map((one) => ({ ...toNamedTeam(one), mayMakeAdmins: one.may_make_admins })),
    datasetsWithoutTeam: datasets_without_team,
  };
}

async function list(): Promise<AccountsAnswer> {
  const answer = await ask<AccountsBody>("GET", "/v1/accounts");
  if (!answer.ok) return failed(answer);
  seen = new Map(answer.body.accounts.map(({ id, status }) => [id, status]));
  return { ok: true, value: toAccounts(answer.body) };
}

async function change(method: string, path: string, body?: unknown): Promise<AccountsAnswer> {
  const answer = await ask(method, path, body);
  return answer.ok ? list() : failed(answer);
}

export const accountsServer: AccountsServer = {
  list,
  approve: (id, teams) => change("POST", about(id, "approve"), { seen: seen.get(id), teams: teams.map(({ teamId, level }) => ({ teamId, access: level })) }),
  reject: (id, reason) => change("POST", about(id, "reject"), { reason }),
  block: (id, reason) => change("POST", about(id, "block"), { reason }),
  setAdministrator: (id, on) => change(on ? "PUT" : "DELETE", about(id, "administrator")),
  history: async (offset) => {
    const answer = await ask<HistoryBody>("GET", `/v1/accounts/history?limit=${PAGE}&offset=${offset}`);
    if (!answer.ok) return failed(answer);
    const events = answer.body.events.map((one): AccountEvent => ({
      id: String(one.id), at: one.created_at, action: one.action, userEmail: one.user_email, actorEmail: one.actor_email,
      team: one.team, level: LEVELS.find((level) => level === one.access) ?? null, reason: one.reason, via: one.via,
    }));
    return { ok: true, value: { total: answer.body.total, events } };
  },
};
