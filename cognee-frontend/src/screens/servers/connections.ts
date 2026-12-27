import type { Access, Connection, ConnectionAnswer, ConnectionProblem, ConnectionRequest, Connections, ConnectionsServer, ConnectionTerms, Consent, ConsentServer, Methods, ToolInfo, ToolLimit, ToolTeam } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";
import { toNamedTeam, type NamedTeamBody } from "./named-team";
import tools from "./mcp-tools.json";

interface ConnectionBody {
  id: string; name: string | null; tool: string | null; method: Connection["method"]; team: NamedTeamBody | null; access: Access; key_start: string | null; follows_team: boolean;
  state: Connection["state"]; issued_at: string; expires_at: string | null; last_used_at: string | null; owner_email: string;
}
interface RequestBody {
  id: string; name: string; method: Connection["method"]; purpose: string; team: NamedTeamBody; access: Access; days: number | null;
  by_email: string; asked_at: string; state: ConnectionRequest["state"]; reason: string | null; given: ConnectionTerms | null;
}
interface TeamBody extends NamedTeamBody { may_write: boolean; mcp: { enabled: boolean; scope: ToolLimit } }
interface ListBody {
  connections: ConnectionBody[]; requests: RequestBody[]; methods: Record<keyof Methods, { on: boolean; needs_approval: boolean }>;
  teams: TeamBody[]; address: string | null; administers: boolean;
}
interface ConsentBody { tool: string; returns_to: string | null; access: Access; days: number; teams: TeamBody[]; needs_approval: boolean }
interface CallsBody { calls: { createdAt: string; tool: string | null; action: string; success: boolean; datasets: { name: string | null }[] }[] }

const BASE = "/v1/connections";
const PROBLEMS = { 403: "notAllowed", 404: "gone", 409: "decided", 410: "gone" } as const;
const CODES = { too_wide: "tooWide", too_many_keys: "tooManyKeys" } as const;

/** One status has another reason in each request: `names` says which. */
function failed({ status, code }: { status: number | null; code?: string }, names: Record<number, ConnectionProblem> = {}): { ok: false; problem: ConnectionProblem } {
  if (code !== undefined && code in CODES) return { ok: false, problem: CODES[code as keyof typeof CODES] };
  return { ok: false, problem: problemOf<Record<number, ConnectionProblem>>(status, { ...PROBLEMS, ...names }) };
}

const toTeams = (teams: TeamBody[]): ToolTeam[] => teams.map((one) => (
  { ...toNamedTeam(one), mayWrite: one.may_write, tools: { enabled: one.mcp.enabled, may: one.mcp.scope } }
));
const toConnection = (one: ConnectionBody): Connection => ({
  id: one.id, name: one.name, tool: one.tool, method: one.method, team: one.team && toNamedTeam(one.team), access: one.access, keyStart: one.key_start, followsTeam: one.follows_team, state: one.state,
  issuedAt: one.issued_at, expiresAt: one.expires_at, lastUsedAt: one.last_used_at, ownerEmail: one.owner_email,
});
const toRequest = (one: RequestBody): ConnectionRequest => ({
  id: one.id, name: one.name, method: one.method, purpose: one.purpose, team: toNamedTeam(one.team), access: one.access, days: one.days,
  byEmail: one.by_email, askedAt: one.asked_at, state: one.state, reason: one.reason, given: one.given,
});

async function list(): Promise<ConnectionAnswer<Connections>> {
  const answer = await ask<ListBody>("GET", BASE);
  if (!answer.ok) return failed(answer);
  const { connections, requests, methods: { browser, key }, teams, address, administers } = answer.body;
  return { ok: true, value: {
    connections: connections.map(toConnection), requests: requests.map(toRequest), teams: toTeams(teams), address, administers,
    methods: { browser: { on: browser.on, needsApproval: browser.needs_approval }, key: { on: key.on, needsApproval: key.needs_approval } },
  } };
}

async function change(method: string, path: string, body?: unknown): Promise<ConnectionAnswer<Connections>> {
  const answer = await ask(method, `${BASE}${path}`, body);
  return answer.ok ? list() : failed(answer);
}
async function send(method: string, path: string, body?: unknown): Promise<ConnectionAnswer<null>> {
  const answer = await ask(method, `${BASE}${path}`, body);
  return answer.ok ? { ok: true, value: null } : failed(answer);
}
/** A key next to the state after it was made. */
async function withKey<Key>(answer: Asked<{ key: Key }>): Promise<ConnectionAnswer<{ key: Key; connections: Connections }>> {
  if (!answer.ok) return failed(answer, { 403: "methodOff" });
  const all = await list();
  return all.ok ? { ok: true, value: { key: answer.body.key, connections: all.value } } : all;
}

export const connectionsServer: ConnectionsServer = {
  list,
  rename: (id, name) => change("PATCH", `/${id}`, { name }),
  setExpiry: (id, days) => change("PATCH", `/${id}`, { days }),
  end: (id) => change("DELETE", `/${id}`),
  calls: async (id) => {
    const answer = await ask<CallsBody>("GET", `/v1/activity/calls?connection_id=${id}`);
    if (!answer.ok) return failed(answer);
    return { ok: true, value: answer.body.calls.map((call) => ({
      at: call.createdAt, tool: call.tool ?? call.action, ok: call.success, dataset: call.datasets.flatMap(({ name }) => name ?? []).join(", ") || null,
    })) };
  },
  askKey: async (asked) => withKey<string | null>(await ask("POST", `${BASE}/keys`, asked)),
  collect: async (requestId) => withKey(await ask<{ key: string }>("POST", `${BASE}/requests/${requestId}/key`)),
  withdraw: (requestId) => change("DELETE", `/requests/${requestId}`),
  tools: async (language) => ({ ok: true, value: tools.map(({ name, needs, does, inputs }) => ({
    name, needs: needs as ToolInfo["needs"], does: does[language], inputs: inputs.map((one) => ({ name: one.name, required: one.required, about: one.about[language] })),
  })) }),
  everybody: async () => {
    const answer = await ask<Pick<ListBody, "connections" | "requests">>("GET", `${BASE}/everybody`);
    return answer.ok ? { ok: true, value: { connections: answer.body.connections.map(toConnection), requests: answer.body.requests.map(toRequest) } } : failed(answer);
  },
  endOf: (id) => send("DELETE", `/everybody/${id}`),
  approve: (requestId, given, reason) => send("POST", `/requests/${requestId}/approve`, { ...given, reason }),
  reject: (requestId, reason) => send("POST", `/requests/${requestId}/reject`, { reason }),
  setMethod: (method, set) => change("PUT", `/methods/${method}`, set),
};

/** `ticket` is from the address the MCP server sent the browser to. `leave` takes the browser back to the tool. */
export function consentServer(ticket: string, leave: (to: string) => void): ConsentServer {
  const answerTool = async (path: string, body: object) => {
    const answer = await ask<{ state: "answered" | "waiting"; go_to: string | null }>("POST", `${BASE}/consent${path}`, { ticket, ...body });
    if (answer.ok && answer.body.go_to !== null) leave(answer.body.go_to);
    return answer;
  };
  return {
    load: async () => {
      const answer = await ask<ConsentBody>("POST", `${BASE}/consent`, { ticket });
      if (!answer.ok) return failed(answer, { 403: "methodOff" });
      const { tool, returns_to, access, days, teams, needs_approval } = answer.body;
      return { ok: true, value: { tool, returnsTo: returns_to, access, days, teams: toTeams(teams), needsApproval: needs_approval } satisfies Consent };
    },
    allow: async (given) => {
      const answer = await answerTool("/allow", given);
      if (!answer.ok) return failed(answer, { 403: "methodOff" });
      return { ok: true, value: answer.body.state === "waiting" ? "waiting" : "connected" };
    },
    refuse: async () => {
      const answer = await answerTool("/refuse", {});
      return answer.ok ? { ok: true, value: null } : failed(answer);
    },
  };
}
