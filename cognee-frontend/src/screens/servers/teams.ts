import type { MemberLevel, OwnTeams, TeamsAnswer, TeamsServer } from "@cognee-ui/screens";
import { ask, type Asked } from "./ask";
import { failed, toOpenTeams, type AccountBody, type JoinBody } from "./start";

interface OwnTeamBody { id: string; name: string; owner: string | null; is_owner: boolean; access: MemberLevel }

const REQUESTS = "/v1/account/team-requests";

async function list(): Promise<TeamsAnswer<OwnTeams>> {
  const [account, teams, open, asked] = await Promise.all([
    ask<AccountBody>("GET", "/v1/account"), ask<OwnTeamBody[]>("GET", "/v1/permissions/tenants/me"),
    ask<{ id: string; name: string }[]>("GET", "/v1/account/teams"), ask<JoinBody[]>("GET", REQUESTS),
  ]);
  if (!account.ok) return failed(account.status);
  if (!teams.ok) return failed(teams.status);
  if (!open.ok) return failed(open.status);
  if (!asked.ok) return failed(asked.status);
  return { ok: true, value: {
    teams: teams.body.map(({ id, name, owner, is_owner, access }) => ({ id, name, ownerEmail: owner ?? "", isOwner: is_owner, level: access })),
    openTeams: toOpenTeams(open.body, asked.body),
    mayCreate: account.body.may_create_team,
  } };
}

const again = async (answer: Asked<unknown>) => (answer.ok ? list() : failed(answer.status));

export const teamsServer: TeamsServer = {
  list,
  askToJoin: async (teamId) => again(await ask("POST", REQUESTS, { teamIds: [teamId] })),
  async withdraw(teamId) {
    // The server takes back a request, and the screen knows the team.
    const asked = await ask<JoinBody[]>("GET", REQUESTS);
    if (!asked.ok) return failed(asked.status);
    const waiting = asked.body.find(({ team_id, state }) => team_id === teamId && state === "waiting");
    // Answered meanwhile: the new list shows how.
    return waiting ? again(await ask("DELETE", `${REQUESTS}/${waiting.id}`)) : list();
  },
  // Two teams may have the same name: the server refuses neither.
  async create(name) {
    const made = await ask<{ tenant_id: string }>("POST", `/v1/permissions/tenants?${new URLSearchParams({ tenant_name: name, select: "false" })}`);
    if (!made.ok) return failed(made.status);
    const all = await list();
    return all.ok ? { ok: true, value: { teamId: made.body.tenant_id, all: all.value } } : all;
  },
};
