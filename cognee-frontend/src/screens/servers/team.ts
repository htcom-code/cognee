import type { BuildState, MemberLevel, TeamAnswer, TeamServer, TeamTools, ToolLimit } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";
import { teamLevelOf } from "./levels";

/** What a team sets for the AI tools of everybody in it. */
export interface TeamMcpBody { enabled: boolean; default_scope: TeamTools["usual"] }
export const toTools = ({ enabled, default_scope }: TeamMcpBody): TeamTools => ({ enabled, usual: default_scope });

export interface MembersBody {
  team: { id: string; name: string };
  may_manage: boolean;
  may_make_admins: boolean;
  /** Null for who does not manage the team, as the scope of a member is left out. */
  mcp: TeamMcpBody | null;
  /** Null too for who does not decide them. */
  waiting_requests: number | null;
  members: { id: string; name: string; kind: "person" | "system"; is_owner: boolean; is_you: boolean; access: MemberLevel; mcp_scope?: ToolLimit | null }[];
}
export interface OverviewBody {
  team_id: string | null;
  may_create: boolean;
  datasets: {
    id: string; name: string; owner: string; is_yours: boolean; permissions: string[];
    shared: { team_permissions: string[]; others: number } | null;
    document_count: number; has_graph: boolean; has_code: boolean; state: Exclude<BuildState, "outdated">; updated_at: string;
  }[];
}

interface AgentBody { id: string; name: string; created_by: string; has_key: boolean; last_used_at: string | null }

function toAnswer<Body, Value>(answer: Asked<Body>, toValue: (body: Body) => Value): TeamAnswer<Value> {
  return answer.ok
    ? { ok: true, value: toValue(answer.body) }
    : { ok: false, problem: problemOf(answer.status, { 403: "notAllowed", 404: "gone" }) };
}

export const teamServer: TeamServer = {
  async members(teamId) {
    const answer = await ask<MembersBody>("GET", `/v1/permissions/tenants/${teamId}/members`);
    // Others are refused the accounts of AI tools.
    const agents = answer.ok && answer.body.may_manage ? await ask<AgentBody[]>("GET", `/v1/permissions/tenants/${teamId}/agents`) : null;
    if (agents && !agents.ok) return toAnswer<never, never>(agents, (body) => body);
    return toAnswer(answer, (body) => ({
      team: body.team,
      ...(agents && { agents: agents.body.map((one) => ({ id: one.id, name: one.name, createdBy: one.created_by, hasKey: one.has_key, lastUsedAt: one.last_used_at })) }),
      mayManage: body.may_manage,
      mayMakeAdmins: body.may_make_admins,
      ...(body.mcp && { tools: toTools(body.mcp) }),
      ...(body.waiting_requests !== null && { waitingRequests: body.waiting_requests }),
      members: body.members.map((one) => ({
        id: one.id, email: one.name, name: null, isSystem: one.kind === "system", isOwner: one.is_owner, isYou: one.is_you, level: one.access, toolLimit: one.mcp_scope,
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
  async setToolLimit(teamId, memberId, limit) {
    return toAnswer(await ask("PATCH", `/v1/permissions/tenants/${teamId}/users/${memberId}/access`, { mcpScope: limit }), () => null);
  },
  async owned(teamId, memberId) {
    return toAnswer(await ask<{ id: string; name: string }[]>("GET", `/v1/permissions/tenants/${teamId}/users/${memberId}/datasets`), (body) => body);
  },
  async remove(teamId, memberId, successorId) {
    const query = successorId === null ? "" : `?${new URLSearchParams({ successor_id: successorId })}`;
    const answer = await ask("DELETE", `/v1/permissions/tenants/${teamId}/users/${memberId}${query}`);
    if (!answer.ok && answer.code === "successor_needed") return { ok: false, problem: "ownsDatasets" };
    return toAnswer(answer, () => null);
  },
};
