import { asRecords, asString, isRecord, type JsonRecord } from "@/modules/permissions/parseResponse";
import type { CogneeInstance } from "@/modules/instances/types";

// Approval of accounts and requests to join a team. On a server without ACCOUNT_APPROVAL the
// account says so (approvalRequired), and nothing of this is shown.

export type AccountStatus = "approved" | "waiting" | "rejected" | "inactive";
export type RequestState = "waiting" | "accepted" | "rejected" | "withdrawn";

export interface Account {
  id: string;
  email: string;
  status: AccountStatus;
  /** What the administrator wrote with the last decision. */
  reason: string | null;
  approvalRequired: boolean;
  teamId: string | null;
  isAdministrator: boolean;
  waitingAccounts: number;
}

/** Somebody's account, as a server administrator sees it. */
export interface Person {
  id: string;
  email: string;
  status: AccountStatus;
  isAdministrator: boolean;
  since: string | null;
  /** Written with the last decision. */
  reason: string | null;
  /** What somebody who waits wrote when they asked again. */
  message: string | null;
  requestedTeams: string[];
}

export interface TeamRequest {
  id: string;
  /** The team, in the person's own list, or the person, in the team's. */
  name: string;
  /** Only in the person's own list. */
  teamId: string | null;
  state: RequestState;
  createdAt: string;
  message: string | null;
  reason: string | null;
}

export interface HistoryEvent {
  id: number;
  createdAt: string;
  action: string;
  userEmail: string | null;
  actorEmail: string | null;
  team: string | null;
  access: string | null;
  reason: string | null;
  via: string;
}

const STATUSES: readonly AccountStatus[] = ["approved", "waiting", "rejected", "inactive"];
const STATES: readonly RequestState[] = ["waiting", "accepted", "rejected", "withdrawn"];

function send(method: string, body?: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) };
}

async function read(instance: CogneeInstance, path: string): Promise<JsonRecord> {
  const body: unknown = await (await instance.fetch(path)).json();
  return isRecord(body) ? body : {};
}

export function toAccount(body: JsonRecord): Account {
  return {
    id: asString(body.id) ?? "",
    email: asString(body.email) ?? "",
    status: STATUSES.find((status) => status === body.status) ?? "approved",
    reason: asString(body.reason),
    approvalRequired: body.approval_required === true,
    teamId: asString(body.team_id),
    isAdministrator: body.is_administrator === true,
    waitingAccounts: Number(body.waiting_accounts ?? 0),
  };
}

/** Whether the server has nothing for the account yet: it waits, was rejected, or is in no team. */
export function isShutOut(account: Account): boolean {
  return account.status !== "approved" || (account.approvalRequired && account.teamId === null);
}

export async function getAccount(instance: CogneeInstance): Promise<Account> {
  return toAccount(await read(instance, "/v1/account"));
}

export async function askForApproval(message: string | null, instance: CogneeInstance): Promise<void> {
  await instance.fetch("/v1/account/request", send("POST", { message }));
}

/** The teams the signed-in user can ask to join. */
export async function getJoinableTeams(instance: CogneeInstance): Promise<{ id: string; name: string }[]> {
  const body: unknown = await (await instance.fetch("/v1/account/teams")).json();
  return asRecords(body).map((team) => ({ id: asString(team.id) ?? "", name: asString(team.name) ?? "" }));
}

function toRequest(row: JsonRecord, name: unknown): TeamRequest {
  return {
    id: asString(row.id) ?? "",
    name: asString(name) ?? "",
    teamId: asString(row.team_id),
    state: STATES.find((state) => state === row.state) ?? "waiting",
    createdAt: asString(row.created_at) ?? "",
    message: asString(row.message),
    reason: asString(row.reason),
  };
}

export async function getMyRequests(instance: CogneeInstance): Promise<TeamRequest[]> {
  const body: unknown = await (await instance.fetch("/v1/account/team-requests")).json();
  return asRecords(body).map((row) => toRequest(row, row.team));
}

export async function requestTeams(teamIds: string[], message: string | null, instance: CogneeInstance): Promise<void> {
  await instance.fetch("/v1/account/team-requests", send("POST", { teamIds, message }));
}

export async function withdrawRequest(requestId: string, instance: CogneeInstance): Promise<void> {
  await instance.fetch(`/v1/account/team-requests/${requestId}`, { method: "DELETE" });
}

/** Needs the admin level in the team, as does everything about a team below. */
export async function getTeamRequests(teamId: string, instance: CogneeInstance): Promise<{ accepts: boolean; requests: TeamRequest[] }> {
  const body = await read(instance, `/v1/permissions/tenants/${teamId}/requests`);
  return { accepts: body.accepts === true, requests: asRecords(body.requests).map((row) => toRequest(row, row.email)) };
}

export async function setTeamAccepts(teamId: string, accepts: boolean, instance: CogneeInstance): Promise<void> {
  await instance.fetch(`/v1/permissions/tenants/${teamId}/requests`, send("PUT", { accepts }));
}

export async function acceptRequest(
  teamId: string, requestId: string, access: "read" | "write", reason: string | null, instance: CogneeInstance,
): Promise<void> {
  await instance.fetch(`/v1/permissions/tenants/${teamId}/requests/${requestId}/accept`, send("POST", { access, reason }));
}

export async function rejectRequest(
  teamId: string, requestId: string, reason: string | null, instance: CogneeInstance,
): Promise<void> {
  await instance.fetch(`/v1/permissions/tenants/${teamId}/requests/${requestId}/reject`, send("POST", { reason }));
}

/** Needs a server administrator, as does everything below but a team's history. */
export async function getPeople(instance: CogneeInstance): Promise<{ people: Person[]; datasetsWithoutTeam: number }> {
  const body = await read(instance, "/v1/accounts");
  return {
    datasetsWithoutTeam: Number(body.datasets_without_team ?? 0),
    people: asRecords(body.accounts).map((row) => ({
      id: asString(row.id) ?? "",
      email: asString(row.email) ?? "",
      status: STATUSES.find((status) => status === row.status) ?? "inactive",
      isAdministrator: row.is_administrator === true,
      since: asString(row.since),
      reason: asString(row.reason),
      message: asString(row.message),
      requestedTeams: asRecords(row.requested_teams).map((team) => asString(team.name) ?? ""),
    })),
  };
}

export type AccountDecision = "approve" | "reject" | "block";

export async function decideAccount(
  person: Person, decision: AccountDecision, reason: string | null, instance: CogneeInstance,
): Promise<void> {
  // The state the administrator saw, so that two of them do not undo each other.
  const body = decision === "approve" ? { reason, seen: person.status } : { reason };
  await instance.fetch(`/v1/accounts/${person.id}/${decision}`, send("POST", body));
}

export async function setAdministrator(userId: string, names: boolean, instance: CogneeInstance): Promise<void> {
  await instance.fetch(`/v1/accounts/${userId}/administrator`, { method: names ? "PUT" : "DELETE" });
}

/** The history of a team, or with null of the whole server. */
export async function getHistory(
  teamId: string | null, limit: number, offset: number, instance: CogneeInstance,
): Promise<{ total: number; events: HistoryEvent[] }> {
  const base = teamId === null ? "/v1/accounts/history" : `/v1/permissions/tenants/${teamId}/history`;
  const body = await read(instance, `${base}?limit=${limit}&offset=${offset}`);
  return {
    total: Number(body.total ?? 0),
    events: asRecords(body.events).map((row) => ({
      id: Number(row.id),
      createdAt: asString(row.created_at) ?? "",
      action: asString(row.action) ?? "",
      userEmail: asString(row.user_email),
      actorEmail: asString(row.actor_email),
      team: asString(row.team),
      access: asString(row.access),
      reason: asString(row.reason),
      via: asString(row.via) ?? "",
    })),
  };
}
