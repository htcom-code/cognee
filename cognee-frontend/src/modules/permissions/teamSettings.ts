import { asRecords, asString, isRecord, type JsonRecord } from "@/modules/permissions/parseResponse";
import type { CogneeInstance } from "@/modules/instances/types";

// What an owner or admin sets for a team. Every limit is enforced by the server.

// Each level includes the ones before it. "admin" is managing the team.
export const MEMBER_LEVELS = ["read", "write", "admin"] as const;
export type MemberAccess = (typeof MEMBER_LEVELS)[number];

export const MCP_SCOPES = ["off", ...MEMBER_LEVELS] as const;
export type McpScope = (typeof MCP_SCOPES)[number];
/** What a team can set for everybody. The admin scope is given to one person at a time. */
export const DEFAULT_MCP_SCOPES = ["off", "read", "write"] as const;

export function asMcpScope(value: unknown): McpScope | null {
  return MCP_SCOPES.find((scope) => scope === value) ?? null;
}

export function asMemberAccess(value: unknown): MemberAccess | null {
  return MEMBER_LEVELS.find((level) => level === value) ?? null;
}

export function scopeIncludes(scope: McpScope, needed: MemberAccess): boolean {
  return MCP_SCOPES.indexOf(scope) >= MCP_SCOPES.indexOf(needed);
}

export interface McpAccess {
  /** The address to register in an AI tool, or null when the operator did not set it. */
  serverUrl: string | null;
  /** Whether the AI tool opens the browser to sign in; it needs an API key otherwise. */
  browserSignIn: boolean;
  tools: { name: string; access: MemberAccess }[];
  /** What the signed-in user may do in the team, and what MCP may do for them. */
  access: MemberAccess;
  scope: McpScope;
  /** The team's settings, or null outside a team. */
  team: TeamMcp | null;
}

export interface TeamMcp {
  enabled: boolean;
  defaultScope: McpScope;
}

export interface LlmModel {
  provider: string;
  model: string;
}

export interface TeamLlmChoice {
  /** An id of the offered models, or null for the server's own. */
  analysis: string | null;
  answers: string | null;
}

export interface TeamLlm extends TeamLlmChoice {
  choices: (LlmModel & { id: string; label: string })[];
  server: Record<"analysis" | "summaries" | "answers" | "other" | "embedding", LlmModel>;
}

function asRecord(value: unknown): JsonRecord {
  return isRecord(value) ? value : {};
}

function asModel(value: unknown): LlmModel {
  const model = asRecord(value);
  return { provider: asString(model.provider) ?? "", model: asString(model.model) ?? "" };
}

function send(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

/** How to reach the MCP server, and what it may do for the signed-in user in a team, or with null where they work. */
export async function getMcpAccess(teamId: string | null, instance: CogneeInstance): Promise<McpAccess> {
  const body = asRecord(await (await instance.fetch(`/v1/permissions/mcp${teamId === null ? "" : `?tenant_id=${teamId}`}`)).json());
  const defaultScope = asMcpScope(body.default_scope);
  return {
    serverUrl: asString(body.server_url),
    browserSignIn: body.browser_sign_in === true,
    tools: asRecords(body.tools).flatMap((tool) => {
      const name = asString(tool.name);
      return name ? [{ name, access: asMemberAccess(tool.access) ?? "admin" }] : [];
    }),
    access: asMemberAccess(body.access) ?? "read",
    scope: asMcpScope(body.scope) ?? "off",
    team: defaultScope && { enabled: body.enabled === true, defaultScope },
  };
}

/** Needs manage_users, as does everything below. */
export async function setTeamMcp(teamId: string, settings: TeamMcp, instance: CogneeInstance): Promise<void> {
  await instance.fetch(`/v1/permissions/tenants/${teamId}/mcp`, send("PUT", settings));
}

export async function setMemberAccess(
  teamId: string,
  userId: string,
  limits: { access: MemberAccess } | { mcpScope: McpScope | null },
  instance: CogneeInstance,
): Promise<void> {
  await instance.fetch(`/v1/permissions/tenants/${teamId}/users/${userId}/access`, send("PATCH", limits));
}

export async function getTeamLlm(teamId: string, instance: CogneeInstance): Promise<TeamLlm> {
  const body = asRecord(await (await instance.fetch(`/v1/permissions/tenants/${teamId}/llm`)).json());
  const server = asRecord(body.server);
  return {
    analysis: asString(body.analysis),
    answers: asString(body.answers),
    choices: asRecords(body.choices).flatMap((choice) => {
      const id = asString(choice.id);
      return id ? [{ id, label: asString(choice.label) ?? id, ...asModel(choice) }] : [];
    }),
    server: {
      analysis: asModel(server.analysis),
      summaries: asModel(server.summaries),
      answers: asModel(server.answers),
      other: asModel(server.other),
      embedding: asModel(server.embedding),
    },
  };
}

export async function setTeamLlm(teamId: string, choice: TeamLlmChoice, instance: CogneeInstance): Promise<void> {
  await instance.fetch(`/v1/permissions/tenants/${teamId}/llm`, send("PUT", choice));
}
