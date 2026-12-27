import type { DataSource, SourceAnswer, SourcePart, SourceProblem, SourceProvider, Sources, SourcesServer } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";

/** What the other routes need to find an account, which the screen has no use for. */
interface Account { provider: { id: string }; accountId: string; hasParts: boolean }
type SourcesBody = Omit<Sources, "sources" | "providers"> & { sources: (DataSource & Account)[]; providers: (Omit<SourceProvider, "needs"> & { needs: string[] | null })[] };
interface PartsBody {
  resources: { id: string; name: string; description: string | null; attributes: { path?: string | null }; opens: boolean }[];
  selected: string[] | null;
  allowsAll: boolean;
  supportedOptions: string[];
  options: { history_since?: string | null } | null;
}

const PROBLEMS = { 403: "notAllowed", 404: "gone", 409: "paused", 429: "rateLimited", 502: "serviceFails", 503: "notReady" } as const;
const failed = ({ status }: Extract<Asked<never>, { ok: false }>, others: Record<number, SourceProblem> = {}) =>
  ({ ok: false, problem: problemOf(status, { ...PROBLEMS, ...others }) as SourceProblem }) as const;

const accounts = new Map<string, Account>();

function toSources({ sources, providers, ...rest }: SourcesBody): Sources {
  accounts.clear();
  return { ...rest, providers: providers.map(({ needs, ...one }) => ({ ...one, ...(needs && { needs }) })), sources: sources.map(({ accountId, hasParts, ...source }) => {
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
  async connect(providerId) {
    const answer = await ask<{ authorizeUrl: string }>("POST", `/v1/integrations/${encodeURIComponent(providerId)}/authorize`);
    if (!answer.ok) return failed(answer);
    window.location.assign(answer.body.authorizeUrl);
    return new Promise(() => {});
  },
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
  async schedule(sourceId, wish) {
    const { timeZone } = new Intl.DateTimeFormat().resolvedOptions();
    const answer = await ask<SourcesBody>("PUT", `/v1/integrations/sources/${encodeURIComponent(sourceId)}/schedule`, { ...wish, timezone: timeZone });
    return answer.ok ? { ok: true, value: toSources(answer.body) } : failed(answer);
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
};
