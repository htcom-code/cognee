import type { SystemAccount, SystemAccounts, SystemAccountsServer, SystemAnswer, SystemProblem } from "@cognee-ui/screens";
import { ask, problemOf } from "./ask";
import { toNamedTeam, type NamedTeamBody } from "./named-team";

interface AccountsBody {
  accounts: {
    id: string; name: string; status: "active" | "blocked"; team_id: string | null; team: string | null; access: SystemAccount["access"] | null;
    api_access: boolean; renews_keys: boolean;
    keys: { id: string; name: string | null; label: string; created_at: string; last_used_at: string | null }[];
  }[];
  mcp_ready: boolean;
}

const BASE = "/v1/system-accounts";
const PROBLEMS = { 403: "notAllowed", 404: "gone", 409: "changed" } as const;

/** One status has another reason in each request: `names` says which. */
function failed(status: number | null, names: Record<number, SystemProblem> = {}): { ok: false; problem: SystemProblem } {
  return { ok: false, problem: problemOf<Record<number, SystemProblem>>(status, { ...PROBLEMS, ...names }) };
}

async function list(): Promise<SystemAnswer> {
  const [accounts, teams] = await Promise.all([ask<AccountsBody>("GET", BASE), ask<NamedTeamBody[]>("GET", `${BASE}/teams`)]);
  if (!accounts.ok) return failed(accounts.status);
  if (!teams.ok) return failed(teams.status);
  return { ok: true, value: {
    mcpReady: accounts.body.mcp_ready,
    teams: teams.body.map(toNamedTeam),
    accounts: accounts.body.accounts.map((one) => ({
      id: one.id, name: one.name, isBlocked: one.status === "blocked",
      team: one.team_id === null ? null : { id: one.team_id, name: one.team ?? "" },
      access: one.access ?? "read", apiAccess: one.api_access, renewsKeys: one.renews_keys,
      keys: one.keys.map((key) => ({ id: key.id, name: key.name, label: key.label, createdAt: key.created_at, lastUsedAt: key.last_used_at })),
    })),
  } };
}

async function change(method: string, path: string, body?: unknown, names?: Record<number, SystemProblem>): Promise<SystemAnswer> {
  const answer = await ask(method, path, body);
  return answer.ok ? list() : failed(answer.status, names);
}

/** Make something, and answer with it next to the state after it. */
async function make<Body, Made>(
  path: string, body: unknown, names: Record<number, SystemProblem>, toMade: (body: Body) => Made,
): Promise<SystemAnswer<Made & { all: SystemAccounts }>> {
  const answer = await ask<Body>("POST", path, body);
  if (!answer.ok) return failed(answer.status, names);
  const all = await list();
  return all.ok ? { ok: true, value: { ...toMade(answer.body), all: all.value } } : all;
}

export const systemAccountsServer: SystemAccountsServer = {
  list,
  create: (account) => make(BASE, account, { 400: "badName", 409: "nameTaken" }, ({ id }: { id: string }) => ({ id })),
  change: (id, what) => change("PATCH", `${BASE}/${id}`, what),
  setBlocked: (id, blocked) => change("POST", `/v1/accounts/${id}/${blocked ? "block" : "approve"}`, blocked ? {} : { seen: "rejected" }),
  remove: (id) => change("DELETE", `${BASE}/${id}`, undefined, { 409: "ownsDatasets" }),
  issueKey: (id, name) => make(`${BASE}/${id}/keys`, { name }, { 409: "tooManyKeys" }, ({ key }: { key: string }) => ({ key })),
  endKey: (id, keyId) => change("DELETE", `${BASE}/${id}/keys/${keyId}`),
};
