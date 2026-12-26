import type { Failure, Found, NotifyAnswer, NotifyProblem, NotifyServer, NotifySettings, Tool, Way, WayChange } from "@cognee-ui/screens";
import { ask, problemOf, type Asked } from "./ask";

/** The calls (`post`, `close` and `read`) are kept as the screens write them. */
type WayBody = Omit<Way, "credentialSet" | "ticketAt"> & { credential_set: boolean; ticket_at: string | null };
interface SettingsBody {
  mail_works: boolean;
  ways: WayBody[];
  events: NotifySettings["events"];
  failures: (Omit<Failure, "nextAt"> & { next_at: string | null })[];
}

const PROBLEMS = { 403: "notAllowed", 404: "changed" } as const;
const CODES: Record<string, NotifyProblem> = { address_refused: "addressRefused", no_answer: "noAnswer", wrong_credential: "wrongCredential", tool_failed: "toolFailed" };

function read<Body, Value>(answer: Asked<Body>, toValue: (body: Body) => Value): NotifyAnswer<Value> {
  if (answer.ok) return { ok: true, value: toValue(answer.body) };
  return { ok: false, problem: (answer.code && CODES[answer.code]) || problemOf(answer.status, PROBLEMS) };
}
const toSettings = ({ mail_works, ways, events, failures }: SettingsBody): NotifySettings => ({
  mailWorks: mail_works,
  ways: ways.map(({ credential_set, ticket_at, ...way }) => ({ ...way, credentialSet: credential_set, ticketAt: ticket_at })),
  events,
  failures: failures.map(({ next_at, ...failure }) => ({ ...failure, nextAt: next_at })),
});
const same = <Body>(body: Body) => body;

/** For the whole server, or with a team for what is about that team. */
export function notifyServer(teamId: string | null): NotifyServer {
  const send = <Body>(method: string, path: string, body?: unknown) => ask<Body>(method, `/v1/notifications${path}${teamId === null ? "" : `?team_id=${teamId}`}`, body);
  const change = async (method: string, path: string, body?: unknown) => read(await send<SettingsBody>(method, path, body), toSettings);
  return {
    load: () => change("GET", ""),
    choose: (event, mail, to) => change("PUT", `/events/${event}`, { mail, to }),
    tools: async (at) => read(await send<Tool[]>("POST", "/tools", at), same),
    test: async (way) => read(await send<Found[]>("POST", "/test", way), same),
    tryRead: async (way: WayChange, call, ticket) => read(await send<Found[]>("POST", "/read", { way, read: call, ticket }), same),
    saveWay: (way) => change("PUT", "/ways", way),
    removeWay: (id) => change("DELETE", `/ways/${id}`),
    retry: (failureId) => change("POST", `/failures/${failureId}/retry`),
  };
}
