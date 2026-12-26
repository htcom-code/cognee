import type { MemberLevel, TeamAnswer, TeamServer } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";
import { teamLevelOf } from "./levels";

interface MembersBody {
  team: { id: string; name: string };
  may_manage: boolean;
  may_make_admins: boolean;
  members: { id: string; name: string; kind: "person" | "system"; is_owner: boolean; is_you: boolean; access: MemberLevel }[];
}
export interface OverviewBody {
  may_create: boolean;
  datasets: {
    id: string; name: string; owner: string; is_yours: boolean; permissions: string[];
    shared: { team_permissions: string[]; others: number } | null;
    document_count: number; updated_at: string;
  }[];
}

function toAnswer<Body, Value>(answer: Asked<Body>, toValue: (body: Body) => Value): TeamAnswer<Value> {
  return answer.ok
    ? { ok: true, value: toValue(answer.body) }
    : { ok: false, problem: problemOf(answer.status, { 403: "notAllowed", 404: "gone" }) };
}

export const teamServer: TeamServer = {
  async members(teamId) {
    return toAnswer(await ask<MembersBody>("GET", `/v1/permissions/tenants/${teamId}/members`), (body) => ({
      team: body.team,
      mayManage: body.may_manage,
      mayMakeAdmins: body.may_make_admins,
      members: body.members.map((one) => ({
        id: one.id, email: one.name, name: null, isSystem: one.kind === "system", isOwner: one.is_owner, isYou: one.is_you, level: one.access,
      })),
    }));
  },
  /** The server lists the datasets of the team one works in, and that is the team this page shows. */
  async datasets() {
    return toAnswer(await ask<OverviewBody>("GET", "/v1/datasets/overview"), (body) => body.datasets.map((one) => ({
      id: one.id,
      name: one.name,
      owner: { email: one.owner, isYou: one.is_yours },
      teamLevel: one.shared && teamLevelOf(one.shared.team_permissions),
      mayShare: one.shared !== null,
    })));
  },
  async setLevel(teamId, memberId, level) {
    return toAnswer(await ask("PATCH", `/v1/permissions/tenants/${teamId}/users/${memberId}/access`, { access: level }), () => null);
  },
  async remove(teamId, memberId) {
    return toAnswer(await ask("DELETE", `/v1/permissions/tenants/${teamId}/users/${memberId}`), () => null);
  },
};
