import type { DatasetLevel, Home, Standing, StartAnswer, StartServer } from "@cognee-ui/screens";
import { ask, problemOf } from "./ask";
import { teamServer, type OverviewBody } from "./team";

export interface AccountBody {
  email: string;
  status: Standing["state"];
  since: string | null;
  reason: string | null;
  team_id: string | null;
  has_asked: boolean;
  has_connected: boolean;
  is_administrator: boolean;
  may_create_team: boolean;
  has_password: boolean;
}
interface TeamBody { id: string; name: string }
export interface JoinBody { id: string; team_id: string; state: "waiting" | "accepted" | "rejected" | "withdrawn" }

const PROBLEMS = { 403: "notAllowed", 404: "gone", 409: "alreadyAsked" } as const;

export function failed(status: number | null): { ok: false; problem: ReturnType<typeof problemOf<typeof PROBLEMS>> } {
  return { ok: false, problem: problemOf(status, PROBLEMS) };
}

/** The teams that take requests, with how the last request of the person stands. The newest request comes first. */
export function toOpenTeams(open: TeamBody[], asked: JoinBody[]): Standing["openTeams"] {
  return open.map(({ id, name }) => {
    const state = asked.find(({ team_id }) => team_id === id)?.state;
    return { id, name, asked: state === "waiting" || state === "rejected" ? state : null };
  });
}

async function standing(): Promise<StartAnswer<Standing>> {
  const [account, open, asked] = await Promise.all([
    ask<AccountBody>("GET", "/v1/account"), ask<TeamBody[]>("GET", "/v1/account/teams"), ask<JoinBody[]>("GET", "/v1/account/team-requests"),
  ]);
  if (!account.ok) return failed(account.status);
  if (!open.ok) return failed(open.status);
  if (!asked.ok) return failed(asked.status);
  const { status, since, reason, is_administrator } = account.body;
  // An account that waits is in no team that it could see.
  const teams = status === "approved" ? await ask<TeamBody[]>("GET", "/v1/permissions/tenants/me") : { ok: true as const, body: [] };
  if (!teams.ok) return failed(teams.status);
  return { ok: true, value: {
    state: status, askedAt: since ?? "", reason, isAdministrator: is_administrator,
    teams: teams.body.map(({ id, name }) => ({ id, name })),
    openTeams: toOpenTeams(open.body, asked.body),
  } };
}

async function change(path: string, body?: unknown): Promise<StartAnswer<Standing>> {
  const answer = await ask("POST", path, body);
  return answer.ok ? standing() : failed(answer.status);
}

/** The most that somebody may do with a dataset. The first page only tells it. */
function mostOf(permissions: readonly string[]): DatasetLevel {
  if (permissions.includes("delete")) return "editAndDelete";
  return permissions.includes("write") ? "edit" : "view";
}

async function home(teamId: string): Promise<StartAnswer<Home>> {
  const [account, members, overview] = await Promise.all([
    ask<AccountBody>("GET", "/v1/account"), teamServer.members(teamId), ask<OverviewBody>("GET", "/v1/datasets/overview"),
  ]);
  if (!account.ok) return failed(account.status);
  if (!members.ok) return { ok: false, problem: members.problem === "gone" || members.problem === "notAllowed" || members.problem === "offline" ? members.problem : "unknown" };
  if (!overview.ok) return failed(overview.status);
  const { team, members: people } = members.value;
  const newest = [...overview.body.datasets].sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at));
  return { ok: true, value: {
    team: { ...team, memberCount: people.filter(({ isSystem }) => !isSystem).length, ownerEmail: people.find(({ isOwner }) => isOwner)?.email ?? "" },
    level: people.find(({ isYou }) => isYou)?.level ?? "read",
    datasets: newest.map((one) => ({
      id: one.id, name: one.name, ownerEmail: one.owner, isYours: one.is_yours, level: mostOf(one.permissions), documentCount: one.document_count,
    })),
    hasAsked: account.body.has_asked,
    hasConnected: account.body.has_connected,
  } };
}

export const startServer: StartServer = {
  standing,
  home,
  askAgain: (message) => change("/v1/account/request", { message }),
  askToJoin: (teamId) => change("/v1/account/team-requests", { teamIds: [teamId] }),
  // The server puts whoever makes a team into it, and lets two teams have the same name.
  createTeam: (name) => change(`/v1/permissions/tenants?${new URLSearchParams({ tenant_name: name })}`),
};
