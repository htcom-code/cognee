import type { DatasetLevel, Given, MemberLevel, OwnRequest, RequestAnswer, RequestsServer, TeamAccess, TeamRequest, TeamRequests, Wanted } from "@cognee-ui/screens";
import { ask, problemOf } from "./ask";

type Access = "read" | "write" | "admin" | "delete";
interface WantedBody { kind: "access" | "dataset"; access: Access; about: string | null }
interface OwnBody {
  team: { id: string; name: string };
  access: MemberLevel;
  ask: { email: string; is_owner: boolean }[];
  requests: (WantedBody & {
    id: string; message: string | null; created_at: string; state: OwnRequest["state"]; decided_at: string | null; reason: string | null;
    given: { access: Access; dataset: { id: string; name: string } | null } | null;
  })[];
}
interface OpenBody {
  requests: (WantedBody & { id: string; email: string; current_access: MemberLevel; message: string | null; created_at: string })[];
  datasets: { id: string; name: string }[];
}
interface JoinBody { accepts: boolean; requests: { id: string; email: string; message: string | null; created_at: string }[] }

const LEVELS = { read: "view", write: "edit", delete: "editAndDelete" } as const;
const ACCESS = { view: "read", edit: "write", editAndDelete: "delete" } as const satisfies Record<DatasetLevel, Access>;
const PROBLEMS = { 400: "hasMore", 403: "notAllowed", 404: "decided", 409: "decided" } as const;

function toWanted({ kind, access, about }: WantedBody): Wanted {
  if (kind === "access") return { kind: "level", level: "write" };
  return { kind: "dataset", about: about ?? "", level: access === "write" ? "edit" : "view" };
}

function toGiven({ access, dataset }: { access: Access; dataset: { id: string; name: string } | null }): Given {
  return dataset
    ? { kind: "dataset", dataset, level: LEVELS[access as keyof typeof LEVELS] }
    : { kind: "level", level: access as MemberLevel };
}

const toAccess = (body: OwnBody): TeamAccess => ({
  team: body.team,
  level: body.access,
  askWhom: body.ask.map(({ email, is_owner }) => ({ name: null, email, isOwner: is_owner })),
  requests: body.requests.map((one) => ({
    id: one.id, wanted: toWanted(one), message: one.message, state: one.state, askedAt: one.created_at,
    decidedAt: one.decided_at, reason: one.reason, given: one.given && toGiven(one.given),
  })),
});

// Requests to join and requests of members are two lists of the server and one on the screen.
// The id on the screen says which list a request is in.
const LISTS = { join: "requests", member: "access-requests" } as const;
type List = keyof typeof LISTS;

function pathOf(teamId: string, requestId: string): string {
  const [list, id] = requestId.split(":");
  return `/v1/permissions/tenants/${teamId}/${LISTS[list as List]}/${id}`;
}

async function mine(teamId: string): Promise<RequestAnswer<TeamAccess>> {
  const answer = await ask<OwnBody>("GET", `/v1/permissions/tenants/${teamId}/my-access`);
  return answer.ok ? { ok: true, value: toAccess(answer.body) } : { ok: false, problem: problemOf(answer.status, PROBLEMS) };
}

async function open(teamId: string): Promise<RequestAnswer<TeamRequests>> {
  const base = `/v1/permissions/tenants/${teamId}`;
  const [joining, asking] = await Promise.all([ask<JoinBody>("GET", `${base}/requests`), ask<OpenBody>("GET", `${base}/access-requests`)]);
  if (!joining.ok) return { ok: false, problem: problemOf(joining.status, PROBLEMS) };
  if (!asking.ok) return { ok: false, problem: problemOf(asking.status, PROBLEMS) };
  const requests: TeamRequest[] = [
    ...joining.body.requests.map((one): TeamRequest => ({
      id: `join:${one.id}`, person: { name: null, email: one.email }, level: null, wanted: { kind: "join" }, message: one.message, askedAt: one.created_at,
    })),
    ...asking.body.requests.map((one): TeamRequest => ({
      id: `member:${one.id}`, person: { name: null, email: one.email }, level: one.current_access, wanted: toWanted(one), message: one.message, askedAt: one.created_at,
    })),
  ];
  return { ok: true, value: { requests: requests.sort((a, b) => Date.parse(a.askedAt) - Date.parse(b.askedAt)), datasets: asking.body.datasets, openToJoin: joining.body.accepts } };
}

/** Make a change, and answer with the state after it. */
async function change<Value>(
  method: string, path: string, body: unknown, then: () => Promise<RequestAnswer<Value>>,
): Promise<RequestAnswer<Value>> {
  const answer = await ask(method, path, body);
  return answer.ok ? then() : { ok: false, problem: problemOf(answer.status, PROBLEMS) };
}

export const requestsServer: RequestsServer = {
  mine,
  open,
  async ask(teamId, { wanted, message }) {
    const answer = await ask<OwnBody>("POST", `/v1/permissions/tenants/${teamId}/my-access/requests`, wanted.kind === "level"
      ? { kind: "access", access: wanted.level, message }
      : { kind: "dataset", access: ACCESS[wanted.level], about: wanted.about, message });
    return answer.ok ? { ok: true, value: toAccess(answer.body) } : { ok: false, problem: problemOf(answer.status, { ...PROBLEMS, 409: "alreadyAsked" }) };
  },
  withdraw: (teamId, id) => change("DELETE", `/v1/permissions/tenants/${teamId}/my-access/requests/${id}`, undefined, () => mine(teamId)),
  close: (teamId, id) => change("POST", `/v1/permissions/tenants/${teamId}/my-access/requests/${id}/close`, undefined, () => mine(teamId)),
  accept: (teamId, id, given, reason) => change("POST", `${pathOf(teamId, id)}/accept`, given.kind === "level"
    ? { access: given.level, reason }
    : { access: ACCESS[given.level], datasetId: given.dataset.id, reason }, () => open(teamId)),
  reject: (teamId, id, reason) => change("POST", `${pathOf(teamId, id)}/reject`, { reason }, () => open(teamId)),
  async setOpenToJoin(teamId, openToJoin) {
    const answer = await ask<Pick<JoinBody, "accepts">>("PUT", `/v1/permissions/tenants/${teamId}/requests`, { accepts: openToJoin });
    return answer.ok ? { ok: true, value: answer.body.accepts } : { ok: false, problem: problemOf(answer.status, PROBLEMS) };
  },
};
