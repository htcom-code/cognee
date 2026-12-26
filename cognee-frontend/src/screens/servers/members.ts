import type { AddMembersServer } from "@cognee-ui/screens";
import { ask, problemOf } from "./ask";
import { permissionsOf, teamLevelOf } from "./levels";

interface ChoicesBody {
  team: { id: string; name: string };
  accounts: { id: string; email: string }[];
  may_make_admins: boolean;
  datasets: { id: string; name: string; owner: string; team_permissions: string[] }[];
}
interface AddedBody { members: { id: string; name: string }[] }

export const addMembersServer: AddMembersServer = {
  async load(teamId) {
    const answer = await ask<ChoicesBody>("GET", `/v1/permissions/tenants/${teamId}/new-members`);
    if (!answer.ok) return { ok: false, problem: problemOf(answer.status, { 403: "notAllowed", 404: "gone" }) };
    const { team, accounts, may_make_admins, datasets } = answer.body;
    return {
      ok: true,
      data: {
        team,
        // The server knows people by their address only.
        accounts: accounts.map(({ id, email }) => ({ id, email, name: null })),
        mayMakeAdmins: may_make_admins,
        datasets: datasets.map(({ id, name, owner, team_permissions }) => ({
          id, name, ownerEmail: owner, teamLevel: teamLevelOf(team_permissions),
        })),
      },
    };
  },
  async add(teamId, { members, shares }) {
    const answer = await ask<AddedBody>("POST", `/v1/permissions/tenants/${teamId}/new-members`, {
      members: members.map(({ accountId, level }) => ({ userId: accountId, access: level })),
      shares: shares.map(({ datasetId, level }) => ({ datasetId, permissions: permissionsOf(level) })),
    });
    if (!answer.ok) {
      return {
        ok: false,
        problem: problemOf(answer.status, { 403: "notAllowed", 404: "accountGone", 409: "alreadyMember", 410: "datasetGone" }),
      };
    }
    const added = new Set(members.map(({ accountId }) => accountId));
    return { ok: true, added: answer.body.members.filter(({ id }) => added.has(id)).map(({ id, name }) => ({ id, email: name, name: null })) };
  },
};
