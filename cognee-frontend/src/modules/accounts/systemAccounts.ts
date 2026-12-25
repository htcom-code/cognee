import { asRecords, asString, isRecord, type JsonRecord } from "@/modules/permissions/parseResponse";
import type { CogneeInstance } from "@/modules/instances/types";

// Accounts for tools: members of a team that are not people. For server administrators.

export interface SystemKey {
  id: string;
  name: string | null;
  /** The first characters of the key. The key itself is only in the answer that issues it. */
  label: string;
  createdAt: string | null;
  lastUsedAt: string | null;
}

export interface SystemAccount {
  id: string;
  name: string;
  isBlocked: boolean;
  /** The team it works in, or null after it was removed from it. */
  team: string | null;
  access: "read" | "write";
  apiAccess: boolean;
  renewsKeys: boolean;
  keys: SystemKey[];
}

export interface SystemAccountChange {
  access?: "read" | "write";
  apiAccess?: boolean;
  renewsKeys?: boolean;
  teamId?: string;
}

const BASE = "/v1/system-accounts";

function send(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

function toKey(row: JsonRecord): SystemKey {
  return {
    id: asString(row.id) ?? "",
    name: asString(row.name),
    label: asString(row.label) ?? "",
    createdAt: asString(row.created_at),
    lastUsedAt: asString(row.last_used_at),
  };
}

/** The accounts, and whether the server can tell its MCP server from others (MCP_SERVER_SECRET). */
export async function getSystemAccounts(instance: CogneeInstance): Promise<{ accounts: SystemAccount[]; mcpReady: boolean }> {
  const answer: unknown = await (await instance.fetch(BASE)).json();
  const body = isRecord(answer) ? answer : {};
  return {
    mcpReady: body.mcp_ready === true,
    accounts: asRecords(body.accounts).map((row) => ({
      id: asString(row.id) ?? "",
      name: asString(row.name) ?? "",
      isBlocked: row.status === "blocked",
      team: asString(row.team),
      access: row.access === "write" ? "write" : "read",
      apiAccess: row.api_access === true,
      renewsKeys: row.renews_keys === true,
      keys: asRecords(row.keys).map(toKey),
    })),
  };
}

export async function getAllTeams(instance: CogneeInstance): Promise<{ id: string; name: string }[]> {
  const body: unknown = await (await instance.fetch(`${BASE}/teams`)).json();
  return asRecords(body).map((team) => ({ id: asString(team.id) ?? "", name: asString(team.name) ?? "" }));
}

export async function createSystemAccount(name: string, teamId: string, access: "read" | "write", instance: CogneeInstance): Promise<void> {
  await instance.fetch(BASE, send("POST", { name, teamId, access }));
}

export async function changeSystemAccount(id: string, change: SystemAccountChange, instance: CogneeInstance): Promise<void> {
  await instance.fetch(`${BASE}/${id}`, send("PATCH", change));
}

export async function deleteSystemAccount(id: string, instance: CogneeInstance): Promise<void> {
  await instance.fetch(`${BASE}/${id}`, { method: "DELETE" });
}

export async function setSystemAccountBlocked(id: string, blocks: boolean, instance: CogneeInstance): Promise<void> {
  await instance.fetch(`/v1/accounts/${id}/${blocks ? "block" : "approve"}`, send("POST", blocks ? {} : { seen: "rejected" }));
}

/** Resolves to the new key, which nothing shows again. */
export async function issueSystemKey(id: string, name: string | null, instance: CogneeInstance): Promise<string> {
  const answer: unknown = await (await instance.fetch(`${BASE}/${id}/keys`, send("POST", { name }))).json();
  return isRecord(answer) ? asString(answer.key) ?? "" : "";
}

export async function revokeSystemKey(id: string, keyId: string, instance: CogneeInstance): Promise<void> {
  await instance.fetch(`${BASE}/${id}/keys/${keyId}`, { method: "DELETE" });
}
