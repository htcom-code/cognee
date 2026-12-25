import { asRecords, asString } from "@/modules/permissions/parseResponse";
import { asMcpScope, asMemberAccess, type McpScope, type MemberAccess } from "@/modules/permissions/teamSettings";
import type { CogneeInstance } from "@/modules/instances/types";

// Teams are cognee tenants. Every change here is checked by the server.

export interface Team {
  id: string;
  name: string;
  /** Whether the signed-in user owns the team. An admin of it does not. */
  isOwner: boolean;
  access: MemberAccess;
  /** Without agents. Null, like the next one, for somebody who does not manage the team. */
  memberCount: number | null;
  waitingRequests: number | null;
}

export interface TeamMember {
  id: string;
  /** The address of a person, or the name of a system account. */
  email: string;
  /** An account for a tool, not a person. */
  isSystem: boolean;
  isOwner: boolean;
  /** What the person may do in the team at most. The owner always has "admin". */
  access: MemberAccess;
  /** The same for their AI tools, or null for the team's default. */
  mcpScope: McpScope | null;
  /** Why the person cannot use the server, or null when they can. */
  accountStatus: "waiting" | "rejected" | null;
}

/** The teams the signed-in user belongs to. */
export async function getMyTeams(instance: CogneeInstance): Promise<Team[]> {
  const response = await instance.fetch("/v1/permissions/tenants/me");
  return asRecords(await response.json()).flatMap((team) => {
    const id = asString(team.id);
    const name = asString(team.name);
    return id && name ? [{
      id,
      name,
      isOwner: team.is_owner === true,
      access: asMemberAccess(team.access) ?? "read",
      memberCount: typeof team.member_count === "number" ? team.member_count : null,
      waitingRequests: typeof team.waiting_requests === "number" ? team.waiting_requests : null,
    }] : [];
  });
}

/** Create a team the signed-in user owns, and with `select` start working in it. Returns its id. */
export async function createTeam(name: string, select: boolean, instance: CogneeInstance): Promise<string> {
  const params = new URLSearchParams({ tenant_name: name, select: String(select) });
  const response = await instance.fetch(`/v1/permissions/tenants?${params.toString()}`, { method: "POST" });
  return (await response.json()).tenant_id;
}

/** Choose the team to work in, or null for the user's own space. */
export async function selectTeam(teamId: string | null, instance: CogneeInstance): Promise<void> {
  await instance.fetch("/v1/permissions/tenants/select", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tenantId: teamId }),
  });
}

/** The people in a team, without their agents. Needs manage_users. */
export async function getTeamMembers(teamId: string, instance: CogneeInstance): Promise<TeamMember[]> {
  const response = await instance.fetch(`/v1/permissions/tenants/${teamId}/users`);
  return asRecords(await response.json()).flatMap((member) => {
    const id = asString(member.id);
    const email = asString(member.name) ?? asString(member.email);
    if (!id || !email || asString(member.parent_user_id)) return [];
    return [{
      id,
      email,
      isSystem: member.kind === "system",
      isOwner: member.is_owner === true,
      access: asMemberAccess(member.access) ?? "read",
      mcpScope: asMcpScope(member.mcp_scope),
      accountStatus: member.account_status === "waiting" || member.account_status === "rejected" ? member.account_status : null,
    }];
  });
}

/** The agents that work in a team, without membership of their own. Needs manage_users. */
export async function getTeamAgents(teamId: string, instance: CogneeInstance): Promise<{ id: string; name: string; createdBy: string }[]> {
  const response = await instance.fetch(`/v1/permissions/tenants/${teamId}/agents`);
  return asRecords(await response.json()).map((agent) => ({
    id: asString(agent.id) ?? "", name: asString(agent.name) ?? "", createdBy: asString(agent.created_by) ?? "",
  }));
}

/** Add a person by address, before or after their first login. Needs manage_users. */
export async function addTeamMember(teamId: string, email: string, instance: CogneeInstance): Promise<void> {
  await instance.fetch(`/v1/permissions/tenants/${teamId}/users`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });
}

export async function removeTeamMember(teamId: string, userId: string, instance: CogneeInstance): Promise<void> {
  await instance.fetch(`/v1/permissions/tenants/${teamId}/users/${userId}`, { method: "DELETE" });
}
