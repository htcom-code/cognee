import type { AppProblem, DataSource, SlackState, SourceAnswer, SourceApp, SourcePart, SourceProblem, Sources, SourcesServer } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";

/** What the other routes need to find an account, which the screen has no use for. */
interface Account { provider: { id: string }; accountId: string; hasParts: boolean }
type SourcesBody = Omit<Sources, "sources"> & { sources: (DataSource & Account)[] };
interface PartsBody {
  resources: { id: string; name: string; description: string | null; attributes: { path?: string | null }; opens: boolean }[];
  selected: string[] | null;
  allowsAll: boolean;
  supportedOptions: string[];
  options: { history_since?: string | null } | null;
}

const PROBLEMS = { 403: "notAllowed", 404: "gone", 409: "paused", 429: "rateLimited", 502: "serviceFails", 503: "notReady" } as const;
const failed = ({ status, code }: Extract<Asked<never>, { ok: false }>, others: Record<number, SourceProblem> = {}) =>
  ({ ok: false, problem: code === "hidden" ? "hidden" : problemOf(status, { ...PROBLEMS, ...others }) as SourceProblem }) as const;

/** Why the values of an app were not saved, by the name of the server. */
const APP_PROBLEMS: Record<string, AppProblem> = {
  wrong_client: "wrongClient", wrong_secret: "wrongSecret", wrong_values: "wrongValues", wrong_key: "wrongKey", wrong_address: "wrongAddress",
  no_answer: "noAnswer", no_address: "noAddress", cannot_keep: "cannotKeep",
};
const serviceRoute = (serviceId: string, route: "app" | "hidden" | "requests") => `/v1/integrations/sources/services/${encodeURIComponent(serviceId)}/${route}`;

/** Not a source: it says who a person is in Slack. */
const SLACK_MEMBER = "slack_member";

const requestRoute = (requestId: string) => `/v1/integrations/sources/requests/${encodeURIComponent(requestId)}`;

/** A change that the server answers with everything as it is now. */
async function changed(method: string, path: string, body?: unknown): Promise<SourceAnswer<Sources>> {
  const answer = await ask<SourcesBody>(method, path, body);
  return answer.ok ? { ok: true, value: toSources(answer.body) } : failed(answer);
}

/** Slots of a schedule are in the time of the person. */
const timezone = () => new Intl.DateTimeFormat().resolvedOptions().timeZone;

/** Leaves for the service. Answers only when it cannot. */
async function leaveFor(providerId: string): Promise<{ ok: false; problem: SourceProblem }> {
  const answer = await ask<{ authorizeUrl: string }>("POST", `/v1/integrations/${encodeURIComponent(providerId)}/authorize`);
  if (!answer.ok) return failed(answer);
  window.location.assign(answer.body.authorizeUrl);
  return new Promise(() => {});
}

async function slack(): Promise<SourceAnswer<SlackState>> {
  const answer = await ask<SlackState>("GET", "/v1/integrations/sources/slack");
  return answer.ok ? { ok: true, value: answer.body } : failed(answer);
}

const accounts = new Map<string, Account>();

function toSources({ sources, ...rest }: SourcesBody): Sources {
  accounts.clear();
  return { ...rest, sources: sources.map(({ accountId, hasParts, ...source }) => {
    accounts.set(source.id, { provider: source.provider, accountId, hasParts });
    return source;
  }) };
}

async function list(): Promise<SourceAnswer<Sources>> {
  const answer = await ask<SourcesBody>("GET", "/v1/integrations/sources");
  return answer.ok ? { ok: true, value: toSources(answer.body) } : failed(answer);
}

/** The account of a source. An address that was opened directly asks for one the list has not named yet. */
async function accountOf(sourceId: string): Promise<SourceAnswer<Account>> {
  if (!accounts.has(sourceId)) {
    const all = await list();
    if (!all.ok) return all;
  }
  const account = accounts.get(sourceId);
  return account ? { ok: true, value: account } : { ok: false, problem: "gone" };
}

function routeOf({ provider, accountId }: Account, route: string, more: Record<string, string> = {}): string {
  return `/v1/integrations/${encodeURIComponent(provider.id)}/${route}?${new URLSearchParams({ account_id: accountId, ...more })}`;
}

/** The list right after a sync was asked for. It starts a moment later, so the server may not name it yet. */
async function started(sourceId: string): Promise<SourceAnswer<Sources>> {
  const all = await list();
  if (!all.ok) return all;
  const sources = all.value.sources.map((one) => one.id !== sourceId || one.schedule.paused ? one : { ...one, sync: { ...one.sync, state: "syncing" as const } });
  return { ok: true, value: { ...all.value, sources } };
}

/** The first UTC day of the last `days`. The presets of the server are others than those of the screen, but it takes any day. */
export function dayBefore(days: number, now = new Date()): string {
  return new Date(now.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

export const sourcesServer: SourcesServer = {
  list,
  connect: leaveFor,
  async parts(sourceId, inside) {
    const account = await accountOf(sourceId);
    if (!account.ok) return account;
    if (!account.value.hasParts) return { ok: true, value: null };
    const answer = await ask<PartsBody>("GET", routeOf(account.value, "resources", inside === null ? {} : { parent: inside }));
    if (!answer.ok) return failed(answer);
    const { resources, selected, allowsAll, supportedOptions, options } = answer.body;
    const parts: SourcePart[] = resources.map(({ id, name, description, attributes, opens }) => ({ id, name, note: description ?? attributes.path ?? null, opens, gone: false }));
    // Where parts have others in them, one that is not in the list may be further inside.
    if (inside === null && !parts.some(({ opens }) => opens)) {
      const there = new Set(parts.map(({ id }) => id));
      parts.push(...(selected ?? []).filter((id) => !there.has(id)).map((id) => ({ id, name: id, note: null, opens: false, gone: true })));
    }
    return { ok: true, value: { parts, chosen: selected, allowsAll, ...(supportedOptions.includes("history_since") && { since: options?.history_since ?? null }) } };
  },
  async choose(sourceId, { chosen, days }) {
    const account = await accountOf(sourceId);
    if (!account.ok) return account;
    const answer = await ask("PUT", routeOf(account.value, "resources"), {
      resourceIds: chosen,
      ...(days !== undefined && { options: { history_since: days === null ? null : dayBefore(days) } }),
    });
    return answer.ok ? started(sourceId) : failed(answer);
  },
  async sync(sourceId) {
    const account = await accountOf(sourceId);
    if (!account.ok) return account;
    const answer = await ask("POST", routeOf(account.value, "sync"));
    return answer.ok ? started(sourceId) : failed(answer);
  },
  schedule: (sourceId, wish) => changed("PUT", `/v1/integrations/sources/${encodeURIComponent(sourceId)}/schedule`, { ...wish, timezone: timezone() }),
  setUsual: (everyMinutes) => changed("PUT", "/v1/integrations/sources/usual", { everyMinutes, timezone: timezone() }),
  wish: (name, message) => changed("POST", "/v1/integrations/sources/wishes", { name, message }),
  endWish: (wishId) => changed("DELETE", `/v1/integrations/sources/wishes/${encodeURIComponent(wishId)}`),
  slack,
  linkSlack: () => leaveFor(SLACK_MEMBER),
  async unlinkSlack() {
    const answer = await ask("DELETE", `/v1/integrations/${SLACK_MEMBER}/connection`);
    // It was ended in another window: the state says so.
    return answer.ok || answer.status === 404 ? slack() : failed(answer);
  },
  async end(sourceId, deleteData) {
    const account = await accountOf(sourceId);
    if (!account.ok) return account;
    const answer = await ask<{ disconnected: boolean; stillAtProvider: boolean }>("DELETE", routeOf(account.value, "connection", { delete_data: String(deleteData) }));
    if (!answer.ok) return failed(answer, { 409: "syncing", 502: "dataLeft" });
    if (!answer.body.disconnected) return { ok: false, problem: "gone" };
    const sources = await list();
    return sources.ok ? { ok: true, value: { sources: sources.value, stillThere: answer.body.stillAtProvider } } : sources;
  },
  async app(serviceId) {
    const answer = await ask<SourceApp>("GET", serviceRoute(serviceId, "app"));
    return answer.ok ? { ok: true, value: answer.body } : failed(answer);
  },
  async saveApp(serviceId, values) {
    const answer = await ask<SourcesBody>("PUT", serviceRoute(serviceId, "app"), values);
    if (answer.ok) return { ok: true, value: toSources(answer.body) };
    return { ok: false, problem: APP_PROBLEMS[answer.code ?? ""] ?? failed(answer, { 409: "unknown" }).problem };
  },
  stopApp: (serviceId) => changed("DELETE", serviceRoute(serviceId, "app")),
  hide: (serviceId, hidden) => changed("PUT", serviceRoute(serviceId, "hidden"), { hidden }),
  reject: (_, requestId, reason) => changed("POST", `${requestRoute(requestId)}/reject`, { reason }),
  async ask(serviceId, message) {
    const answer = await changed("POST", serviceRoute(serviceId, "requests"), { message });
    // It is on by now, or was asked for in another window: the list says which.
    return !answer.ok && answer.problem === "paused" ? list() : answer;
  },
  forget: (_, requestId) => changed("DELETE", requestRoute(requestId)),
};
